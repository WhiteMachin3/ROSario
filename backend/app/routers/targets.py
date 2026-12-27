"""Target endpoints (discovered hosts): inventory, consolidated profile,
deep reconnaissance, and severity/security score map."""
from __future__ import annotations

import json
import logging
from typing import Dict, List

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.i18n import LanguageHeader, messages
from app.models import Scan, Target
from app.models.audit import AuditSession
from app.rate_limit import limiter
from app.schemas import TargetOut
from app.services import campaign_service, findings_query, watch_service
from app.services.audit_service import _poll_audit
from app.services.scan_service import refresh_target_graph

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/targets", tags=["targets"])

_SEVERITY_RANK = {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}


class WatchToggleBody(BaseModel):
    enabled: bool


@router.get("", response_model=List[TargetOut])
def list_targets(db: Session = Depends(get_db)):
    """List targets recorded by scans in the active campaign."""
    active = campaign_service.get_active(db)
    return (
        db.query(Target)
        .join(Scan, Target.scan_id == Scan.id)
        .filter(Scan.campaign_id == active.id)
        .order_by(Target.created_at.desc())
        .all()
    )


@router.get("/{target_id}", response_model=TargetOut)
def get_target(target_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    target = db.get(Target, target_id)
    if not target:
        raise HTTPException(status_code=404, detail=messages(lang)["missing_target"])
    # Poll running audits so a completed graph refresh is reflected in the response.
    for session in target.audits:
        if session.status == "running":
            _poll_audit(db, session)
    db.refresh(target)
    return target


@router.post("/{target_id}/graph-refresh", status_code=202)
@limiter.limit("3/minute")
def graph_refresh(target_id: str, request: Request, response: Response, db: Session = Depends(get_db)):
    target = db.get(Target, target_id)
    if not target:
        raise HTTPException(status_code=404, detail="Target no encontrado")
    task_id = refresh_target_graph(db, target)
    return {"task_id": task_id}


@router.post("/{target_id}/liveness")
@limiter.limit("30/minute")
def check_liveness(target_id: str, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    """On-demand liveness check: is this target still reachable?

    Synchronous (the worker responds in 1–2 seconds over ICMP/TCP), not a
    background audit or scan, so no polling is needed. Best effort: if the
    worker does not respond in time, return 502 and leave last_reachable
    unchanged so the last confirmed state is preserved.
    """
    target = db.get(Target, target_id)
    if not target:
        raise HTTPException(status_code=404, detail="Target no encontrado")

    try:
        result = watch_service.check_and_persist_liveness(db, target)
    except Exception as e:
        logger.warning("liveness check failed for target %s (%s): %s", target_id, target.ip, e)
        raise HTTPException(status_code=502, detail="No se pudo comprobar el target (worker no disponible)") from e

    return {
        "reachable": target.last_reachable,
        "checked_at": result["checked_at"],
        "last_seen_at": target.last_seen_at.isoformat() if target.last_seen_at else None,
        "rtt_ms": result.get("rtt_ms"),
        "method": result.get("method"),
    }


class ServiceProbeBody(BaseModel):
    # Use the same pattern as the worker (ROS_NAME_RE); reject it here so the
    # at the API boundary, a service_name with shell metacharacters prevents
    # the request from relying solely on worker validation (defense in depth —
    # see validate_ros_name in rosario_contracts).
    service_name: str = Field(min_length=1, max_length=255, pattern=r"^[A-Za-z0-9_/~-]+$")


@router.post("/{target_id}/services/probe")
@limiter.limit("30/minute")
def probe_service(target_id: str, body: ServiceProbeBody, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    """Last data seen for services: check on demand whether a service still
    exists (without invoking it) and, if so, update `last_seen_at` in its
    `graph_json.services` entry. Complements the passive mark already applied by
    every successful reconnaissance (`audit_service._finalize_recon_graph`)."""
    from app.services import service_probe

    target = db.get(Target, target_id)
    if not target:
        raise HTTPException(status_code=404, detail="Target no encontrado")
    return service_probe.probe_service(db, target, body.service_name)


@router.patch("/{target_id}/watch")
@limiter.limit("60/minute")
def set_watch(target_id: str, body: WatchToggleBody, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    """Enable or disable watch mode for a target. When enabled, the background loop
    (`app/services/watch_service.py`) checks its liveness every
    `WATCH_INTERVAL_SECONDS` without requiring repeated operator requests. This
    extends the on-demand check above."""
    target = db.get(Target, target_id)
    if not target:
        raise HTTPException(status_code=404, detail="Target no encontrado")
    enabled = body.enabled
    if enabled and not target.watch_enabled:
        watched = db.query(Target).filter(Target.watch_enabled.is_(True)).count()
        if watched >= watch_service.WATCH_MAX_TARGETS:
            raise HTTPException(
                status_code=409,
                detail=f"Watch mode supports at most {watch_service.WATCH_MAX_TARGETS} targets.",
            )
    target.watch_enabled = enabled
    db.commit()
    return {"watch_enabled": target.watch_enabled}


# ─────────────────────────────────────────────────────────────────────────────
# Recon orchestrator: launch a batch of reconnaissance modules.
# ─────────────────────────────────────────────────────────────────────────────

# Recon pipelines per ROS stack. The backend dispatches them as regular audits
# (each creates its own AuditSession + report). The frontend polls
# and show combined progress. The first item in order completes first.
_RECON_PIPELINES = {
    "1": [
        "ros1_recon",            # XML-RPC graph
        "ros1_xmlrpc_probe",     # master fingerprint
        "ros1_param_dump",       # params + sensibles
        "robot_fingerprint",     # marca/modelo
        "ros2_rosbridge_probe",  # Is a WebSocket bridge available? This also works for ROS 1.
        "passive_traffic_audit", # backend cloud, MQTT, etc.
    ],
    "2": [
        "ros2_discover",         # sniff RTPS
        "ros2_recon",            # grafo nodes/topics/services/actions
        "ros2_param_dump",       # params
        "ros2_secure_probe",     # SROS2 ausente
        "ros2_dds_probe",        # vendor DDS
        "ros2_action_enum",      # action servers
        "ros2_tf_tree",          # Structured TF tree
        "ros2_rosbridge_probe",  # rosbridge si existe
        "robot_fingerprint",
        "passive_traffic_audit",
    ],
}


@router.post("/{target_id}/recon-deep", status_code=202)
@limiter.limit("3/minute")
def recon_deep(request: Request, response: Response, target_id: str, db: Session = Depends(get_db)):
    """Launch the full reconnaissance pipeline for the target.

    Each pipeline module is dispatched as an independent audit. The frontend polls
    `/audits` normally and tracks completion. There is no parent audit; instead,
    N parallel sessions with different `module_name` values target the same
    `target_id`. This makes the pipeline:
      - Cancellable per session (stop one without stopping all)
      - Visible in GraphPage / TargetProfilePage as N reports
      - Reusable; individual modules can still be launched on their own

    Own rate limit (3/min): internally dispatches up to 10 `launch_audit()` calls
    per request (the concurrency cap excludes items within this batch; see
    `enforce_concurrency_cap`). It bypasses `/audits`, so that endpoint’s rate
    limit did not apply despite the batch being more intensive than one audit.
    """
    from app.schemas.audit import AuditCreate
    from app.services.audit_service import count_active_sessions, launch_audit, _MAX_CONCURRENT_SESSIONS_PER_TARGET

    target = db.get(Target, target_id)
    if not target:
        raise HTTPException(status_code=404, detail="Target no encontrado")

    # If the version is unknown, assume ROS 2 (DDS defaults to open).
    pipeline_key = target.ros_version if target.ros_version in ("1", "2") else "2"
    modules = _RECON_PIPELINES[pipeline_key]

    # Check capacity ONCE before the batch, not once per module. The pipeline
    # ROS 2 pipeline has 10 modules, above the global limit of 8. Checking the
    # limit in every `launch_audit` made the batch count against itself, so
    # the last two modules were always rejected.
    # If the target was ALREADY saturated by something outside this batch (another
    # playbook, manual sessions), continue respecting the cap — only
    # Exempt this batch from counting against itself while dispatching.
    pre_existing_active = count_active_sessions(db, target_id)
    if pre_existing_active >= _MAX_CONCURRENT_SESSIONS_PER_TARGET:
        raise HTTPException(
            status_code=429,
            detail=(
                f"Target already has {pre_existing_active} active sessions (limit "
                f"{_MAX_CONCURRENT_SESSIONS_PER_TARGET}); wait for one to finish before running full reconnaissance"
            ),
        )

    sessions = []
    skipped = []
    for module_name in modules:
        try:
            body = AuditCreate(target_id=target_id, module_name=module_name)
            session = launch_audit(db, body, enforce_concurrency_cap=False)
            sessions.append({"id": session.id, "module": module_name})
        except Exception as e:
            # A module may fail validation (e.g. while the catalog is still loading).
            # Continue with the remaining modules; the orchestrator is best effort.
            skipped.append({"module": module_name, "reason": str(e)[:120]})

    return {
        "target_id": target_id,
        "ros_version": pipeline_key,
        "launched": sessions,
        "skipped": skipped,
        "count": len(sessions),
    }


@router.get("/{target_id}/severity_map")
def severity_map(target_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    """Return the maximum severity per graph element (topic/service/node).

    Cross-reference all completed audit reports for the target with audit
    parameters (topic/service_name/spoof_node_name from params_json) to
    determine which graph elements were targeted and at what severity.

    The frontend uses this to color graph nodes and topics by severity (a severity
    overlay on the graph).

    Structure: {
        topics:   {<topic_name>:   <max_severity>},
        services: {<service_name>: <max_severity>},
        nodes:    {<node_name>:    <max_severity>},
        overall:  <max_severity> | null,
    }
    """
    target = db.get(Target, target_id)
    if not target:
        raise HTTPException(status_code=404, detail=messages(lang)["missing_target"])

    sessions = (
        db.query(AuditSession)
        .options(joinedload(AuditSession.report))
        .filter(AuditSession.target_id == target_id)
        .filter(AuditSession.status == "done")
        .all()
    )

    def _bump(d: Dict[str, str], key: str, sev: str) -> None:
        if not key:
            return
        cur = d.get(key)
        if cur is None or _SEVERITY_RANK.get(sev, -1) > _SEVERITY_RANK.get(cur, -1):
            d[key] = sev

    topics: Dict[str, str] = {}
    services: Dict[str, str] = {}
    nodes: Dict[str, str] = {}
    overall: str | None = None

    for s in sessions:
        if not s.report:
            continue
        sev = s.report.severity
        if overall is None or _SEVERITY_RANK.get(sev, -1) > _SEVERITY_RANK.get(overall, -1):
            overall = sev
        try:
            params = json.loads(s.params_json or "{}")
        except (ValueError, TypeError):
            params = {}
        _bump(topics, params.get("topic") or "", sev)
        _bump(services, params.get("service_name") or "", sev)
        _bump(nodes, params.get("spoof_node_name") or "", sev)

    counts = findings_query.severity_breakdown(db, target_id)
    return {
        "topics": topics,
        "services": services,
        "nodes": nodes,
        "overall": overall,
        # Score 0–100 (null if unevaluated): computed in SQL with JSON1, without parsing blobs.
        "security_score": findings_query.security_score(db, target_id, counts),
        "severity_counts": counts,
    }
