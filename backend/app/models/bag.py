from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Any, Optional

from sqlalchemy import String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base, UTCDateTime


def _uuid() -> str:
    return str(uuid.uuid4())


class BagJob(Base):
    """Job for a user-uploaded rosbag (analysis or playback).

    The file lives in the shared `bags_data` volume (`input/` subdirectory), which
    is accessible to workers. The worker runs the corresponding Celery task and
    stores the result in `result_json`, which the backend reads while polling.
    """
    __tablename__ = "bag_jobs"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    filename: Mapped[str] = mapped_column(String, nullable=False)   # name in the volume
    original_name: Mapped[str] = mapped_column(String, default="")
    kind: Mapped[str] = mapped_column(String, nullable=False)       # "bag" (ROS1) | "db3" (ROS2)
    ros_version: Mapped[str] = mapped_column(String, nullable=False)  # "1" | "2"
    mode: Mapped[str] = mapped_column(String, nullable=False)       # "analyze" | "playback"
    status: Mapped[str] = mapped_column(String, default="pending", index=True)  # pending|running|done|failed
    celery_task_id: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    params_json: Mapped[str] = mapped_column(String, default="{}")
    result_json: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    error_message: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), index=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)

    @property
    def result(self) -> Optional[Any]:
        return json.loads(self.result_json) if self.result_json else None

    @property
    def params(self) -> dict:
        return json.loads(self.params_json or "{}")
