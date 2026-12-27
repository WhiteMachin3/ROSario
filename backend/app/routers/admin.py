"""Administration endpoints for maintenance tasks such as resetting state and
clearing Redis keys (logs, history, and subscriptions)."""
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

import redis

logger = logging.getLogger(__name__)

from app.celery_app import celery_app
from app.config import settings
from app.i18n import LanguageHeader, messages
from app.database import get_db
from app.models import Annotation, BagJob, Campaign, Scan, Target
from app.models.audit import AuditReport, AuditSession
from app.models.playbook import PlaybookRun
from app.rate_limit import limiter
from app.redis_client import ACTIVITY_HISTORY_KEY, ACTIVITY_HISTORY_MAX, get_sync_redis
from app.services import audit_trail_service, campaign_service, reset_cleanup

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])


@router.post("/reset")
@limiter.limit("2/minute")
def reset_all(request: Request, response: Response, db: Session = Depends(get_db)):
    """Delete operational data for scans, audits, campaigns, bags, and playbooks.

    Preserves configuration (authentication, payloads, and playbook definitions)
    and the append-only forensic log. Revokes active tasks and removes their artifacts.
    """
    try:
        batch = reset_cleanup.inventory(db)
    except Exception as exc:
        db.rollback()
        logger.warning("Reset inventory unavailable (%s)", type(exc).__name__)
        detail = messages(request.headers.get("accept-language"))["reset_unavailable"]
        raise HTTPException(status_code=503, detail=detail) from exc
    revoked, cancelled = _cancel_active_jobs(db)
    counts = _reset_database(db, revoked)
    cleaned = reset_cleanup.drain(batch, counts)
    return {"status": "ok" if cleaned and cancelled else "partial", "deleted": counts}


def _cancel_active_jobs(db: Session) -> tuple[int, bool]:
    complete = True
    revoked_tasks = 0
    for model, states in (
        (AuditSession, ("running",)),
        (Scan, ("running",)),
        (BagJob, ("pending", "running")),
    ):
        for job in db.query(model).filter(model.status.in_(states)):
            if not job.celery_task_id:
                continue
            try:
                celery_app.control.revoke(job.celery_task_id, terminate=True)
                revoked_tasks += 1
            except Exception:
                complete = False
                logger.warning("Could not revoke %s %s", model.__name__, job.id, exc_info=True)

    # Playbooks run in a local thread: marking it terminal stops the
    # next step; the in-progress AuditSession was already revoked in the previous loop.
    now = datetime.now(timezone.utc)
    running_playbooks = db.query(PlaybookRun).filter(PlaybookRun.status == "running").all()
    for run in running_playbooks:
        run.status = "failed"
        run.completed_at = now

    return revoked_tasks, complete


def _reset_database(db: Session, revoked_tasks: int) -> dict[str, int]:
    """Delete children before parents and recreate the default in the same commit."""
    tables = (
        ("reports", AuditReport), ("audits", AuditSession), ("playbook_runs", PlaybookRun),
        ("bag_jobs", BagJob), ("annotations", Annotation), ("targets", Target),
        ("scans", Scan), ("campaigns", Campaign),
    )
    counts = {"revoked_tasks": revoked_tasks}
    try:
        db.flush()  # Session autoflush is disabled. Apply pending updates before bulk deletes.
        # Use affected rows, so concurrent writes cannot skew a separate COUNT.
        for key, model in tables:
            counts[key] = db.query(model).delete(synchronize_session=False)
        campaign_service.get_or_create_default(db)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return counts


def _purge_keys(client: redis.Redis, pattern: str) -> int:
    return sum(client.delete(key) for key in client.scan_iter(pattern))


# ─────────────────────────────────────────────────────────────────────────────
# Workers, Redis, orphaned sessions, and error log
# ─────────────────────────────────────────────────────────────────────────────


@router.get("/workers/stats")
def workers_stats() -> dict[str, Any]:
    """Celery worker statistics: queues, actual concurrency, and active, scheduled,
    and reserved tasks for each worker.

    These details do not belong in /system/info, which is a fast liveness endpoint.
    This endpoint allows about 3 seconds of latency because /admin refreshes on demand.

    Each `inspect` method performs an independent broadcast round trip through
    the Redis broker. It waits for the full `timeout` even when workers respond
    immediately, because Redis does not notify the inspector when a response
    arrives. Sequential calls took about 18 seconds (6 × 3s) in the stack;
    running them in parallel takes about 3 seconds (the maximum, not the sum),
    since these are independent I/O calls on the same broker, not CPU-bound work."""
    try:
        inspector = celery_app.control.inspect(timeout=3.0)
        with ThreadPoolExecutor(max_workers=6) as pool:
            f_ping = pool.submit(inspector.ping)
            f_active = pool.submit(inspector.active)
            f_scheduled = pool.submit(inspector.scheduled)
            f_reserved = pool.submit(inspector.reserved)
            f_queues = pool.submit(inspector.active_queues)
            f_stats = pool.submit(inspector.stats)
            ping = f_ping.result() or {}
            active = f_active.result() or {}
            scheduled = f_scheduled.result() or {}
            reserved = f_reserved.result() or {}
            queues = f_queues.result() or {}
            stats = f_stats.result() or {}
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}", "workers": []}

    workers = []
    for name, pong in ping.items():
        online = isinstance(pong, dict) and "ok" in pong
        worker_queues = [q["name"] for q in (queues.get(name) or [])]
        ros_version = "1" if "ros1" in worker_queues else "2" if "ros2" in worker_queues else None
        w_stats = stats.get(name) or {}
        pool = w_stats.get("pool") or {}
        workers.append({
            "name": name,
            "status": "online" if online else "offline",
            "ros_version": ros_version,
            "queues": worker_queues,
            "concurrency":    pool.get("max-concurrency"),
            "processes":      pool.get("processes") or [],
            "active_tasks":   len(active.get(name) or []),
            "scheduled_tasks": len(scheduled.get(name) or []),
            "reserved_tasks": len(reserved.get(name) or []),
            "total_completed": w_stats.get("total") or {},
            "pid":  w_stats.get("pid"),
            "broker": (w_stats.get("broker") or {}).get("hostname"),
        })
    return {"workers": workers}


@router.post("/workers/{worker_name}/restart")
def workers_restart(worker_name: str, lang: LanguageHeader = "en"):
    """Ask a worker to recycle all of its child processes (`pool_restart`).

    This is equivalent to a graceful kill: tasks in progress finish, and new tasks
    start in fresh processes. Useful after updating a module with `docker cp` or
    when a worker is in an unhealthy state.
    """
    if not re.fullmatch(r"[a-zA-Z0-9._@%-]{1,80}", worker_name):
        raise HTTPException(status_code=400, detail=messages(lang)["worker_name"])
    try:
        # broadcast with destination = only the requested worker
        reply = celery_app.control.broadcast(
            "pool_restart",
            arguments={"reload": False},
            destination=[worker_name],
            reply=True,
            timeout=5.0,
        )
        return {"status": "ok", "worker": worker_name, "reply": reply}
    except Exception as e:
        raise HTTPException(status_code=502, detail=messages(lang)["restart_error"]) from e


# Allowed patterns for selective purge/stats — strict whitelist, no
# free glob. Prevent accidental clicks from deleting arbitrary keys or passing
# a `*` that would delete everything in Redis. Each label maps to a fixed pattern and DB
# where it lives (db 0 = Celery broker, db 1 = logs/activity/topic streaming —
# separate databases rather than one shared keyspace).
_ALLOWED_PURGE_PATTERNS: dict[str, tuple[str, Literal["broker", "logs"]]] = {
    "celery_task_meta":    ("celery-task-meta-*", "broker"),
    "logs_per_session":    ("rosario:logs:*:history", "logs"),
    "activity_history":    (ACTIVITY_HISTORY_KEY, "logs"),
    "topic_subscriptions": ("rosario:taskid:*", "logs"),
}


def _db_label(url: str) -> str:
    """'redis://:pw@host:6379/1' -> 'db1'."""
    n = urlparse(url).path.lstrip("/") or "0"
    return f"db{n}"


@router.get("/redis/stats")
def redis_stats(lang: LanguageHeader = "en") -> dict[str, Any]:
    """Instance-wide memory, total keys, ROSario key-pattern breakdown, and average TTL.

    `maxmemory` is instance-wide, not per database, so it is read through the broker
    connection. `INFO keyspace` is also instance-wide and returns every database
    with keys, regardless of the selected DB. Therefore, keys_total and
    keys_with_ttl aggregate DB 0 (broker) and DB 1 (logs/activity/topic streams).
    Counting only DB 0 would understate usage because most application keys live
    in DB 1. The pattern breakdown still queries each key in its actual database."""
    try:
        r_broker = get_sync_redis("broker")
        info = r_broker.info("memory")
        keyspace = r_broker.info("keyspace") or {}
        db_broker = keyspace.get(_db_label(settings.redis_url)) or {}
        db_logs = keyspace.get(_db_label(settings.redis_logs_url)) or {}

        breakdown = {}
        for label, (pat, which) in _ALLOWED_PURGE_PATTERNS.items():
            r = r_broker if which == "broker" else get_sync_redis(which)
            count = sum(1 for _ in r.scan_iter(pat))
            breakdown[label] = {"pattern": pat, "count": count}

        keys_total = db_broker.get("keys", 0) + db_logs.get("keys", 0)
        keys_with_ttl = db_broker.get("expires", 0) + db_logs.get("expires", 0)
        # Weighted average by number of keys with a TTL in each DB, not a simple average
        # of the two averages — a DB with no TTL keys should not have equal weight.
        ttl_weighted_sum = (
            (db_broker.get("avg_ttl", 0) or 0) * db_broker.get("expires", 0)
            + (db_logs.get("avg_ttl", 0) or 0) * db_logs.get("expires", 0)
        )
        avg_ttl = (ttl_weighted_sum / keys_with_ttl) if keys_with_ttl else 0

        return {
            "used_memory_bytes": info.get("used_memory", 0),
            "used_memory_human": info.get("used_memory_human", "?"),
            "maxmemory_bytes":   info.get("maxmemory", 0) or None,
            "keys_total":        keys_total,
            "keys_with_ttl":     keys_with_ttl,
            "avg_ttl_seconds":   round(avg_ttl / 1000, 0),
            "breakdown":         breakdown,
        }
    except Exception as e:
        raise HTTPException(status_code=503, detail=messages(lang)["redis_unavailable"]) from e


@router.post("/redis/purge")
def redis_purge(pattern_label: str = Query(...), lang: LanguageHeader = "en") -> dict[str, Any]:
    """Delete all keys matching a known pattern. Arbitrary globs are NOT allowed.

    `pattern_label` must be one of the presets in `_ALLOWED_PURGE_PATTERNS`.
    Arbitrary globs are prohibited to prevent an accidental `DEL *`.
    """
    preset = _ALLOWED_PURGE_PATTERNS.get(pattern_label)
    if not preset:
        raise HTTPException(
            status_code=400,
            detail=messages(lang)["pattern_error"].format(options=sorted(_ALLOWED_PURGE_PATTERNS)),
        )
    pat, which = preset
    try:
        r = get_sync_redis(which)
        purged = _purge_keys(r, pat)
        return {"status": "ok", "pattern": pat, "purged": purged}
    except Exception as e:
        raise HTTPException(status_code=503, detail=messages(lang)["purge_error"]) from e


@router.get("/orphan-sessions")
def list_orphan_sessions(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Audit/scan sessions marked `running` that no longer have a live Celery task
    (revoked, worker restarted after a crash, or task expired).

    Uses AsyncResult.state: if it is READY or REVOKED while the database still says
    running, the session is orphaned. The state_poller would eventually detect
    it through the stale timeout, but this endpoint lists it for manual action.
    """
    orphans = {"audits": [], "scans": []}
    try:
        running_audits = (
            db.query(AuditSession)
            .filter(AuditSession.status == "running")
            .filter(AuditSession.celery_task_id.is_not(None))
            .all()
        )
        for s in running_audits:
            ar = celery_app.AsyncResult(s.celery_task_id)
            if ar.state in ("REVOKED", "FAILURE") or (ar.ready() and not ar.successful()):
                age = _age_seconds(s.created_at)
                orphans["audits"].append({
                    "id": s.id, "module_name": s.module_name,
                    "celery_task_id": s.celery_task_id, "celery_state": ar.state,
                    "age_seconds": age,
                })
        running_scans = (
            db.query(Scan)
            .filter(Scan.status == "running")
            .filter(Scan.celery_task_id.is_not(None))
            .all()
        )
        for s in running_scans:
            ar = celery_app.AsyncResult(s.celery_task_id)
            if ar.state in ("REVOKED", "FAILURE") or (ar.ready() and not ar.successful()):
                orphans["scans"].append({
                    "id": s.id, "cidr": s.cidr,
                    "celery_task_id": s.celery_task_id, "celery_state": ar.state,
                    "age_seconds": _age_seconds(s.created_at),
                })
    except Exception as e:
        logger.warning("orphan-sessions check failed: %s", e)
    orphans["count"] = len(orphans["audits"]) + len(orphans["scans"])
    return orphans


@router.post("/orphan-sessions/kill")
def kill_orphan_sessions(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Mark all detected orphaned sessions as `failed` and revoke their Celery tasks
    as a precaution. Returns the number of affected sessions."""
    affected = {"audits": 0, "scans": 0}
    now = datetime.now(timezone.utc)

    running_audits = (
        db.query(AuditSession)
        .filter(AuditSession.status == "running")
        .filter(AuditSession.celery_task_id.is_not(None))
        .all()
    )
    for s in running_audits:
        ar = celery_app.AsyncResult(s.celery_task_id)
        if ar.state in ("REVOKED", "FAILURE") or (ar.ready() and not ar.successful()):
            try: celery_app.control.revoke(s.celery_task_id, terminate=True)
            except Exception as e: logger.debug("Could not revoke audit %s: %s", s.celery_task_id, e)
            s.status = "failed"
            s.completed_at = now
            affected["audits"] += 1
    running_scans = (
        db.query(Scan)
        .filter(Scan.status == "running")
        .filter(Scan.celery_task_id.is_not(None))
        .all()
    )
    for s in running_scans:
        ar = celery_app.AsyncResult(s.celery_task_id)
        if ar.state in ("REVOKED", "FAILURE") or (ar.ready() and not ar.successful()):
            try: celery_app.control.revoke(s.celery_task_id, terminate=True)
            except Exception as e: logger.debug("Could not revoke scan %s: %s", s.celery_task_id, e)
            s.status = "failed"
            s.completed_at = now
            affected["scans"] += 1
    db.commit()
    return {"status": "ok", "affected": affected}


@router.post("/abort-all")
def abort_all(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Kill switch: revoke ALL in-progress Celery tasks (audits/scans, not just
    orphaned ones) and mark every `running` PlaybookRun as `failed`.

    Unlike `/reset`, this does NOT delete data; it only stops in-progress work.
    It is intended to halt an uncontrolled or accidental action against a
    physical target. On real hardware, a running N2/N3 module may move or damage
    the robot. This endpoint provides an operational "stop everything now"
    action without waiting for the stale timeout or identifying a specific session.

    Note: the playbook orchestrator runs in a background thread without a message
    queue, so an in-progress `time.sleep` cannot be interrupted. Marking the
    PlaybookRun as `failed` prevents the NEXT step from launching (`_drive`
    checks status at the start of each iteration). The current step can only be
    stopped if it is a Celery AuditSession, which this endpoint revokes.
    """
    now = datetime.now(timezone.utc)
    affected = {"audits": 0, "scans": 0, "playbook_runs": 0}

    running_audits = db.query(AuditSession).filter(AuditSession.status == "running").all()
    for s in running_audits:
        if s.celery_task_id:
            try:
                celery_app.control.revoke(s.celery_task_id, terminate=True)
            except Exception as e:
                logger.warning("abort-all: revoke audit %s failed: %s", s.celery_task_id, e)
        s.status = "failed"
        s.completed_at = now
        affected["audits"] += 1

    running_scans = db.query(Scan).filter(Scan.status == "running").all()
    for s in running_scans:
        if s.celery_task_id:
            try:
                celery_app.control.revoke(s.celery_task_id, terminate=True)
            except Exception as e:
                logger.warning("abort-all: revoke scan %s failed: %s", s.celery_task_id, e)
        s.status = "failed"
        s.completed_at = now
        affected["scans"] += 1

    from app.models.playbook import PlaybookRun
    running_playbooks = db.query(PlaybookRun).filter(PlaybookRun.status == "running").all()
    for run in running_playbooks:
        run.status = "failed"
        run.completed_at = now
        affected["playbook_runs"] += 1

    db.commit()
    logger.warning("abort-all ejecutado: %s", affected)
    return {"status": "ok", "affected": affected}


@router.get("/errors")
def recent_errors(limit: int = Query(20, ge=1, le=200), lang: LanguageHeader = "en") -> dict[str, Any]:
    """Latest N events with `level in (error, warning)` from Redis activity history.
    A snapshot of recent issues without parsing `docker logs` on the host."""
    import json as _json
    try:
        r = get_sync_redis("logs")
        # Read the full list (cap=200) and filter by level
        raw = r.lrange(ACTIVITY_HISTORY_KEY, 0, ACTIVITY_HISTORY_MAX - 1) or []
        events = []
        for item in raw:
            try:
                txt = item.decode() if isinstance(item, bytes) else item
                e = _json.loads(txt)
                if e.get("level") in ("error", "warning"):
                    events.append(e)
                    if len(events) >= limit:
                        break
            except (ValueError, TypeError, AttributeError):
                continue  # corrupt history event — skip it
        return {"events": events, "count": len(events)}
    except Exception as e:
        raise HTTPException(status_code=503, detail=messages(lang)["redis_unavailable"]) from e


@router.get("/audit-trail")
def audit_trail(limit: int = Query(100, ge=1, le=500), db: Session = Depends(get_db)) -> dict[str, Any]:
    """Latest N recorded mutating actions: what was done, when, and by whom (IP).
    There is no real `user_id`; ROSario is single-operator, so the source IP is
    the available identity."""
    entries = audit_trail_service.list_recent(db, limit=limit)
    return {
        "entries": [
            {
                "id": e.id,
                "timestamp": e.timestamp.isoformat(),
                "action": e.action,
                "resource": e.resource,
                "status_code": e.status_code,
                "ip": e.ip,
            }
            for e in entries
        ],
        "count": len(entries),
    }


@router.get("/audit-trail/verify")
def audit_trail_verify(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Verify the integrity of the audit trail hash chain. Detects rows altered or
    deleted through direct database access. If the chain is intact, `ok=true`;
    otherwise, `broken_entry_id` identifies the first broken entry."""
    ok, broken = audit_trail_service.verify_chain(db)
    return {"ok": ok, "broken_entry_id": broken}


def _age_seconds(ts) -> int:
    """Helper: datetime age in seconds (assumes UTC if naive)."""
    if ts is None:
        return 0
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return int((datetime.now(timezone.utc) - ts).total_seconds())
