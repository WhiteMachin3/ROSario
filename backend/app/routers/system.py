"""System endpoints: host metrics (CPU/RAM/disk), network interfaces, and status
of registered workers."""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from fastapi import APIRouter
from redis.exceptions import RedisError

from app.celery_app import celery_app
from app.redis_client import get_redis

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/system", tags=["system"])


def _inspect_workers() -> dict[str, Any]:
    """Synchronous Celery query, run in a thread pool."""
    inspector = celery_app.control.inspect(timeout=3.0)
    ping = inspector.ping() or {}
    if not ping:
        return {"workers": []}
    queues = inspector.active_queues() or {}

    workers = []
    for worker_name, pong in ping.items():
        online = isinstance(pong, dict) and "ok" in pong
        worker_queues = [q["name"] for q in (queues.get(worker_name) or [])]
        if "ros1" in worker_queues:
            ros = "1"
        elif "ros2" in worker_queues:
            ros = "2"
        else:
            ros = None
        workers.append({
            "name": worker_name,
            "status": "online" if online else "offline",
            "ros_version": ros,
            "queues": worker_queues,
        })

    return {"workers": workers}


def _get_interfaces() -> list[dict]:
    """Launch a task on worker-ros2 (host network) and wait for the result.

    Shares the task used by /api/v1/scans/interfaces so both
    endpoints return exactly the same format {name, ip, prefix,
    network, ipv4, cidr, is_default}, avoiding duplicate contracts.
    """
    try:
        result = celery_app.send_task("tasks.scan.list_interfaces", queue="ros2")
        data = result.get(timeout=6)
        return data or []
    except Exception as e:
        logger.warning("Could not retrieve worker interfaces: %s", e)
        return []


def _get_resources() -> dict:
    """Host CPU/memory/disk metrics. This runs in the worker because it uses
    `network_mode: host` and can read the host’s /proc; the backend runs in a
    bridge network and cannot access it."""
    try:
        result = celery_app.send_task("tasks.scan.system_resources", queue="ros2")
        data = result.get(timeout=6)
        return data or {}
    except Exception as e:
        logger.warning("Could not retrieve host resources: %s", e)
        return {}


async def _collect_system_info():
    loop = asyncio.get_event_loop()
    workers_data = await loop.run_in_executor(None, _inspect_workers)
    # Dashboard polling must not queue jobs when nobody consumes them.
    if not any(w["status"] == "online" and "ros2" in w["queues"]
               for w in workers_data["workers"]):
        return {**workers_data, "interfaces": [], "resources": {}}

    interfaces, resources = await asyncio.gather(
        loop.run_in_executor(None, _get_interfaces),
        loop.run_in_executor(None, _get_resources),
    )
    return {**workers_data, "interfaces": interfaces, "resources": resources}


# Host metrics are shared by all authenticated dashboard sessions.
_INFO_KEY = "rosario:dashboard:metrics:v1"


@router.get("/info")
async def system_info():
    cache = get_redis()
    result = None
    try:
        cached = await cache.get(_INFO_KEY)
        if cached is not None:
            return json.loads(cached)
        # Recheck after acquiring the cross-process lock. Concurrent tabs
        # should share a single collection even on an empty cache.
        async with cache.lock(_INFO_KEY + ":lock", timeout=25, blocking_timeout=15):
            cached = await cache.get(_INFO_KEY)
            if cached is not None:
                return json.loads(cached)
            result = await _collect_system_info()
            await cache.set(_INFO_KEY, json.dumps(result), ex=5)
            return result
    except (RedisError, json.JSONDecodeError) as exc:
        logger.warning("Dashboard cache unavailable: %s", exc)
        if result is not None:
            return result
    return await _collect_system_info()
