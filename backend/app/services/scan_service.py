"""Business logic for network scans.

Launches a LAN scan in a worker, persists discovered hosts as targets in the
active campaign, and reconciles scan state with its Celery task.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.activity import publish_activity
from app.celery_app import celery_app
from app.config import settings
from app.models.scan import Scan, Target
from app.schemas.scan import ScanCreate

logger = logging.getLogger(__name__)

# Global cap on concurrent scans: unlike an audit (one targeted module
# against a target), a scan sweeps an entire network with aggressive nmap — several
# per scan), parallel scans compete for host bandwidth and CPU. Limit
# modest, but enough to launch a rescan while another is still running.
_MAX_CONCURRENT_SCANS = 5


def _merge_ros_version(prev, new):
    """Combine ros_version detections without losing information.

    If a previous scan detected both stacks ("1+2") and a rescan sees only one
    (because RTPS was silent during that window), preserve "1+2" rather than
    downgrading it. Never discard information already known.
    """
    if not new:
        return prev
    if not prev:
        return new

    def _expand(v):
        if v == "1+2":
            return {"1", "2"}
        if v in ("1", "2"):
            return {v}
        return set()

    combined = _expand(prev) | _expand(new)
    if combined == {"1", "2"}:
        return "1+2"
    if combined == {"1"}:
        return "1"
    if combined == {"2"}:
        return "2"
    return new  # ej. "unknown"


def _merge_json_metadata(stored: str | None, fields: dict) -> str:
    """Preserve existing metadata fields when saving a partial update."""
    try:
        previous = json.loads(stored) if stored else {}
    except (TypeError, ValueError):
        previous = {}
    previous.update(fields)
    return json.dumps(previous)


def _process_scan_result(db: Session, scan: Scan, result: dict) -> None:
    """Upsert targets by IP to avoid duplicates when a host appears in multiple scans.

    Atomic claim: only the first caller to transition running→done processes
    targets. Any parallel poller (state_poller or concurrent HTTP handler) sees
    rowcount=0 and exits. Without this, two transactions could both read "no
    existing target" and insert duplicates.
    """
    claimed = db.execute(
        update(Scan)
        .where(Scan.id == scan.id, Scan.status == "running")
        .values(status="done", completed_at=datetime.now(timezone.utc))
    )
    if claimed.rowcount == 0:
        db.rollback()
        return
    # Keep the claim and the target upserts in the same transaction. If we
    # committed the status here, a process failure during the loop below would
    # leave a `done` scan with only some (or none) of its targets persisted;
    # future pollers ignore scans that are no longer `running`, so that partial
    # result was permanent. Competing pollers block on this conditional UPDATE
    # and observe rowcount=0 after this transaction commits.
    db.refresh(scan)

    hosts = result.get("hosts", [])
    new_count = 0
    updated_count = 0

    now = datetime.now(timezone.utc)
    for h in hosts:
        # Scope to the current scan campaign (via Target.scan_id → Scan.campaign_id):
        # otherwise, the same IP in a scan from ANOTHER campaign would
        # "move" the target by changing its `scan_id`, removing it from the original
        # campaign’s target list even though previous audits/reports still
        # referenced it. With campaign scope, each campaign keeps its own target for
        # the same IP, matching the pattern already used by the
        # `list_targets` (join Target→Scan→Campaign) to filter by
        # active campaign.
        existing = (
            db.query(Target)
            .join(Scan, Target.scan_id == Scan.id)
            .filter(Target.ip == h["ip"], Scan.campaign_id == scan.campaign_id)
            .first()
        )
        if existing:
            existing.scan_id = scan.id
            existing.hostname = h.get("hostname") or existing.hostname
            existing.ros_version = _merge_ros_version(existing.ros_version, h.get("ros_version"))
            existing.open_ports = json.dumps(h.get("open_ports", []))
            if h.get("ros_domain_id") is not None:
                existing.ros_domain_id = h["ros_domain_id"]
            if h.get("master_uri"):
                existing.master_uri = h["master_uri"]
            if h.get("os_info") is not None:
                existing.os_info = json.dumps(h["os_info"])
            if h.get("services"):
                existing.services_json = json.dumps(h["services"])
            if h.get("web_info") is not None:
                existing.web_info = json.dumps(h["web_info"])
            if h.get("extra_info"):
                # Non-destructive merge: if a rescan misses a field (e.g.
                # TTL was filtered due to ICMP blocking), preserve the previous value.
                existing.extra_info = _merge_json_metadata(existing.extra_info, h["extra_info"])
            # The host responded to this scan → fresh confirmation that it is reachable.
            existing.last_seen_at = now
            existing.last_reachable = True
            updated_count += 1
        else:
            db.add(Target(
                scan_id=scan.id,
                ip=h["ip"],
                hostname=h.get("hostname"),
                ros_version=h.get("ros_version"),
                open_ports=json.dumps(h.get("open_ports", [])),
                ros_domain_id=h.get("ros_domain_id"),
                master_uri=h.get("master_uri"),
                os_info=json.dumps(h["os_info"]) if h.get("os_info") else None,
                services_json=json.dumps(h["services"]) if h.get("services") else None,
                web_info=json.dumps(h["web_info"]) if h.get("web_info") is not None else None,
                extra_info=json.dumps(h["extra_info"]) if h.get("extra_info") else None,
                last_seen_at=now,
                last_reachable=True,
            ))
            new_count += 1

    db.commit()

    _notify_scan_saved(scan, hosts, new_count, updated_count)


def _notify_scan_saved(scan: Scan, hosts: list, new_count: int, updated_count: int) -> None:
    """Publish the existing activity summary after the database commit."""
    n_ros = sum(1 for h in hosts if h.get("ros_version"))
    detail = f"{new_count} nuevos, {updated_count} actualizados" if updated_count else f"{new_count} hosts"
    publish_activity(
        "scan",
        f"Scan {scan.cidr} complete — {detail}, {n_ros} with ROS",
        level="success",
        source_id=scan.id,
    )


def _poll_scan(db: Session, scan: Scan) -> None:
    """If the scan is in progress, check whether its Celery task has completed.

    Also mark orphaned scans as failed if they have been running beyond the
    configured `stale_session_seconds` threshold. This covers worker crashes,
    broker resets, and similar failures.

    Defensive race handling: if another poller already marked the scan `done`,
    target upserts in `_process_scan_result` are idempotent by IP (existing
    targets are filtered), so processing again will not create duplicates.
    """
    if scan.status != "running" or not scan.celery_task_id:
        return
    result = celery_app.AsyncResult(scan.celery_task_id)
    if result.ready():
        if result.successful():
            _process_scan_result(db, scan, result.result or {})
        else:
            scan.status = "failed"
            scan.completed_at = datetime.now(timezone.utc)
            db.commit()
            publish_activity("scan", f"Scan {scan.cidr} failed", level="error", source_id=scan.id)
        return
    # Not ready: timeout check. If the task is still queued (PENDING/RECEIVED), do not
    # apply the normal threshold — it has not consumed a worker — use only a ×4 grace period
    # to reap tasks lost after a broker restart.
    created = scan.created_at
    if created and created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    if created is None:
        return
    age = (datetime.now(timezone.utc) - created).total_seconds()
    threshold = settings.stale_session_seconds
    if str(result.state) in ("PENDING", "RECEIVED"):
        threshold *= 4
    if age > threshold:
        try:
            celery_app.control.revoke(scan.celery_task_id, terminate=True)
        except Exception as e:
            logger.warning("Revoking stale scan %s failed: %s", scan.celery_task_id, e)
        scan.status = "failed"
        scan.completed_at = datetime.now(timezone.utc)
        db.commit()
        publish_activity(
            "scan",
            f"Scan {scan.cidr} marked failed after timeout "
            f"(age={age:.0f}s > {settings.stale_session_seconds}s, celery_state={result.state})",
            level="warning",
            source_id=scan.id,
        )


def launch_scan(db: Session, body: ScanCreate) -> Scan:
    # Optional network scope (ROSARIO_ALLOWED_NETWORKS). No-op when not
    # configured. Enforce it in the service, not a ScanCreate field_validator, so
    # rejection returns 403 (outside the authorized scope), not a generic Pydantic 422,
    # and matches the check in launch_audit, which needs the DB to resolve
    # target_id → IP. A field validator cannot perform that lookup.
    if not settings.is_network_allowed(body.cidr):
        logger.warning("scan rejected outside authorized scope: %s (ROSARIO_ALLOWED_NETWORKS)", body.cidr)
        raise HTTPException(
            status_code=403,
            detail=f"Red fuera del scope autorizado: {body.cidr}",
        )

    active = db.query(Scan).filter(Scan.status.in_(["pending", "running"])).count()
    if active >= _MAX_CONCURRENT_SCANS:
        raise HTTPException(
            status_code=429,
            detail=f"Maximum of {_MAX_CONCURRENT_SCANS} concurrent scans reached; wait for one to finish",
        )

    from app.services import campaign_service
    active_campaign = campaign_service.get_active(db)
    scan = Scan(
        cidr=body.cidr,
        interface=body.interface,
        status="pending",
        campaign_id=active_campaign.id,
    )
    db.add(scan)
    db.commit()
    db.refresh(scan)

    try:
        task = celery_app.send_task(
            "tasks.scan.run_lan_scan",
            args=[scan.id, body.cidr, body.interface, body.safe_mode],
            queue="ros2",
        )
    except Exception as e:
        # Without this, a down broker would leave the scan "pending" forever;
        # no poller or admin reaper handles status="pending", and it would
        # keep counting against the concurrent scan limit.
        scan.status = "failed"
        scan.completed_at = datetime.now(timezone.utc)
        db.commit()
        logger.error("send_task failed to launch scan %s: %s", body.cidr, e)
        raise HTTPException(status_code=502, detail=f"No se pudo despachar la tarea: {e}") from e
    scan.celery_task_id = task.id
    scan.status = "running"
    db.commit()
    db.refresh(scan)

    publish_activity(
        "scan",
        f"Scan started on {body.cidr} (iface: {body.interface}"
        f"{', perfil seguro' if body.safe_mode else ''})",
        source_id=scan.id,
    )
    return scan


def get_scan_or_404(db: Session, scan_id: str) -> Scan:
    scan = db.get(Scan, scan_id)
    if not scan:
        raise HTTPException(status_code=404, detail="Scan no encontrado")
    _poll_scan(db, scan)
    db.refresh(scan)
    return scan


def get_all_scans(db: Session) -> list[Scan]:
    """Return scans in the active campaign (implicit scope).

    Reads only from the database. The background poller
    (services/state_poller.py) keeps `running` scans up to date, avoiding Redis
    pings in the HTTP request.
    """
    from app.services import campaign_service
    active = campaign_service.get_active(db)
    return (
        db.query(Scan)
        .filter(Scan.campaign_id == active.id)
        .order_by(Scan.created_at.desc())
        .all()
    )


def refresh_target_graph(db: Session, target: Target) -> str:
    """Launch a fresh graph reconnaissance by creating an AuditSession so the
    existing pipeline persists raw_output to target.graph_json on completion.

    Choose the recon module based on the detected version:
      - "1"             → ros1_recon
      - "2" / "1+2"     → ros2_recon (DDS has a richer surface; a dual-stack
                          target with a ROS 1 master already has its graph from
                          the previous recon)
      - "unknown"/None  → ros2_recon unless only master_uri is known (ROS 1).
    """
    from app.schemas.audit import AuditCreate
    from app.services.audit_service import launch_audit

    if target.ros_version == "1":
        module = "ros1_recon"
    elif target.ros_version in ("2", "1+2"):
        module = "ros2_recon"
    else:
        # Unknown version: if only a ROS 1 master is known, use ROS 1 recon;
        # otherwise, ROS 2 (the default for "any" routing).
        module = "ros1_recon" if target.master_uri else "ros2_recon"
    body = AuditCreate(target_id=target.id, module_name=module)
    session = launch_audit(db, body)
    return session.celery_task_id or ""
