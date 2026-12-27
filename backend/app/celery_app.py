from celery import Celery

from app.config import settings

celery_app = Celery(
    "rosario_backend",
    broker=settings.redis_url,
    backend=settings.redis_url,
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    task_track_started=True,
    task_routes={
        "tasks.ros1.*": {"queue": "ros1"},
        "tasks.ros2.*": {"queue": "ros2"},
        "tasks.scan.*": {"queue": "ros2"},
    },
)
