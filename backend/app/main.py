from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import JSONResponse
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware

from app.audit_trail_middleware import AuditTrailMiddleware
from app.auth_middleware import AuthMiddleware
from app.config import settings
from app.database import engine
from app.startup import database_lifetime
from app.services.retention import sweep_old_artifacts
from app.i18n import localize_api_detail
from app.rate_limit import limiter
from app.redis_client import close_redis
from app.routers import scans, targets, audits, reports, ws, admin, topics, system, campaigns, payloads, annotations, findings, playbooks, bags, auth as auth_router

logger = logging.getLogger("rosario.migrations")


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        with database_lifetime():
            async with _background_services():
                yield
    finally:
        engine.dispose()


@asynccontextmanager
async def _background_services():
    # Load the catalog on demand. Database readiness does not depend on it.
    import asyncio as _asyncio

    stop = _asyncio.Event()
    maintenance = _asyncio.create_task(_run_maintenance(stop), name="maintenance")
    try:
        yield
    finally:
        stop.set()
        try:
            await maintenance
        finally:
            await close_redis()


async def _run_maintenance(stop):
    """Run one set of periodic jobs per SQLite volume, with automatic takeover."""
    import asyncio

    database = engine.url.database
    if engine.dialect.name != "sqlite" or not database or database == ":memory:":
        await _periodic_jobs(stop)
        return

    import fcntl

    with open(f"{database}.maintenance.lock", "a") as lock:
        while not stop.is_set():
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                try:
                    await asyncio.wait_for(stop.wait(), timeout=5)
                except asyncio.TimeoutError:
                    continue
                return
            await _periodic_jobs(stop)
            return


async def _run_sweep_loop(stop):
    """Run retention at startup and hourly until shutdown."""
    import asyncio
    from app.services import reset_cleanup, session_cleanup

    while not stop.is_set():
        try:
            await asyncio.to_thread(reset_cleanup.drain)
            await asyncio.to_thread(session_cleanup.drain)
            await asyncio.to_thread(sweep_old_artifacts)
        except Exception:
            logger.exception("Periodic retention failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=3600)
        except asyncio.TimeoutError:
            continue


async def _periodic_jobs(stop):
    import asyncio as _asyncio

    # Background state poller: a single async loop checks Celery task status and
    # updates the database every 2 seconds. The _poll_X functions are idempotent
    # for completed sessions, so multiple instances do not create destructive races.
    from app.services.state_poller import run_state_poller
    poller_stop = _asyncio.Event()
    poller_task = _asyncio.create_task(run_state_poller(poller_stop), name="state_poller")

    sweep_stop = _asyncio.Event()
    sweep_task = _asyncio.create_task(_run_sweep_loop(sweep_stop), name="artifact_sweep")

    # Watch mode: periodically check liveness for targets with watch_enabled=True,
    # every WATCH_INTERVAL_SECONDS. Use the same stop Event + timed wait pattern
    # as the sweep above instead of adding a Celery beat process for a check that
    # already runs synchronously in 1–2 seconds per target.
    from app.services import watch_service
    from app.database import SessionLocal as _SessionLocal
    watch_stop = _asyncio.Event()

    async def _run_watch_loop() -> None:
        loop = _asyncio.get_running_loop()
        next_tick = loop.time() + watch_service.WATCH_INTERVAL_SECONDS
        while not watch_stop.is_set():
            try:
                await _asyncio.wait_for(watch_stop.wait(), timeout=max(0.0, next_tick - loop.time()))
                break  # watch_stop.set() → exit without another check
            except _asyncio.TimeoutError:
                pass
            try:
                def _tick():
                    with _SessionLocal() as _db:
                        watch_service.run_watch_tick(_db)
                await _asyncio.get_event_loop().run_in_executor(None, _tick)
            except Exception as e:
                logger.warning("watch mode: tick failed: %s", e)
            # Keep the interval between start times; do not add tick duration to the
            # interval. The target limit keeps each pass under 5 minutes.
            next_tick += watch_service.WATCH_INTERVAL_SECONDS
            if next_tick <= loop.time():
                next_tick = loop.time() + watch_service.WATCH_INTERVAL_SECONDS

    watch_task = _asyncio.create_task(_run_watch_loop(), name="watch_mode")

    try:
        await stop.wait()
    finally:
        for signal in (poller_stop, sweep_stop, watch_stop):
            signal.set()
        await _stop_background_tasks(poller_task, sweep_task, watch_task)


async def _stop_background_tasks(*tasks):
    import asyncio

    _, pending = await asyncio.wait(tasks, timeout=3.0)
    for task in pending:
        task.cancel()
    results = await asyncio.gather(*tasks, return_exceptions=True)
    for task, result in zip(tasks, results):
        if isinstance(result, Exception):
            logger.error("Background task %s failed", task.get_name(), exc_info=result)


app = FastAPI(
    title="ROSario API",
    description="Offensive security assessment platform for ROS environments",
    version="1.0.0",
    lifespan=lifespan,
)

# SlowAPI uses the limiter and exception handler to return 429 responses
# with a Retry-After header.
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


@app.exception_handler(StarletteHTTPException)
async def localized_http_exception(request, exc: StarletteHTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": localize_api_detail(exc.detail, request.headers.get("accept-language"))},
        headers=exc.headers,
    )


@app.exception_handler(RequestValidationError)
async def localized_validation_exception(request, exc: RequestValidationError):
    lang = request.headers.get("accept-language")
    errors = []
    for error in exc.errors():
        localized = dict(error)
        localized["msg"] = localize_api_detail(error.get("msg"), lang)
        errors.append(localized)
    return JSONResponse(status_code=422, content=jsonable_encoder({"detail": errors}))
app.add_middleware(SlowAPIMiddleware)

app.add_middleware(GZipMiddleware, minimum_size=512)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)
# Authentication runs before CORS and compression.
app.add_middleware(AuthMiddleware)
# The outer audit trail middleware sees the final response status and
# records successful writes.
app.add_middleware(AuditTrailMiddleware)

app.include_router(auth_router.router)
app.include_router(scans.router)
app.include_router(targets.router)
app.include_router(audits.router)
app.include_router(reports.router)
app.include_router(admin.router)
app.include_router(topics.router)
app.include_router(topics.ws_router)
app.include_router(ws.router)
app.include_router(system.router)
app.include_router(campaigns.router)
app.include_router(payloads.router)
app.include_router(annotations.router)
app.include_router(findings.router)
app.include_router(playbooks.router)
app.include_router(bags.router)


@app.get("/health")
def health():
    """Liveness: the process is responding. Useful for detecting backend crashes.
    Does not check dependencies (Redis/DB/workers); use /health/deep for that."""
    return {"status": "ok", "service": "rosario-backend"}


_health_deep_cache: dict = {"ts": 0.0, "payload": None, "status": 200}
_HEALTH_DEEP_TTL = 5.0  # s — refresh at most every 5s to amortize inspect()


@app.get("/health/deep")
async def health_deep(response: Response):
    """Readiness: verifies live connectivity to all dependencies.

    Redis   — asynchronous PING (short timeout). Required for log pub/sub and
              history.
    DB      — SELECT 1 against SQLite. Detects a locked database, read-only
              filesystem, and similar issues.
    Workers — Celery `inspect.ping()`; reports which queues are alive (ros1 and
              ros2 are the project's two worker queues).

    Returns 200 if all dependencies are healthy, 503 if any fail. Components
    are checked in parallel with short timeouts so the total response stays
    under about 2 seconds even when dependencies are down.
    """
    import asyncio as _asyncio
    import time as _time
    from app.redis_client import get_redis
    from app.database import engine
    from app.celery_app import celery_app
    from sqlalchemy import text as _sql_text

    # Cache TTL: /health/deep calls celery inspect(), which blocks for ~1.5s.
    # Dashboards poll this every few seconds; serving cached data avoids amplifying
    # that latency for every client. 5s is fresh enough for readiness.
    now = _time.monotonic()
    if _health_deep_cache["payload"] and (now - _health_deep_cache["ts"]) < _HEALTH_DEEP_TTL:
        response.status_code = _health_deep_cache["status"]
        return _health_deep_cache["payload"]

    async def _check_redis() -> tuple[str, str | None]:
        try:
            r = get_redis()
            pong = await _asyncio.wait_for(r.ping(), timeout=1.5)
            return ("ok", None) if pong else ("down", "PING returned falsy")
        except Exception as e:
            return ("down", f"{type(e).__name__}: {e}")

    def _check_db_sync() -> tuple[str, str | None]:
        try:
            with engine.connect() as conn:
                conn.execute(_sql_text("SELECT 1"))
            return ("ok", None)
        except Exception as e:
            return ("down", f"{type(e).__name__}: {e}")

    def _check_workers_sync() -> dict:
        """Return {ros1: bool, ros2: bool, raw_count: int}."""
        try:
            inspector = celery_app.control.inspect(timeout=1.5)
            queues = inspector.active_queues() or {}
            ros1 = any("ros1" in [q["name"] for q in qs] for qs in queues.values())
            ros2 = any("ros2" in [q["name"] for q in qs] for qs in queues.values())
            return {"ros1": ros1, "ros2": ros2, "count": len(queues)}
        except Exception as e:
            return {"ros1": False, "ros2": False, "count": 0, "error": f"{type(e).__name__}: {e}"}

    loop = _asyncio.get_event_loop()
    redis_res, db_res, workers = await _asyncio.gather(
        _check_redis(),
        loop.run_in_executor(None, _check_db_sync),
        loop.run_in_executor(None, _check_workers_sync),
    )
    redis_status, redis_err = redis_res
    db_status, db_err = db_res

    all_ok = (
        redis_status == "ok"
        and db_status == "ok"
        and workers.get("ros1") is True
        and workers.get("ros2") is True
    )
    status_code = 503 if not all_ok else 200
    response.status_code = status_code

    payload = {
        "status": "ok" if all_ok else "degraded",
        "redis": {"status": redis_status, **({"error": redis_err} if redis_err else {})},
        "db":    {"status": db_status,    **({"error": db_err}    if db_err    else {})},
        "workers": workers,
    }
    _health_deep_cache["payload"] = payload
    _health_deep_cache["status"] = status_code
    _health_deep_cache["ts"] = now
    return payload
