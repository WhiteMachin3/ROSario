from __future__ import annotations

from datetime import datetime

from sqlalchemy import String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base, UTCDateTime


class AuthConfig(Base):
    """Store the single operator configuration in row 1.

    While password_source is "env", startup refreshes the hash from
    ADMIN_PASSWORD. A password set in the UI switches the source to "custom"
    and rotates the signing secret, invalidating previously issued cookies.
    """
    __tablename__ = "auth_config"

    id: Mapped[int] = mapped_column(primary_key=True)
    password_hash: Mapped[str] = mapped_column(String, nullable=False)
    password_source: Mapped[str] = mapped_column(String, default="env")
    session_secret: Mapped[str] = mapped_column(String, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=func.now(), onupdate=func.now())
