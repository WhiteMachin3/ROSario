"""WebSocket endpoint: real-time stream of logs, session progress, and messages
from subscribed topics."""
from __future__ import annotations

import logging
import re
import asyncio
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.activity import ACTIVITY_CHANNEL, HISTORY_KEY
from app.redis_client import get_redis
from app.services.stream_cleanup import close_subscription, stop_receiver

router = APIRouter(tags=["websocket"])
logger = logging.getLogger("rosario.ws")

_UUID_RE = re.compile(r"[0-9a-fA-F-]{1,64}")


def _event_id(value: str) -> str | None:
    """Return a publisher-assigned identity, or None for legacy events."""
    try:
        parsed = json.loads(value)
    except (ValueError, TypeError):
        return None
    identity = parsed.get("_event_id") if isinstance(parsed, dict) else None
    return identity if isinstance(identity, str) else None


async def _replay_history(websocket, redis, history_key, history_limit) -> set[str]:
    history = await redis.lrange(history_key, 0, history_limit - 1)
    replayed = set()
    for item in reversed(history):
        text = item.decode() if isinstance(item, bytes) else item
        await websocket.send_text(text)
        identity = _event_id(text)
        if identity is not None:
            replayed.add(identity)
    return replayed


async def _stream_pubsub(
    websocket: WebSocket,
    redis,
    pubsub,
    channel: str,
    history_key: str,
    history_limit: int,
) -> None:
    """Replay a history snapshot without a subscribe gap, then forward live events."""
    receive_task = asyncio.create_task(websocket.receive())
    replayed_ids: set[str] = set()

    try:
        # Subscribe before taking the history snapshot. Otherwise an event
        # published after LRANGE but before SUBSCRIBE is absent from both paths.
        await pubsub.subscribe(channel)
        try:
            replayed_ids = await _replay_history(websocket, redis, history_key, history_limit)
        except WebSocketDisconnect:
            raise
        except Exception as e:
            logger.warning("Replay failed for %s: %s", channel, e)

        while True:
            message = await pubsub.get_message(
                ignore_subscribe_messages=True,
                timeout=1.0,
            )

            if receive_task.done():
                event = receive_task.result()
                if event.get("type") == "websocket.disconnect":
                    break
                receive_task = asyncio.create_task(websocket.receive())

            if message and message.get("type") == "message":
                data = message["data"]
                text = data.decode() if isinstance(data, bytes) else data
                # Messages published after SUBSCRIBE but before/during LRANGE
                # are present in both replay and Pub/Sub. Use publisher IDs:
                # comparing payload text can discard a later identical event.
                identity = _event_id(text)
                if identity is not None and identity in replayed_ids:
                    replayed_ids.remove(identity)
                    continue
                await websocket.send_text(text)
    except WebSocketDisconnect:
        pass
    finally:
        await stop_receiver(receive_task)
        await close_subscription(pubsub, channel)


async def _session_exists(session_id: str) -> bool:
    """Verify that `session_id` exists in the DB before subscribing the WebSocket to its channel
    Redis — without this, anyone could probe/read other sessions' logs
    by guessing or enumerating IDs alone."""
    if not _UUID_RE.fullmatch(session_id):
        return False
    from app.database import SessionLocal
    from app.models.audit import AuditSession
    with SessionLocal() as db:
        return db.get(AuditSession, session_id) is not None


@router.websocket("/ws/logs/{session_id}")
async def log_stream(websocket: WebSocket, session_id: str):
    if not await _session_exists(session_id):
        await websocket.close(code=4404)
        return
    await websocket.accept()
    redis = get_redis()
    channel = f"rosario:logs:{session_id}"
    history_key = f"rosario:logs:{session_id}:history"
    # Replay the latest 500 logs chronologically without losing events
    # published while the connection is opening.
    await _stream_pubsub(websocket, redis, redis.pubsub(), channel, history_key, 500)


@router.websocket("/ws/activity")
async def activity_stream(websocket: WebSocket):
    """
    Global activity stream: scan progress, audit lifecycle, and worker logs. On
    connection, replay the latest 100 history events (oldest first), then
    subscribe to the live channel.
    """
    await websocket.accept()
    redis = get_redis()
    await _stream_pubsub(websocket, redis, redis.pubsub(), ACTIVITY_CHANNEL, HISTORY_KEY, 100)
