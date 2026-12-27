"""Apply per-IP limits to sensitive API requests.

Redis shares counters across server processes. The login attempt limit
uses the same storage service with a separate key namespace.
"""
from __future__ import annotations

from slowapi import Limiter
from slowapi.util import get_remote_address

from app.config import settings

# Include Retry-After and rate limit headers in throttled responses.
limiter = Limiter(key_func=get_remote_address, storage_uri=settings.redis_url, headers_enabled=True)
