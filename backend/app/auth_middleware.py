"""Check signed session cookies for HTTP and WebSocket connections.

ASGI middleware covers both protocols, including the WebSocket handshake.
"""
from __future__ import annotations

import asyncio
import json
from http.cookies import SimpleCookie

from starlette.datastructures import Headers

from app.i18n import messages
from app.database import SessionLocal
from app.services import auth_service

# Login and status must work before authentication. Health checks and
# API documentation also have explicit exemptions.
_PUBLIC_PATHS = {
    "/api/v1/auth/login",
    "/api/v1/auth/status",
    "/health",
    "/health/deep",
    "/docs",
    "/openapi.json",
    "/redoc",
}


def _cookie_from_scope(scope, name: str) -> str | None:
    headers = dict(scope.get("headers") or [])
    raw = headers.get(b"cookie")
    if not raw:
        return None
    jar = SimpleCookie()
    jar.load(raw.decode("latin-1"))
    morsel = jar.get(name)
    return morsel.value if morsel else None


class AuthMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        if scope["type"] == "http" and scope.get("method") == "OPTIONS":
            await self.app(scope, receive, send)
            return

        if scope["path"] in _PUBLIC_PATHS:
            await self.app(scope, receive, send)
            return

        token = _cookie_from_scope(scope, auth_service.SESSION_COOKIE)

        def _check() -> bool:
            with SessionLocal() as db:
                return auth_service.verify_session_token(token, db)

        authenticated = await asyncio.get_event_loop().run_in_executor(None, _check)
        if authenticated:
            await self.app(scope, receive, send)
            return

        if scope["type"] == "websocket":
            # Reject the handshake before accepting any application data.
            await send({"type": "websocket.close", "code": 4401})
            return

        labels = messages(Headers(scope=scope).get("accept-language"))
        await send({
            "type": "http.response.start",
            "status": 401,
            "headers": [(b"content-type", b"application/json")],
        })
        await send({
            "type": "http.response.body",
            "body": json.dumps({"detail": labels["signed_out"]}).encode(),
        })
