"""Emit live logs and progress from modules to Redis.

`LogEmitter` publishes structured events to the session pub/sub channel (which the backend relays over WebSocket) and persists them in a capped, expiring LIST so history can be replayed after reconnecting."""
from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timezone

import redis as redis_lib

from .schemas import LogEntry

ACTIVITY_CHANNEL = "rosario:activity"
HISTORY_KEY = "rosario:activity:history"
HISTORY_MAX = 200

# Per-session LIST cap and TTL. These can be overridden via environment variables for
# adapt to long engagements (increase TTL) or low-memory environments (lower
# MAX). Defaults match the worker values in docker-compose.yml (5000 entries,
# 7 days). Redis has no RDB persistence (--save ""), so this data lives only in RAM.
LOG_HISTORY_MAX = max(1, int(os.environ.get("LOG_HISTORY_MAX", "5000")))
LOG_HISTORY_TTL_SECONDS = int(os.environ.get("LOG_HISTORY_TTL_HOURS", "168")) * 3600


class LogEmitter:
    """
    Publish structured LogEntry items to the session Redis channel
    And to the global rosario:activity channel (for the frontend ActivityDrawer).
    """

    def __init__(self, redis_client: redis_lib.Redis, session_id: str):
        self._redis = redis_client
        self._session_id = session_id
        self._channel = f"rosario:logs:{session_id}"

    def emit(self, message: str, level: str = "info") -> None:
        entry = LogEntry(
            session_id=self._session_id,
            level=level,
            message=message,
        )
        entry_payload = entry.model_dump()
        entry_payload["_event_id"] = uuid.uuid4().hex
        entry_json = json.dumps(entry_payload)
        # Per-session history key: allows replay when the WebSocket connects
        # and download via GET /api/v1/audits/{id}/logs.
        session_history_key = f"rosario:logs:{self._session_id}:history"
        try:
            pipe = self._redis.pipeline()
            # Publish in real time (pub/sub)
            pipe.publish(self._channel, entry_json)
            # Persist in the session list for replay and historical download
            pipe.lpush(session_history_key, entry_json)
            pipe.ltrim(session_history_key, 0, LOG_HISTORY_MAX - 1)
            pipe.expire(session_history_key, LOG_HISTORY_TTL_SECONDS)
            # Global activity channel: notable events ONLY (warning/error/success).
            # Each module's 'info' entries stay in the session channel for
            # avoid saturating the frontend ActivityDrawer (an active DoS or sniffer
            # generates hundreds of logs/s).
            if level != "info":
                activity_event = json.dumps({
                    "_event_id": uuid.uuid4().hex,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "level": level,
                    "source": "worker",
                    "source_id": self._session_id,
                    "message": message,
                })
                pipe.publish(ACTIVITY_CHANNEL, activity_event)
                pipe.lpush(HISTORY_KEY, activity_event)
                pipe.ltrim(HISTORY_KEY, 0, HISTORY_MAX - 1)
            pipe.execute()
        except Exception:
            pass

    def info(self, msg: str) -> None:
        self.emit(msg, "info")

    def warning(self, msg: str) -> None:
        self.emit(msg, "warning")

    def error(self, msg: str) -> None:
        self.emit(msg, "error")

    def success(self, msg: str) -> None:
        self.emit(msg, "success")

    def progress(self, fraction: float, stage: str = "") -> None:
        """Emit a structured progress event for the session.

        Publish to the SAME channel as logs (rosario:logs:{sid}) with the
        envelope `{"_kind":"progress","fraction":0-1,"stage":"..."}`. The
        frontend distinguishes progress from logs by `_kind`. Since it travels over the
        same WS, no new channel is needed: this simplifies the consumer.

        Do not persist this in the LIST history — the latest progress value
        is not useful retroactively, and storing it would hit the cap
        unnecessarily (a loop emits hundreds of progress events).
        """
        # Clamp + truncate stage to avoid oversized payloads
        try:
            f = max(0.0, min(1.0, float(fraction)))
        except (TypeError, ValueError):
            f = 0.0
        payload = json.dumps({
            "_kind": "progress",
            "session_id": self._session_id,
            "fraction": round(f, 3),
            "stage": (stage or "")[:80],
        })
        try:
            # Publish only (ephemeral). NOT added to the LIST history.
            self._redis.publish(self._channel, payload)
        except Exception:
            pass
