"""Manage the operator session.

Login and status are public. Logout and password changes require a session.
"""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.i18n import messages
from app.database import get_db
from app.schemas.auth import AuthStatus, ChangePasswordRequest, LoginRequest
from app.services import auth_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _set_session_cookie(response: Response, secret: str, request: Request) -> None:
    # Use the request scheme supplied by the trusted proxy. Secure cookies
    # are not sent over HTTP by clients that access a loopback test server.
    token = auth_service.create_session_token(secret)
    response.set_cookie(
        key=auth_service.SESSION_COOKIE,
        value=token,
        max_age=auth_service.SESSION_MAX_AGE_SECONDS,
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="strict",
        path="/",
    )


@router.post("/login", response_model=AuthStatus)
def login(body: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = _client_ip(request)
    if not auth_service.begin_password_attempt(ip):
        raise HTTPException(status_code=429, detail=messages(request.headers.get("accept-language"))["attempts"])
    cfg = auth_service.get_auth_config(db)
    if not auth_service.verify_password(db, body.password):
        raise HTTPException(status_code=401, detail=messages(request.headers.get("accept-language"))["invalid_password"])
    auth_service.clear_failed_attempts(ip)
    _set_session_cookie(response, cfg.session_secret, request)
    return AuthStatus(authenticated=True, using_default_password=cfg.password_source == "env")


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(auth_service.SESSION_COOKIE, path="/")
    return {"ok": True}


@router.get("/status", response_model=AuthStatus)
def status(request: Request, db: Session = Depends(get_db)):
    token = request.cookies.get(auth_service.SESSION_COOKIE)
    authenticated = auth_service.verify_session_token(token, db)
    using_default = auth_service.is_default_password(db) if authenticated else False
    return AuthStatus(authenticated=authenticated, using_default_password=using_default)


@router.post("/change-password", response_model=AuthStatus)
def change_password(body: ChangePasswordRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    # Login and password changes share the per-IP limit. An existing
    # session must not grant unlimited attempts at the current password.
    ip = _client_ip(request)
    if not auth_service.begin_password_attempt(ip):
        raise HTTPException(status_code=429, detail=messages(request.headers.get("accept-language"))["attempts"])
    if not auth_service.verify_password(db, body.current_password):
        raise HTTPException(status_code=401, detail=messages(request.headers.get("accept-language"))["invalid_current"])
    auth_service.clear_failed_attempts(ip)
    auth_service.set_custom_password(db, body.new_password)
    cfg = auth_service.get_auth_config(db)
    # Rotation also invalidates the caller's cookie. Issue its replacement
    # in the same response.
    _set_session_cookie(response, cfg.session_secret, request)
    return AuthStatus(authenticated=True, using_default_password=False)
