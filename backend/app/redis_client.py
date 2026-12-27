"""Shared Redis pools, separated by database, decoding mode and API."""
from __future__ import annotations

import logging
from threading import Lock
from typing import Literal

import redis
import redis.asyncio as aioredis

from app.config import settings

logger = logging.getLogger(__name__)
ACTIVITY_HISTORY_KEY = "rosario:activity:history"
ACTIVITY_HISTORY_MAX = 200

RedisRole = Literal["broker", "logs", "auth"]
_lock = Lock()
_clients: dict[RedisRole, redis.Redis] = {}
_client: aioredis.Redis | None = None


def get_sync_redis(role: RedisRole) -> redis.Redis:
    """Share thread-safe clients only. Pipelines belong to individual callers."""
    with _lock:
        if role not in _clients:
            if role == "logs":
                url = settings.redis_logs_url
            elif role in ("broker", "auth"):
                url = settings.redis_url
            else:
                raise ValueError("Unknown Redis role")
            _clients[role] = redis.Redis.from_url(
                url, decode_responses=role == "auth",
                socket_connect_timeout=2, socket_timeout=5,
            )
        return _clients[role]


def get_redis() -> aioredis.Redis:
    global _client
    if _client is None:
        _client = aioredis.from_url(
            settings.redis_logs_url,
            max_connections=32,
            decode_responses=False,
            # Resilience to Redis restarts and network blips: periodic pings detect dead
            # connections, and retries handle timeouts instead of propagating an
            # error that would terminate the WebSocket stream.
            health_check_interval=30,
            socket_keepalive=True,
            retry_on_timeout=True,
        )
    return _client


async def close_redis() -> None:
    global _client
    client, _client = _client, None
    with _lock:
        clients = list(_clients.values())
        _clients.clear()
    for sync_client in clients:
        try:
            sync_client.close()
        except Exception as exc:
            logger.warning("Redis close failed (%s)", type(exc).__name__)
    if client is not None:
        await client.aclose()
