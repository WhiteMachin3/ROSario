from __future__ import annotations

import json
import uuid
from datetime import datetime

from sqlalchemy import Boolean, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base, UTCDateTime


def _uuid() -> str:
    return str(uuid.uuid4())


class PayloadEntry(Base):
    __tablename__ = "payload_library"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    message_type: Mapped[str] = mapped_column(String, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String, nullable=False)
    description: Mapped[str] = mapped_column(String, default="")
    payload_json: Mapped[str] = mapped_column(String, nullable=False)  # JSON object
    is_builtin: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now())

    @property
    def payload(self) -> dict:
        return json.loads(self.payload_json)
