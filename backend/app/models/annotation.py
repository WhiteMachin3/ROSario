"""Human annotation for a finding: triage status and free-form note.

Separates automatic detection (a module produces the finding) from manual
review (an auditor marks it verified, a false positive, etc.). The unique
`finding_hash = sha256(title + session_id + evidence)` (`routers/reports.py`)
stably identifies a finding within a session without normalizing its schema.
Including `evidence` distinguishes occurrences with the same title in one
session (e.g. a module that reports one finding per discovered secret, with the
same title but a different snippet). Without it, annotating one occurrence
would collapse the others.
"""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base, UTCDateTime

# Valid triage states (machine → human).
ANNOTATION_STATUSES = (
    "new", "verified", "false_positive", "accepted_risk", "in_remediation", "fixed",
)


def _uuid() -> str:
    return str(uuid.uuid4())


class Annotation(Base):
    __tablename__ = "annotations"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    finding_hash: Mapped[str] = mapped_column(String, nullable=False, unique=True, index=True)
    status: Mapped[str] = mapped_column(String, nullable=False, default="new")
    note: Mapped[str] = mapped_column(String, default="")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now())
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), onupdate=func.now())
