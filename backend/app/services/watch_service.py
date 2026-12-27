"""Watch mode: extends on-demand liveness checks with an optional periodic
check per target.

Reuses `tasks.scan.check_liveness` as-is (no new Celery task) and the existing
`last_seen_at`/`last_reachable` columns. Check-and-persist logic lives here so
the on-demand endpoint (`routers/targets.py`) and periodic background loop
(`main.py`) do not duplicate it.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.activity import publish_activity
from app.celery_app import celery_app
from app.models.scan import Target

logger = logging.getLogger(__name__)

# Interval between watch-loop passes. Each pass checks the targets
# watched sequentially (8s timeout each via `tasks.scan.check_liveness`).
WATCH_INTERVAL_SECONDS = 300
WATCH_MAX_TARGETS = 30  # worst-case check budget (30 × 8s) stays below the interval


def check_and_persist_liveness(db: Session, target: Target) -> dict:
    """Check target liveness through the worker and persist the result.

    Shared by the on-demand endpoint and `run_watch_tick`. Propagates any
    `send_task`/`get` exception (timeout, worker down); the caller decides
    whether to return 502 (endpoint) or ignore a failed tick (watch loop).
    """
    try:
        ports = json.loads(target.open_ports) if target.open_ports else []
    except (TypeError, ValueError):
        ports = []

    task = celery_app.send_task(
        "tasks.scan.check_liveness", args=[target.ip, ports], queue="ros2"
    )
    try:
        result = task.get(timeout=8)
    except Exception:
        # If the timeout occurred before the worker received the task, do not
        # leave a stale check queued to run later.
        try:
            celery_app.control.revoke(task.id, terminate=True)
        except Exception as e:
            logger.debug("Could not revoke liveness task %s: %s", task.id, e)
        raise

    now = datetime.now(timezone.utc)
    target.last_reachable = bool(result.get("reachable"))
    if target.last_reachable:
        target.last_seen_at = now
    db.commit()
    result["checked_at"] = now.isoformat()
    return result


def run_watch_tick(db: Session) -> None:
    """One pass of the watch loop: check all targets with `watch_enabled=True`.
    Publish to `/ws/activity` only when `last_reachable` changes; a quiet tick
    every N minutes should not fill the activity feed with noise.
    """
    watched_query = (
        db.query(Target)
        .filter(Target.watch_enabled.is_(True))
        .order_by(Target.created_at.asc())
    )
    targets = watched_query.limit(WATCH_MAX_TARGETS + 1).all()
    if len(targets) > WATCH_MAX_TARGETS:
        keep_ids = (
            select(Target.id)
            .filter(Target.watch_enabled.is_(True))
            .order_by(Target.created_at.asc())
            .limit(WATCH_MAX_TARGETS)
        )
        disabled = (
            db.query(Target)
            .filter(Target.watch_enabled.is_(True), ~Target.id.in_(keep_ids))
            .update({Target.watch_enabled: False}, synchronize_session=False)
        )
        db.commit()
        logger.warning(
            "watch: disabled %d targets for exceeding the maximum of %d",
            disabled, WATCH_MAX_TARGETS,
        )
        targets = targets[:WATCH_MAX_TARGETS]
    if not targets:
        return
    if not _ros2_worker_available():
        logger.warning("watch: no ROS 2 worker is available; skip this tick to avoid queuing checks")
        return
    for target in targets:
        prev_reachable = target.last_reachable
        try:
            check_and_persist_liveness(db, target)
        except Exception as e:
            logger.warning(
                "watch: check failed for target %s (%s): %s", target.id, target.ip, e
            )
            continue
        if target.last_reachable == prev_reachable:
            continue
        if target.last_reachable:
            publish_activity(
                "watch", f"{target.ip} started responding again", level="success", source_id=target.id,
            )
        else:
            publish_activity(
                "watch", f"{target.ip} stopped responding", level="warning", source_id=target.id,
            )


def _ros2_worker_available() -> bool:
    """Do not accumulate liveness tasks in Redis when the ROS 2 queue has no worker."""
    try:
        queues = celery_app.control.inspect(timeout=1.0).active_queues() or {}
        return any(
            queue.get("name") == "ros2"
            for worker_queues in queues.values()
            for queue in (worker_queues or [])
        )
    except Exception as e:
        logger.debug("watch: could not check ROS 2 worker availability: %s", e)
        return False
