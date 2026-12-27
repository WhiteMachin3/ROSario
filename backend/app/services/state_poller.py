"""Background poller that keeps audit/scan states current without blocking HTTP
handlers.

If every `GET /api/v1/audits` or `GET /api/v1/scans` iterated over its N
`running` sessions and pinged Redis for each one inside the request, three
frontend pages polling every 3 seconds with five active sessions would generate
about 10 Redis round trips per second within user requests.

Instead, a background asyncio loop runs `_poll_audit` / `_poll_scan` every 2
seconds for all `running` sessions across all campaigns. List HTTP handlers read
directly from the database. Detail endpoints (`/audits/{id}`, `/scans/{id}`)
keep inline polling because they handle one session the user is actively viewing.

No Celery beat is needed: use `asyncio.create_task` from the FastAPI lifespan.
This adds no compose service, has about 30 lines of code, and keeps API latency
constant."""
from __future__ import annotations

import asyncio
import logging

from app.database import SessionLocal
from app.models import Scan
from app.models.audit import AuditSession

logger = logging.getLogger(__name__)

# 2s interval: the frontend polls every 3s, so the worst case
# perceived staleness is about 2s. Raising it to 5s would cut DB load by two-thirds.
POLL_INTERVAL_SECONDS = 2.0


def _poll_all_running() -> tuple[int, int]:
    """Iterate over running audits and scans and pass them to their pollers.

    Called from a thread executor (asyncio.to_thread) because synchronous
    SQLAlchemy does not mix with the event loop. Returns (audits_polled, scans_polled).
    """
    # Lazy import to avoid schemas → services → schemas cycles at boot.
    from app.services.audit_service import _poll_audit
    from app.services.scan_service import _poll_scan

    audits_n = 0
    scans_n = 0
    try:
        with SessionLocal() as db:
            running_audits = (
                db.query(AuditSession)
                .filter(AuditSession.status == "running")
                .filter(AuditSession.celery_task_id.is_not(None))
                .all()
            )
            for s in running_audits:
                try:
                    _poll_audit(db, s)
                    audits_n += 1
                except Exception as e:
                    logger.warning("state_poller: audit poll %s failed: %s", s.id, e)

            running_scans = (
                db.query(Scan)
                .filter(Scan.status == "running")
                .filter(Scan.celery_task_id.is_not(None))
                .all()
            )
            for sc in running_scans:
                try:
                    _poll_scan(db, sc)
                    scans_n += 1
                except Exception as e:
                    logger.warning("state_poller: scan poll %s failed: %s", sc.id, e)
    except Exception as e:
        logger.warning("state_poller: global tick failed: %s: %s", type(e).__name__, e)
    return audits_n, scans_n


async def run_state_poller(stop: asyncio.Event) -> None:
    """Infinite loop until `stop` is set. Called from lifespan."""
    # warning so it is printed in production (root logger defaults to WARNING).
    logger.warning("state_poller: started (every %.1fs)", POLL_INTERVAL_SECONDS)
    while not stop.is_set():
        try:
            audits_n, scans_n = await asyncio.to_thread(_poll_all_running)
            if audits_n or scans_n:
                logger.debug("state_poller tick: %d audits, %d scans", audits_n, scans_n)
        except Exception as e:
            logger.warning("state_poller: tick error: %s: %s", type(e).__name__, e)
        # asyncio.wait_for with a timeout lets stop.set() speed up shutdown
        try:
            await asyncio.wait_for(stop.wait(), timeout=POLL_INTERVAL_SECONDS)
            break  # stop.set() → terminar inmediatamente
        except asyncio.TimeoutError:
            continue
    logger.info("state_poller: detenido")
