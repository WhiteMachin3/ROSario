"""Append-only audit log of mutating actions, supporting legal and forensic
accountability for a stack exposed to a LAN: who launched a scan, changed the
password, or purged data.

There is no real `user_id` (ROSario remains single-operator, using a cookie
session rather than accounts), so the identity column stores the client IP.
Request bodies are never stored, avoiding logging a password during a password
change; only the method, path, and result are recorded.

Each entry is linked to the previous one by `hash` (`prev_hash` → `entry_hash`).
Changing or deleting a row through direct database access breaks the chain and
can be detected by `audit_trail_service.verify_chain`. This is not external
notarization, but makes the log locally tamper-evident rather than append-only
by convention alone.
"""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base, UTCDateTime


def _uuid() -> str:
    return str(uuid.uuid4())


class AuditTrail(Base):
    __tablename__ = "audit_trail"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    timestamp: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), index=True)
    action: Mapped[str] = mapped_column(String)   # "POST /api/v1/scans"
    resource: Mapped[str] = mapped_column(String)  # path, e.g. "/api/v1/scans"
    status_code: Mapped[int] = mapped_column(Integer)
    ip: Mapped[str] = mapped_column(String)
    # Hash chain fields (nullable for legacy rows without a chain).
    prev_hash: Mapped[str | None] = mapped_column(String, nullable=True)
    entry_hash: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
