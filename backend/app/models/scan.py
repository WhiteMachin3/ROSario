from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING, List, Optional

from sqlalchemy import ForeignKey, String, Integer, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UTCDateTime

if TYPE_CHECKING:
    from .campaign import Campaign
    from .audit import AuditSession


def _uuid() -> str:
    return str(uuid.uuid4())


class Scan(Base):
    __tablename__ = "scans"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    campaign_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("campaigns.id"), nullable=True, index=True
    )
    cidr: Mapped[str] = mapped_column(String, nullable=False)
    interface: Mapped[str] = mapped_column(String, default="eth0")
    status: Mapped[str] = mapped_column(String, default="pending", index=True)  # pending|running|done|failed
    celery_task_id: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), index=True)
    completed_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)

    targets: Mapped[List["Target"]] = relationship(
        back_populates="scan", cascade="all, delete-orphan"
    )
    campaign: Mapped[Optional["Campaign"]] = relationship(back_populates="scans")


class Target(Base):
    __tablename__ = "targets"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=_uuid)
    scan_id: Mapped[str] = mapped_column(ForeignKey("scans.id"), nullable=False)
    ip: Mapped[str] = mapped_column(String, nullable=False)
    hostname: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    ros_version: Mapped[Optional[str]] = mapped_column(String, nullable=True)  # "1"|"2"|"unknown"
    open_ports: Mapped[str] = mapped_column(String, default="[]")  # JSON list[int]
    ros_domain_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    master_uri: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    graph_json: Mapped[Optional[str]] = mapped_column(String, nullable=True)  # Graph JSON
    os_info: Mapped[Optional[str]] = mapped_column(String, nullable=True)   # JSON {name,family,accuracy}
    services_json: Mapped[Optional[str]] = mapped_column(String, nullable=True)  # JSON {port:{svc,version,product}}
    web_info: Mapped[Optional[str]] = mapped_column(String, nullable=True)   # JSON [{port,url,status,server,auth}]
    # Additional scan metadata: MAC/vendor (ARP+OUI), rDNS, ICMP RTT, TTL and
    # inferred OS family, and TLS certificates from HTTPS ports.
    extra_info: Mapped[Optional[str]] = mapped_column(String, nullable=True)  # JSON {mac,mac_vendor,rdns,rtt_ms,ttl,ttl_family,tls:[...]}
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), index=True)
    # Liveness: when the target last responded to a scan, successful audit, or
    # active check, and whether that check found it reachable. None/None means
    # it has not been checked since these columns were added.
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(UTCDateTime, nullable=True)
    last_reachable: Mapped[Optional[bool]] = mapped_column(nullable=True)
    # Watch mode: when enabled, the backend periodically checks this target’s
    # liveness without requiring the operator to request each check.
    watch_enabled: Mapped[bool] = mapped_column(default=False, server_default="0")

    scan: Mapped["Scan"] = relationship(back_populates="targets")
    audits: Mapped[List["AuditSession"]] = relationship(
        back_populates="target", cascade="all, delete-orphan"
    )
