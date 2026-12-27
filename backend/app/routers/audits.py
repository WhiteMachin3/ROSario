"""Audit endpoints: module catalog, launch/query/cancel sessions, and download
their artifacts (logs, PCAP, rosbag)."""
import json
import re
from pathlib import Path
from typing import List

import redis
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.config import settings
from app.redis_client import get_sync_redis
from app.database import get_db
from app.models.audit import AuditSession
from app.rate_limit import limiter
from app.schemas import AuditCreate, AuditSessionOut
from app.services import module_catalog
from app.services.audit_service import launch_audit, cancel_audit, get_audit_or_404, get_all_audits
from app.utils import sanitize_text

router = APIRouter(prefix="/api/v1/audits", tags=["audits"])

_LEVEL_PREFIX = {
    "info":    "[INFO]",
    "warning": "[WARN]",
    "error":   "[ERR!]",
    "success": "[OK  ]",
}


@router.get("/modules")
def list_modules(refresh: bool = False):
    """Return the catalog of modules available in the workers.

    Each entry includes name, ros_version, phase, description, and the required
    and optional parameters declared by the module. The frontend uses this to
    build ModuleSelector dynamically; the backend validates AuditCreate before
    dispatching work to Celery.

    Query parameter `refresh=true` forces a reload, ignoring the cache TTL.
    """
    if refresh:
        module_catalog.invalidate()
    catalog = module_catalog.get_catalog()
    # Stable list ordered by phase → ros_version → name
    phase_order = {"recon": 0, "exploit": 1, "post": 2}
    items = sorted(
        catalog.values(),
        key=lambda m: (phase_order.get(m.get("phase", "zzz"), 9), m.get("ros_version", ""), m.get("name", "")),
    )
    return {"modules": items, "count": len(items)}


@router.post("", response_model=AuditSessionOut, status_code=202)
@limiter.limit("10/minute")
def create_audit(request: Request, response: Response, body: AuditCreate, db: Session = Depends(get_db)):
    return launch_audit(db, body)


@router.get("", response_model=List[AuditSessionOut])
def list_audits(db: Session = Depends(get_db)):
    return get_all_audits(db)


@router.get("/{session_id}", response_model=AuditSessionOut)
def get_audit(session_id: str, db: Session = Depends(get_db)):
    return get_audit_or_404(db, session_id)


@router.post("/{session_id}/cancel", status_code=200)
def cancel_audit_session(session_id: str, db: Session = Depends(get_db)):
    session = db.get(AuditSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Sesión no encontrada")
    cancel_audit(db, session)
    return {"status": "cancelled"}


@router.post("/{session_id}/revert", status_code=200)
def revert_audit_session(session_id: str, db: Session = Depends(get_db)):
    """Revert the effect of a reversible offensive module.

    Synchronous: waits for real confirmation from the worker (up to 10 seconds)
    before responding. Returns 200, not 202, because the revert outcome is known
    when the response is sent (see `audit_service.revert_audit`)."""
    from app.services.audit_service import revert_audit
    return revert_audit(db, session_id)


@router.get("/{session_id}/graph-diff")
def audit_graph_diff(session_id: str, db: Session = Depends(get_db)):
    """Graph diff before and after the module: added, removed, or changed nodes,
    topics, and services, plus both snapshots for rendering."""
    from app.models.audit import AuditReport
    from app.services import graph_diff as gd

    report = db.query(AuditReport).filter(AuditReport.session_id == session_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Reporte no encontrado")
    if not (report.pre_snapshot_json and report.post_snapshot_json):
        raise HTTPException(status_code=404, detail="Sin instantáneas antes/después para este reporte")
    before = json.loads(report.pre_snapshot_json)
    after = json.loads(report.post_snapshot_json)
    return {"before": before, "after": after, "diff": gd.diff(before, after)}


_UUID_RE = re.compile(r"[0-9a-fA-F-]{1,64}")


def _validate_session_id(session_id: str) -> None:
    """Prevent path traversal/injection in endpoints that accept raw session_id."""
    if not _UUID_RE.fullmatch(session_id):
        raise HTTPException(status_code=400, detail="session_id inválido")


def _pcap_path_for(session_id: str) -> Path:
    """PCAP path for a session_id."""
    _validate_session_id(session_id)
    return Path(settings.pcaps_dir) / f"{session_id}.pcap"


def _bag_path_for(session_id: str) -> Path | None:
    """Path to the rosbag for a session_id, or None if it does not exist.

    The ros1_bag_steal module writes {BAGS_DIR}/{id}.bag (a single file). The
    ros2_bag_steal module writes {BAGS_DIR}/{id}/ (a rosbag2 directory) and
    packages it as {BAGS_DIR}/{id}.bag.tar.gz for download. Check the tar.gz
    first (ROS 2), then the .bag (ROS 1).
    """
    _validate_session_id(session_id)
    bags_dir = Path(settings.bags_dir)
    tar = bags_dir / f"{session_id}.bag.tar.gz"
    if tar.exists() and tar.stat().st_size > 0:
        return tar
    raw = bags_dir / f"{session_id}.bag"
    if raw.exists() and raw.stat().st_size > 0:
        return raw
    return None


@router.get("/{session_id}/pcap")
def download_pcap(session_id: str, db: Session = Depends(get_db)):
    """Download the PCAP captured while the module ran.

    The worker writes it to `/data/pcaps/{session_id}.pcap` during `execute()`.
    Returns HTTP 404 if it does not exist (e.g. tcpdump is unavailable or the
    module captured no traffic).
    """
    _validate_session_id(session_id)
    session = db.get(AuditSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Sesión no encontrada")
    path = _pcap_path_for(session_id)
    # Same threshold as AuditReport.pcap_available: discard headers-only captures
    # (24 bytes is only the libpcap file header, with no packets). The frontend
    # hides the button in that case, so the endpoint should behave consistently.
    if not path.exists() or path.stat().st_size <= 100:
        raise HTTPException(status_code=404, detail="PCAP no disponible para esta sesión")
    filename = f"rosario-{session.module_name}-{session_id[:8]}.pcap"
    return FileResponse(
        path,
        media_type="application/vnd.tcpdump.pcap",
        filename=filename,
    )


@router.get("/{session_id}/bag")
def download_bag(session_id: str, db: Session = Depends(get_db)):
    """Download the rosbag generated by ros1_bag_steal / ros2_bag_steal.

    For ROS 1: .bag (classic rosbag binary).
    For ROS 2: .bag.tar.gz (rosbag2 with metadata.yaml + sqlite3).
    """
    _validate_session_id(session_id)
    session = db.get(AuditSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Sesión no encontrada")
    path = _bag_path_for(session_id)
    if path is None:
        raise HTTPException(status_code=404, detail="Bag no disponible para esta sesión")
    # Deterministic MIME type and extension
    if path.suffix == ".gz":
        media = "application/gzip"
        ext = "bag.tar.gz"
    else:
        media = "application/octet-stream"
        ext = "bag"
    filename = f"rosario-{session.module_name}-{session_id[:8]}.{ext}"
    return FileResponse(path, media_type=media, filename=filename)


@router.get("/{session_id}/logs")
def download_logs(
    session_id: str,
    format: str = Query("json", pattern="^(json|txt)$"),
    db: Session = Depends(get_db),
):
    """Return the log history persisted in Redis for this session.

    Logs are stored in `rosario:logs:{session_id}:history` (LIST with LTRIM +
    EXPIRE, configurable through `LOG_HISTORY_MAX` and `LOG_HISTORY_TTL_HOURS`).
    Returns HTTP 404 if the TTL has expired for an old session.

    `?format=json` (default): JSON array of sanitized LogEntry objects.
    `?format=txt`: one line per log in `HH:MM:SS [LVL] message` format, useful
    for attaching to reports or using `tail -f` in a shell.
    """
    _validate_session_id(session_id)
    session = db.get(AuditSession, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Sesión no encontrada")

    key = f"rosario:logs:{session_id}:history"
    try:
        r = get_sync_redis("logs")
        raw_entries = r.lrange(key, 0, -1) or []
    except redis.RedisError as exc:
        raise HTTPException(status_code=503, detail="Redis no disponible") from exc

    # LPUSH inserts newest-first → reverse for chronological order
    entries: list[dict] = []
    for raw in reversed(raw_entries):
        try:
            txt = raw.decode() if isinstance(raw, bytes) else raw
            obj = json.loads(txt)
            # Sanitize messages: modules that capture binary traffic may
            # include C0 control bytes that are invalid in JSON.
            obj["message"] = sanitize_text(obj.get("message", "")) or ""
            entries.append(obj)
        except (ValueError, TypeError, AttributeError):
            continue  # corrupt Redis log entry — skip it

    if not entries:
        raise HTTPException(status_code=404, detail="Sin logs para esta sesión (expirado o no ejecutado)")

    if format == "txt":
        lines = []
        for e in entries:
            ts = (e.get("timestamp") or "")[11:19] or "--:--:--"
            level = e.get("level", "info")
            prefix = _LEVEL_PREFIX.get(level, "[????]")
            lines.append(f"{ts} {prefix} {e.get('message', '')}")
        body = "\n".join(lines) + "\n"
        filename = f"rosario-{session.module_name}-{session_id[:8]}.log"
        return Response(
            content=body,
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f"attachment; filename={filename}"},
        )

    return {"session_id": session_id, "count": len(entries), "entries": entries}
