from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any, List, Optional

from sqlalchemy import ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UTCDateTime

if TYPE_CHECKING:
    from .campaign import Campaign
    from .scan import Target


def _uuid() -> str:
    return str(uuid.uuid4())


class AuditSession(Base):
    __tablename__ = "audit_sessions"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    campaign_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("campaigns.id"), nullable=True, index=True
    )
    target_id: Mapped[str] = mapped_column(ForeignKey("targets.id"), nullable=False)
    module_name: Mapped[str] = mapped_column(String, nullable=False)
    status: Mapped[str] = mapped_column(String, default="pending", index=True)  # pending|running|done|failed
    celery_task_id: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    params_json: Mapped[str] = mapped_column(String, nullable=False)  # TargetParams JSON
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), index=True)
    # Actual execution start time (when the Celery task enters STARTED). Used
    # for stale-timeout calculations instead of created_at: a task waiting in
    # the queue should not count as running.
    started_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)

    target: Mapped["Target"] = relationship(back_populates="audits")
    campaign: Mapped[Optional["Campaign"]] = relationship(back_populates="audits")
    report: Mapped[Optional["AuditReport"]] = relationship(
        back_populates="session", uselist=False, cascade="all, delete-orphan"
    )


class AuditReport(Base):
    __tablename__ = "audit_reports"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("audit_sessions.id"), nullable=False, unique=True
    )
    severity: Mapped[str] = mapped_column(String, nullable=False)
    summary: Mapped[str] = mapped_column(String, nullable=False)
    findings_json: Mapped[str] = mapped_column(String, default="[]")  # JSON
    raw_output: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    success: Mapped[bool] = mapped_column(default=True)
    error_message: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    # Before/after graph snapshots (diff) and state required for reverting.
    pre_snapshot_json: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    post_snapshot_json: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    revert_snapshot_json: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    reverted_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    # Suggested next steps based on discoveries (kill chain).
    suggested_attacks_json: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), index=True)

    session: Mapped["AuditSession"] = relationship(back_populates="report")

    @property
    def findings(self) -> List[Any]:
        return json.loads(self.findings_json or "[]")

    @property
    def module_name(self) -> str:
        return self.session.module_name if self.session else ""

    @property
    def target_id(self) -> str:
        return self.session.target_id if self.session else ""

    @property
    def target_ip(self) -> str:
        """IP address of the audited target. Lets the frontend filter reports by host
        without issuing N+1 queries to /targets."""
        if self.session and self.session.target:
            return self.session.target.ip or ""
        return ""

    @property
    def suggested_attacks(self) -> List[Any]:
        """Suggested next steps in the kill chain."""
        return json.loads(self.suggested_attacks_json or "[]")

    @property
    def has_graph_diff(self) -> bool:
        """Whether before and after snapshots are available for a graph diff."""
        return bool(self.pre_snapshot_json and self.post_snapshot_json)

    @property
    def reverted(self) -> bool:
        return self.reverted_at is not None

    @property
    def revertable(self) -> bool:
        """Whether the module captured revert state and has not yet been reverted."""
        return self.revert_snapshot_json is not None and self.reverted_at is None

    @property
    def pcap_available(self) -> bool:
        """Whether this session has a PCAP containing captured packets.

        The worker writes it to {PCAPS_DIR}/{session_id}.pcap during execute().
        Ignore PCAPs containing only the 24-byte libpcap header and no packets;
        they are not useful, so the frontend should not show a download button.
        The conservative 100-byte threshold is about one minimum TCP packet plus
        the PCAP header.
        """
        try:
            from pathlib import Path
            from app.config import settings
            p = Path(settings.pcaps_dir) / f"{self.session_id}.pcap"
            return p.exists() and p.stat().st_size > 100
        except OSError:
            return False  # inaccessible file → treat as unavailable

    @property
    def bag_available(self) -> bool:
        """Whether a downloadable rosbag exists for this session.

        ros1_bag_steal writes a single .bag file; ros2_bag_steal packages the
        rosbag2 directory as a .bag.tar.gz. Either format enables the frontend
        download button.
        """
        try:
            from pathlib import Path
            from app.config import settings
            d = Path(settings.bags_dir)
            for ext in (".bag.tar.gz", ".bag"):
                p = d / f"{self.session_id}{ext}"
                if p.exists() and p.stat().st_size > 0:
                    return True
            return False
        except OSError:
            return False  # inaccessible file → treat as unavailable
