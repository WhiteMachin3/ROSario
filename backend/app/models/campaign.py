from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import String, Boolean, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UTCDateTime

if TYPE_CHECKING:
    from .audit import AuditSession
    from .scan import Scan


def _uuid() -> str:
    return str(uuid.uuid4())


class Campaign(Base):
    """Audit session — a logical container for scans, audits, and reports.

    A campaign represents a coherent work session (reconnaissance → enumeration
    → exploitation) within a defined scope. It is analogous to a workspace in
    Burp Suite or a project in Metasploit, not to a customer.

    Exactly one campaign is active at a time (`is_active=True`); new scans and
    audits inherit its `campaign_id`.
    """
    __tablename__ = "campaigns"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String, nullable=False)
    description: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    # Informational metadata; ROSARIO_ALLOWED_NETWORKS enforces the actual
    # restriction when scans/audits are launched.
    scope_cidr: Mapped[Optional[str]] = mapped_column(String, nullable=True)  # optional CIDR list
    status: Mapped[str] = mapped_column(String, default="active", index=True)  # active|closed|archived
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    notes: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), index=True)
    closed_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)

    # Webhook: POST when each campaign audit completes, using the selected format.
    # Empty/None webhook_url means disabled (default).
    webhook_url: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    webhook_format: Mapped[Optional[str]] = mapped_column(String, nullable=True)  # slack|discord|generic

    scans: Mapped[List["Scan"]] = relationship(back_populates="campaign")
    audits: Mapped[List["AuditSession"]] = relationship(back_populates="campaign")
