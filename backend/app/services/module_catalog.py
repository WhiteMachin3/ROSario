"""Catalog of modules available in the workers.

Each worker exposes its MODULE_REGISTRY through the Celery task
`tasks.ros{1,2}.list_modules`. The backend queries and caches the result so
GET /api/v1/audits/modules and AuditCreate validation remain synchronous.

This prevents dispatching audits to Celery with an unknown module_name or
missing parameters (HTTP 422 before a round trip to the worker).
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Optional

from app.celery_app import celery_app

logger = logging.getLogger(__name__)

# In-memory catalog TTL. Five minutes is enough for a new module to propagate
# after a worker rebuild without restarting the backend. `invalidate()` forces
# an immediate refresh.
_TTL_SECONDS = 300

# Use a short TTL after a partial fetch (a queue did not respond in time), so
# the catalog retries soon instead of serving only one worker's modules for
# five minutes. After a stack restart, `tasks.ros2.list_modules` may time out
# while its worker registers a consumer even if ros1 responds. Without the
# short TTL, the partial catalog could be cached as complete and reject audits
# for modules on the slow worker as unknown.
_TTL_SECONDS_PARTIAL = 15

_lock = threading.Lock()
_cache: dict[str, dict] = {}
_cache_loaded_at: float = 0.0
_cache_complete = False


def _fetch_from_workers() -> tuple[dict[str, dict], bool]:
    """Query `tasks.ros{1,2}.list_modules` and return the merged catalog and
    whether every configured queue responded."""
    catalog: dict[str, dict] = {}
    all_ok = True
    for queue, task_name in (
        ("ros1", "tasks.ros1.list_modules"),
        ("ros2", "tasks.ros2.list_modules"),
    ):
        try:
            result = celery_app.send_task(task_name, queue=queue)
            modules = result.get(timeout=8)
            for m in modules or []:
                catalog[m["name"]] = m
        except Exception as e:
            all_ok = False
            logger.warning("module_catalog: failed to query %s: %s", queue, e)
    return catalog, all_ok


def get_catalog(force_refresh: bool = False) -> dict[str, dict]:
    """Return the cached catalog, reloading it when empty or expired."""
    global _cache, _cache_loaded_at, _cache_complete
    now = time.time()
    with _lock:
        ttl = _TTL_SECONDS if _cache_complete else _TTL_SECONDS_PARTIAL
        if not force_refresh and _cache and (now - _cache_loaded_at) < ttl:
            return _cache
        fresh, all_ok = _fetch_from_workers()
        if fresh:
            # Merge into the previous cache instead of replacing it. If a
            # queue failed on this pass, retain entries it supplied earlier.
            _cache = {**_cache, **fresh} if not all_ok else fresh
            _cache_loaded_at = now
            _cache_complete = all_ok
        elif not _cache:
            # On the first startup, keep the catalog empty until a worker is
            # ready. The validator fails closed (see `validate`) and rejects
            # launches with a clear message instead of accepting them blindly.
            # This window lasts until a worker responds.
            logger.warning("module_catalog: workers did not respond to the first fetch")
        return _cache


def invalidate() -> None:
    """Force a reload on the next call."""
    global _cache, _cache_loaded_at, _cache_complete
    with _lock:
        _cache = {}
        _cache_loaded_at = 0.0
        _cache_complete = False


def get_module(module_name: str) -> Optional[dict]:
    return get_catalog().get(module_name)


def validate(module_name: str, provided_params: set[str]) -> tuple[bool, str]:
    """Return (ok, error_message).

    If the catalog is not loaded yet (neither worker responded to the first
    fetch), reject the launch with a clear message instead of accepting it
    blindly (fail closed). The catalog is populated as soon as a worker
    responds, so this window lasts only a few seconds after startup.
    """
    catalog = get_catalog()
    if not catalog:
        return False, (
            "Module catalog is not available yet: workers are starting or are "
            "unreachable. Try again in a few seconds."
        )
    if module_name not in catalog:
        known = sorted(catalog.keys())
        return False, (
            f"Unknown module: '{module_name}'. "
            f"Available modules: {known[:5]}{'...' if len(known) > 5 else ''}"
        )
    required = set(catalog[module_name].get("required_params", []))
    missing = required - provided_params
    if missing:
        return False, (
            f"Missing required parameters for '{module_name}': {sorted(missing)}"
        )
    return True, ""
