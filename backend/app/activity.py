"""Global activity channel — rosario:activity.

Publishes scan, audit, and system lifecycle events to a shared Redis channel.
The /ws/activity WebSocket relays them to the frontend in real time. The most
recent 200 events are kept in rosario:activity:history for replay on connection.

Usage from synchronous code (scan_service, audit_service):
    from app.activity import publish_activity
    publish_activity("scan", "Starting nmap on 192.168.1.0/24", source_id=scan.id)
"""
from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timezone

from app.redis_client import (
    ACTIVITY_HISTORY_KEY as HISTORY_KEY,
    ACTIVITY_HISTORY_MAX as HISTORY_MAX,
    get_sync_redis,
)

logger = logging.getLogger(__name__)

ACTIVITY_CHANNEL = "rosario:activity"


def publish_activity(
    source: str,
    message: str,
    level: str = "info",
    source_id: str = "",
    severity: str | None = None,
) -> None:
    """Publish an event to the global activity channel. Never raises exceptions.

    `level` describes the operation result (did the tool run successfully?), not
    the severity of what it found. Confusing the two made critical findings—the
    intended outcome of an offensive audit—appear as tool errors in both the
    Activity feed and Admin panel (`/admin/errors` filters by `level`). The
    optional `severity` carries finding severity for frontend coloring only; it
    never determines whether the tool itself failed."""
    try:
        event = json.dumps({
            "_event_id": uuid.uuid4().hex,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": level,
            "source": source,
            "source_id": source_id,
            "message": message,
            "severity": severity,
        })
        with get_sync_redis("logs").pipeline() as pipe:
            pipe.publish(ACTIVITY_CHANNEL, event)
            pipe.lpush(HISTORY_KEY, event)
            pipe.ltrim(HISTORY_KEY, 0, HISTORY_MAX - 1)
            pipe.execute()
    except Exception as exc:
        logger.warning("publish_activity failed (%s)", type(exc).__name__)
