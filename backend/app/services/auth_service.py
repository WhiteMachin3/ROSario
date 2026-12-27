"""Single-operator authentication and signed session cookies.

Read the signing secret from the database on each verification so password
changes invalidate existing sessions across all processes. HTTP requests
and WebSocket handshakes share the same verification policy.
"""
from __future__ import annotations

import hashlib
import logging
from datetime import datetime, timezone

import bcrypt
import redis
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.models.auth import AuthConfig
from app.redis_client import get_sync_redis

logger = logging.getLogger(__name__)

SESSION_COOKIE = "rosario_session"
SESSION_MAX_AGE_SECONDS = 7 * 24 * 3600
_SALT = "rosario-session-v1"
_BCRYPT_SHA256_PREFIX = "bcrypt-sha256$"

# All server processes share the Redis counter. It survives a backend
# restart, but restarting a volatile Redis instance clears the counters.
_LOCKOUT_WINDOW_SECONDS = 300
_LOCKOUT_MAX_ATTEMPTS = 8
_LOCKOUT_KEY_PREFIX = "rosario:login_lockout:"


def _get_redis() -> redis.Redis:
    return get_sync_redis("auth")


def _hash_password(plain: str) -> str:
    # Prehash the entire password before bcrypt applies its 72-byte limit.
    # The version prefix distinguishes these hashes from legacy records.
    digest = hashlib.sha256(plain.encode("utf-8")).hexdigest().encode("ascii")
    hashed = bcrypt.hashpw(digest, bcrypt.gensalt(rounds=12)).decode("ascii")
    return _BCRYPT_SHA256_PREFIX + hashed


def _check_password(plain: str, hashed: str) -> bool:
    try:
        if hashed.startswith(_BCRYPT_SHA256_PREFIX):
            password = hashlib.sha256(plain.encode("utf-8")).hexdigest().encode("ascii")
            encoded_hash = hashed[len(_BCRYPT_SHA256_PREFIX):].encode("ascii")
        else:
            # Legacy hashes remain valid until the password is replaced.
            password = plain.encode("utf-8")
            encoded_hash = hashed.encode("ascii")
        return bcrypt.checkpw(password, encoded_hash)
    except ValueError:
        return False


def get_or_init_auth_config(db: Session) -> AuthConfig:
    """Initialize row 1 and refresh environment-managed passwords at startup.

    Concurrent processes may both attempt the first insert. Roll back the
    losing transaction and read the row created by the other process.
    """
    cfg = db.get(AuthConfig, 1)
    created = False
    if cfg is None:
        cfg = AuthConfig(
            id=1,
            password_hash=_hash_password(settings.admin_password),
            password_source="env",
            session_secret=_new_secret(),
        )
        db.add(cfg)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            cfg = db.get(AuthConfig, 1)
        else:
            db.refresh(cfg)
            created = True
    # The initial insert has already computed the password hash.
    if cfg is not None and cfg.password_source == "env" and not created:
        cfg.password_hash = _hash_password(settings.admin_password)
        cfg.updated_at = datetime.now(timezone.utc)
        db.commit()
    return cfg


def get_auth_config(db: Session) -> AuthConfig:
    """Read the startup configuration without rehashing on each login."""
    cfg = db.get(AuthConfig, 1)
    if cfg is None:
        raise RuntimeError("auth config no inicializada")
    return cfg


def _new_secret() -> str:
    import secrets
    return secrets.token_hex(32)


def is_default_password(db: Session) -> bool:
    cfg = db.get(AuthConfig, 1)
    return cfg is not None and cfg.password_source == "env"


def verify_password(db: Session, plain: str) -> bool:
    cfg = db.get(AuthConfig, 1)
    if cfg is None:
        return False
    return _check_password(plain, cfg.password_hash)


def set_custom_password(db: Session, new_password: str) -> None:
    """Rotate the password and session secret. The caller must renew its cookie."""
    cfg = db.get(AuthConfig, 1)
    if cfg is None:
        raise RuntimeError("auth config no inicializada")
    cfg.password_hash = _hash_password(new_password)
    cfg.password_source = "custom"
    cfg.session_secret = _new_secret()
    cfg.updated_at = datetime.now(timezone.utc)
    db.commit()


def _serializer(secret: str) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(secret_key=secret, salt=_SALT)


def create_session_token(secret: str) -> str:
    return _serializer(secret).dumps({"a": True})


def verify_session_token(token: str | None, db: Session) -> bool:
    if not token:
        return False
    cfg = db.get(AuthConfig, 1)
    if cfg is None:
        return False
    try:
        _serializer(cfg.session_secret).loads(token, max_age=SESSION_MAX_AGE_SECONDS)
        return True
    except (BadSignature, SignatureExpired):
        return False


_BEGIN_PASSWORD_ATTEMPT_LUA = """
local count = tonumber(redis.call('GET', KEYS[1]) or '0')
if count >= tonumber(ARGV[2]) then
  return 0
end
count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return 1
"""


def begin_password_attempt(ip: str) -> bool:
    """Atomically reserve one of the allowed password attempts for this IP.

    Counting before bcrypt avoids a check-then-increment race across Uvicorn
    workers. A correct password clears the counter immediately afterwards.
    Redis errors remain fail-open so a cache outage cannot lock out the
    operator; bcrypt still verifies every request.
    """
    try:
        return bool(_get_redis().eval(
            _BEGIN_PASSWORD_ATTEMPT_LUA,
            1,
            _LOCKOUT_KEY_PREFIX + ip,
            _LOCKOUT_WINDOW_SECONDS,
            _LOCKOUT_MAX_ATTEMPTS,
        ))
    except redis.RedisError as e:
        logger.warning("begin_password_attempt: Redis unavailable (%s) — fail-open", type(e).__name__)
        return True


def clear_failed_attempts(ip: str) -> None:
    try:
        _get_redis().delete(_LOCKOUT_KEY_PREFIX + ip)
    except redis.RedisError as e:
        logger.warning("clear_failed_attempts: Redis unavailable (%s)", type(e).__name__)

