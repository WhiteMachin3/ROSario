"""Campaign business logic (audit sessions).

A Campaign is a logical container for scans, audits, and reports in a coherent
work session. Exactly ONE campaign is active at a time (`is_active=True`); new
resources inherit its `campaign_id`.
"""
from __future__ import annotations

import logging
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Optional

from fastapi import HTTPException
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.i18n import messages
from app.activity import publish_activity
from app.celery_app import celery_app
from app.models import Campaign, PlaybookRun, Scan, Target
from app.services import session_cleanup
from app.models.audit import AuditReport, AuditSession

logger = logging.getLogger(__name__)

_SEVERITY_ORDER = ("info", "low", "medium", "high", "critical")


def _max_severity(severities: list[str]) -> Optional[str]:
    """Return the highest severity in a list, or None if it is empty."""
    if not severities:
        return None
    return max(severities, key=lambda s: _SEVERITY_ORDER.index(s) if s in _SEVERITY_ORDER else -1)


def _ensure_active(db: Session) -> Campaign:
    """Choose an open replacement inside the current transaction."""
    db.flush()
    current = db.query(Campaign).filter_by(is_active=True).first()
    if current and current.status == "active":
        return current
    if current:
        current.is_active = False
        db.flush()
    replacement = db.query(Campaign).filter_by(status="active").order_by(
        Campaign.created_at.desc(), Campaign.id
    ).first()
    if not replacement:
        replacement = Campaign(name="Default", description="Default session")
        db.add(replacement)
    replacement.is_active = True
    replacement.closed_at = None
    db.flush()
    return replacement


def get_or_create_default(db: Session) -> Campaign:
    """Ensure an active campaign within the caller's transaction."""
    return _ensure_active(db)


def get_active(db: Session) -> Campaign:
    """Read the active campaign, committing only when lazy initialization is needed."""
    current = db.query(Campaign).filter_by(is_active=True, status="active").first()
    if current:
        return current
    replacement = get_or_create_default(db)
    db.commit()
    return replacement


def list_campaigns(db: Session) -> list[Campaign]:
    return db.query(Campaign).order_by(Campaign.created_at.desc()).all()


def get_or_404(db: Session, campaign_id: str, *, lang: str = "en") -> Campaign:
    c = db.get(Campaign, campaign_id)
    if not c:
        raise HTTPException(status_code=404, detail=messages(lang)["missing_campaign"])
    return c


def create(db: Session, *, name: str, description: Optional[str] = None,
           scope_cidr: Optional[str] = None, notes: Optional[str] = None,
           webhook_url: Optional[str] = None, webhook_format: Optional[str] = None,
           activate: bool = True) -> Campaign:
    c = Campaign(name=name, description=description, scope_cidr=scope_cidr, notes=notes,
                 webhook_url=webhook_url, webhook_format=webhook_format)
    db.add(c)
    db.flush()
    if activate:
        _transition(db, c, "active")
    else:
        _ensure_active(db)
    db.commit()
    publish_activity("system", f"New audit session: {c.name}", level="success", source_id=c.id)
    return c


def _transition(db: Session, campaign: Campaign, status: str) -> None:
    if status == "active":
        db.query(Campaign).filter(Campaign.id != campaign.id, Campaign.is_active.is_(True)).update(
            {"is_active": False}, synchronize_session="fetch"
        )
        campaign.closed_at = None
        campaign.is_active = True
    elif status in ("closed", "archived"):
        campaign.is_active = False
        campaign.closed_at = campaign.closed_at or datetime.now(timezone.utc)
    else:
        raise ValueError("Unknown campaign status")
    campaign.status = status
    _ensure_active(db)


def patch(db: Session, campaign: Campaign, **fields) -> Campaign:
    status = fields.pop("status", None)
    for key, value in fields.items():
        if key in {"description", "scope_cidr", "notes"}:
            setattr(campaign, key, value or None)
        elif key in {"name", "webhook_url", "webhook_format"} and value is not None:
            setattr(campaign, key, value)
    if status is not None:
        _transition(db, campaign, status)
    db.commit()
    return campaign


def activate_campaign(db: Session, campaign: Campaign) -> Campaign:
    _transition(db, campaign, "active")
    db.commit()
    publish_activity("system", f"Session active: {campaign.name}", level="info", source_id=campaign.id)
    return campaign


def close_campaign(db: Session, campaign: Campaign) -> Campaign:
    _transition(db, campaign, "closed")
    db.commit()
    publish_activity("system", f"Session closed: {campaign.name}", level="warning", source_id=campaign.id)
    return campaign


def delete_campaign(db: Session, campaign: Campaign) -> dict:
    """Delete related rows atomically. Defer external effects until commit."""
    task_ids = [
        task_id
        for model in (AuditSession, Scan)
        for task_id, in db.query(model.celery_task_id).filter_by(
            campaign_id=campaign.id, status="running"
        )
        if task_id
    ]
    scan_ids = db.query(Scan.id).filter(Scan.campaign_id == campaign.id)
    sessions = db.query(AuditSession.id).filter(AuditSession.campaign_id == campaign.id)
    audit_ids = [aid for aid, in sessions]
    scan_count = scan_ids.count()
    counts = {
        "scans": scan_count,
        "audits": len(audit_ids),
        "reports": (
            db.query(AuditReport).filter(AuditReport.session_id.in_(sessions)).count()
            if audit_ids else 0
        ),
        "targets": (
            db.query(Target).filter(Target.scan_id.in_(scan_ids)).count()
            if scan_count else 0
        ),
        "revoked_tasks": 0,
    }

    target_ids = db.query(Target.id).filter(Target.scan_id.in_(scan_ids))
    for model in (PlaybookRun, AuditSession):
        if db.query(model.id).filter(
            model.target_id.in_(target_ids), model.campaign_id.is_distinct_from(campaign.id)
        ).first():
            raise HTTPException(status_code=409, detail="Another campaign references these targets")
    db.query(PlaybookRun).filter(
        (PlaybookRun.campaign_id == campaign.id) | PlaybookRun.target_id.in_(target_ids)
    ).delete(synchronize_session=False)
    if audit_ids:
        session_cleanup.schedule(db, audit_ids)
        db.query(AuditReport).filter(AuditReport.session_id.in_(sessions)).delete(
            synchronize_session=False
        )
        db.query(AuditSession).filter(AuditSession.campaign_id == campaign.id).delete(
            synchronize_session=False
        )
    if scan_count:
        db.query(Target).filter(Target.scan_id.in_(scan_ids)).delete(
            synchronize_session=False
        )
        db.query(Scan).filter(Scan.campaign_id == campaign.id).delete(
            synchronize_session=False
        )

    name = campaign.name  # for the log before deletion
    db.delete(campaign)
    _ensure_active(db)
    db.commit()
    for task_id in task_ids:
        try:
            celery_app.control.revoke(task_id, terminate=True)
            counts["revoked_tasks"] += 1
        except Exception:
            logger.warning("Task cancellation failed after campaign deletion", exc_info=True)
    session_cleanup.drain(audit_ids)

    publish_activity(
        "system",
        f"Session deleted: {name} ({counts['scans']} scans, {counts['audits']} audits)",
        level="warning",
    )

    return counts


def with_stats(db: Session, c: Campaign) -> dict:
    """Use the same aggregate queries for a single campaign and a full list."""
    return list_with_stats(db, [c])[0]


def list_with_stats(db: Session, campaigns: list[Campaign]) -> list[dict]:
    """Compute counts and severity in SQLite, returning at most two rows per campaign."""
    if not campaigns:
        return []
    ids = [c.id for c in campaigns]
    scan_counts = dict(
        db.query(Scan.campaign_id, func.count())
        .filter(Scan.campaign_id.in_(ids))
        .group_by(Scan.campaign_id)
        .all()
    )
    # Each session has at most one report. An outer join also counts sessions
    # without reports. SQLite takes the bare severity from the row with the
    # sole MAX, preserving unknown legacy labels ahead of missing reports.
    rank = case(
        *((AuditReport.severity == name, i) for i, name in enumerate(_SEVERITY_ORDER)),
        (AuditReport.severity.is_not(None), -1),
        else_=-2,
    )
    stats = (
        db.query(AuditSession.campaign_id, func.count(), AuditReport.severity, func.max(rank))
        .outerjoin(AuditReport, AuditReport.session_id == AuditSession.id)
        .filter(AuditSession.campaign_id.in_(ids))
        .group_by(AuditSession.campaign_id)
    )
    audit_counts = {}
    severities = {}
    for campaign_id, count, severity, _ in stats:
        audit_counts[campaign_id] = count
        severities[campaign_id] = severity

    return [
        {
            "id": c.id,
            "name": c.name,
            "description": c.description,
            "scope_cidr": c.scope_cidr,
            "status": c.status,
            "is_active": c.is_active,
            "notes": c.notes,
            "created_at": c.created_at,
            "closed_at": c.closed_at,
            "webhook_url": c.webhook_url,
            "webhook_format": c.webhook_format,
            "scan_count": scan_counts.get(c.id, 0),
            "audit_count": audit_counts.get(c.id, 0),
            "max_severity": severities.get(c.id),
        }
        for c in campaigns
    ]


def aggregate_campaign_report(db: Session, campaign: Campaign) -> dict:
    """Consolidate all campaign reports for the unified report.

    Returns campaign metadata, a host table (maximum severity and security
    score), all findings (with target_ip and source module), and overall
    severity. `report_service` uses this to render PDF/HTML/Markdown.

    Excludes findings marked `false_positive` (previously only the individual
    export in `routers/reports.py` did this, making the consolidated report
    inconsistent with triage) and collapses repeated occurrences of the same
    finding **within one host** (`occurrences`). Cross-host duplicates (the
    same finding on different hosts) are retained because they represent real
    scope information, not noise."""
    from app.services import findings_query

    grouped: dict[tuple[str, str, str], dict] = {}
    host_sev: dict[str, Counter] = defaultdict(Counter)
    hosts_seen: set[str] = set()
    host_done: set[str] = set()
    for r, findings_for_report in findings_query.campaign_findings(db, campaign.id, completed_only=False):
        ip = r.target_ip or r.target_id or "—"
        if r.target_id:
            hosts_seen.add(ip)
            if r.status == "done":
                host_done.add(ip)
        for f in findings_for_report:
            title = f.get("title", "")
            severity = f.get("severity", "info") or "info"
            host_sev[ip][severity] += 1
            key = (ip, title, severity)
            g = grouped.get(key)
            if g is None:
                grouped[key] = {**f, "target_ip": ip, "module": r.module_name, "occurrences": 1}
            else:
                g["occurrences"] += 1

    findings = list(grouped.values())
    hosts = [
        {
            "ip": ip,
            "severity": _max_severity(list(host_sev[ip])),
            # This report is campaign-scoped and already excludes false positives
            # of host_sev. Reusing the target’s global score counted findings
            # from other campaigns, which would contradict the visible table.
            "score": (
                max(
                    0,
                    100 - sum(
                        findings_query._SCORE_WEIGHTS.get(sev, 0) * count
                        for sev, count in host_sev[ip].items()
                    ),
                )
                if ip in host_done else None
            ),
        }
        for ip in sorted(hosts_seen)
    ]

    overall = _max_severity([f.get("severity", "info") for f in findings])

    return {
        "id": campaign.id,
        "name": campaign.name,
        "created_at": campaign.created_at.isoformat() if campaign.created_at else "",
        "n_hosts": len(hosts),
        "hosts": hosts,
        "findings": findings,
        "overall": overall,
    }
