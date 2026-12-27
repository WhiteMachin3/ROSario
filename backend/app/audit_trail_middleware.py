"""Record successful HTTP writes in the audit trail.

Session middleware handles WebSocket authentication separately.
"""
from __future__ import annotations

import logging

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import Response

from app.database import SessionLocal
from app.services import audit_trail_service

logger = logging.getLogger(__name__)


def _record(method: str, path: str, status: int, ip: str) -> None:
    # Create and close the session in the same thread that waits for SQLite.
    with SessionLocal() as db:
        audit_trail_service.record(db, method=method, path=path, status_code=status, ip=ip)


class AuditTrailMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)
        if audit_trail_service.should_record(request.method, response.status_code):
            ip = request.client.host if request.client else "unknown"
            try:
                await run_in_threadpool(_record, request.method, request.url.path, response.status_code, ip)
            except Exception as exc:
                # A failed log write must not mask a completed request. Avoid logging
                # SQL parameters, which can include addresses and private paths.
                logger.warning("Audit trail write failed for %s (%s)", request.method, type(exc).__name__)
        return response
