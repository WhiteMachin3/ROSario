"""Topic endpoints: subscribe and unsubscribe to the Inspector live stream
(messages arrive over WebSocket)."""
import asyncio
import json
import logging
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

_TOPIC_RE = re.compile(r"^[A-Za-z0-9_/~-]+$")
_TYPE_RE = re.compile(r"^[A-Za-z0-9_]+/(msg/)?[A-Za-z0-9_]+$")

from app.celery_app import celery_app
from app.database import get_db
from app.models import Target
from app.rate_limit import limiter
from app.redis_client import get_redis
from app.services.stream_cleanup import close_subscription, stop_receiver

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/topics", tags=["topics"])
ws_router = APIRouter(tags=["topics-ws"])


class TopicSubscribeRequest(BaseModel):
    target_id: str
    topic: str
    message_type: str
    duration_seconds: int = 30
    rate_hz: float = Field(default=0.0, ge=0.0, allow_inf_nan=False)  # 0 = no throttling

    @field_validator("topic")
    @classmethod
    def _val_topic(cls, v: str) -> str:
        if not _TOPIC_RE.match(v):
            raise ValueError(f"topic inválido: {v!r}")
        return v

    @field_validator("message_type")
    @classmethod
    def _val_type(cls, v: str) -> str:
        if not _TYPE_RE.match(v):
            raise ValueError(f"message_type inválido (pkg/Type o pkg/msg/Type): {v!r}")
        return v

    @field_validator("duration_seconds")
    @classmethod
    def _val_duration(cls, v: int) -> int:
        if v < 1 or v > 600:
            raise ValueError("duration_seconds debe estar entre 1 y 600")
        return v


class TopicSubscribeResponse(BaseModel):
    subscription_id: str
    ros_version: str
    channel: str


async def _cancel_topic_subscription(redis, subscription_id: str) -> None:
    """Revoke the worker and clear its transient Redis coordination keys."""
    task_key = f"rosario:taskid:{subscription_id}"
    ready_key = f"rosario:topic:ready:{subscription_id}"
    task_id = await redis.get(task_key)
    if task_id:
        task_id = task_id.decode() if isinstance(task_id, bytes) else task_id
        # Celery control uses synchronous broker I/O; do not block the API loop.
        await run_in_threadpool(
            celery_app.control.revoke,
            task_id,
            terminate=True,
            signal="SIGTERM",
        )
    await redis.delete(task_key, ready_key)


@router.post("/subscribe", response_model=TopicSubscribeResponse, status_code=202)
@limiter.limit("30/minute")
async def subscribe(request: Request, response: Response, body: TopicSubscribeRequest, db: Session = Depends(get_db)):
    target = db.get(Target, body.target_id)
    if not target:
        raise HTTPException(status_code=404, detail="Target no encontrado")

    subscription_id = str(uuid.uuid4())
    channel = f"rosario:topic:{subscription_id}"

    # Routing: the type format is the best indicator.
    # pkg/msg/Type → always ROS 2 (rosidl convention)
    # pkg/Type → use the target version if known; otherwise use master_uri
    #                 indicates ROS 1; fall back to ROS 1 (pkg/Type is ROS 1 style).
    # Treat "unknown" as None.
    if "/msg/" in body.message_type or "/srv/" in body.message_type:
        ros_version = "2"
    else:
        known_version = target.ros_version if target.ros_version in ("1", "2") else None
        if known_version:
            ros_version = known_version
        elif target.master_uri:
            ros_version = "1"
        else:
            ros_version = "1"

    if ros_version == "2":
        result = celery_app.send_task(
            "tasks.ros2.subscribe_topic",
            args=[
                subscription_id,
                body.topic,
                body.message_type,
                target.ros_domain_id or 0,
                body.duration_seconds,
                body.rate_hz,
            ],
            queue="ros2",
        )
    else:
        master_uri = target.master_uri or f"http://{target.ip}:11311"
        result = celery_app.send_task(
            "tasks.ros1.subscribe_topic",
            args=[
                subscription_id,
                body.topic,
                body.message_type,
                master_uri,
                body.duration_seconds,
                body.rate_hz,
                None,  # force_host_mapping
            ],
            queue="ros1",
        )

    redis = get_redis()
    await redis.setex(
        f"rosario:taskid:{subscription_id}",
        body.duration_seconds + 120,
        result.id,
    )

    return TopicSubscribeResponse(
        subscription_id=subscription_id,
        ros_version=ros_version,
        channel=channel,
    )


@router.delete("/subscribe/{subscription_id}", status_code=204)
async def cancel_subscribe(subscription_id: str):
    redis = get_redis()
    await _cancel_topic_subscription(redis, subscription_id)
    # Publish end signal so WebSocket consumers close cleanly
    await redis.publish(
        f"rosario:topic:{subscription_id}",
        '{"_kind": "end", "received": 0}',
    )


def _is_end_event(text: str) -> bool:
    try:
        event = json.loads(text)
    except ValueError:
        return False
    return isinstance(event, dict) and event.get("_kind") == "end"


@ws_router.websocket("/ws/topics/{subscription_id}")
async def topic_stream(websocket: WebSocket, subscription_id: str):
    """Relay the Redis channel `rosario:topic:{subscription_id}` over WebSocket.

    The stream ends when a `{"_kind": "end"}` message arrives (published by the
    worker after `duration_seconds`) or when the client disconnects.
    """
    await websocket.accept()
    redis = get_redis()
    pubsub = redis.pubsub()
    channel = f"rosario:topic:{subscription_id}"
    receive_task = asyncio.create_task(websocket.receive())

    completed = False
    try:
        await pubsub.subscribe(channel)
        # The worker waits for this signal before creating the ROS subscriber. This
        # registered the Pub/Sub before the worker’s first message/sentinel.
        await redis.setex(f"rosario:topic:ready:{subscription_id}", 45, "1")
        while True:
            message = await pubsub.get_message(
                ignore_subscribe_messages=True,
                timeout=1.0,
            )
            # Pub/Sub can be idle for long periods when the selected topic has
            # no publisher. Monitor the client socket too, or a closed browser
            # would leave the worker subscribed until duration_seconds expires.
            if receive_task.done():
                event = receive_task.result()
                if event.get("type") == "websocket.disconnect":
                    break
                receive_task = asyncio.create_task(websocket.receive())

            if not message or message["type"] != "message":
                continue
            data = message["data"]
            text = data.decode() if isinstance(data, bytes) else data
            await websocket.send_text(text)
            if _is_end_event(text):
                completed = True
                break
    except WebSocketDisconnect:
        pass
    except Exception as e:
        logger.warning("Topic WebSocket stream error: %s", e)
    finally:
        await stop_receiver(receive_task)
        try:
            if completed:
                await redis.delete(
                    f"rosario:taskid:{subscription_id}",
                    f"rosario:topic:ready:{subscription_id}",
                )
            else:
                # A transport failure must not leave a worker streaming into
                # an abandoned Pub/Sub channel for the rest of its duration.
                await _cancel_topic_subscription(redis, subscription_id)
        except Exception as e:
            logger.warning("Topic cleanup failed for %s: %s", subscription_id, e)
        finally:
            await close_subscription(pubsub, channel)
