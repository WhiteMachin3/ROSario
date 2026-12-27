from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any, List, Optional

from sqlalchemy import ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UTCDateTime

if TYPE_CHECKING:
    from .scan import Target


def _uuid() -> str:
    return str(uuid.uuid4())


class Playbook(Base):
    """User-defined playbook. Built-in playbooks live as JSON in `app/playbooks/` and are read-only; user-
    defined playbooks can be edited in the UI."""
    __tablename__ = "playbooks"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String, nullable=False)
    ros_version: Mapped[str] = mapped_column(String, default="any")  # "1"|"2"|"any"
    description: Mapped[str] = mapped_column(String, default="")
    steps_json: Mapped[str] = mapped_column(String, default="[]")  # [{module,params,condition}]
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now())

    @property
    def steps_list(self) -> List[Any]:
        return json.loads(self.steps_json or "[]")

    def as_dict(self) -> dict:
        return {
            "id": self.id, "name": self.name, "ros_version": self.ros_version,
            "description": self.description, "steps": self.steps_list,
        }


class PlaybookRun(Base):
    """Playbook run: a sequence of modules executed against a target.

    The orchestrator (`services/playbook_service`) launches each step as a regular
    AuditSession and updates `steps_json` with its status and result. The frontend
    polls this field to render step-by-step progress.
    """
    __tablename__ = "playbook_runs"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    campaign_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("campaigns.id"), nullable=True, index=True
    )
    target_id: Mapped[str] = mapped_column(ForeignKey("targets.id"), nullable=False)
    playbook_id: Mapped[str] = mapped_column(String, nullable=False)   # file slug
    name: Mapped[str] = mapped_column(String, nullable=False)
    status: Mapped[str] = mapped_column(String, default="running", index=True)  # running|done|failed
    steps_json: Mapped[str] = mapped_column(String, default="[]")  # [{module,status,session_id,severity,summary}]
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), index=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)

    target: Mapped["Target"] = relationship()

    @property
    def steps(self) -> List[Any]:
        return json.loads(self.steps_json or "[]")
