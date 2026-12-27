from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.utils import sanitize_text


class CampaignCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=2000)
    scope_cidr: Optional[str] = Field(
        None, max_length=500,
        description="Informational campaign scope; ROSARIO_ALLOWED_NETWORKS defines the effective allowlist.",
    )
    notes: Optional[str] = Field(None, max_length=4000)
    webhook_url: Optional[str] = Field(None, max_length=500)
    webhook_format: Optional[Literal["slack", "discord", "generic"]] = None


class CampaignPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=2000)
    scope_cidr: Optional[str] = Field(
        None, max_length=500,
        description="Informational campaign scope; ROSARIO_ALLOWED_NETWORKS defines the effective allowlist.",
    )
    notes: Optional[str] = Field(None, max_length=4000)
    status: Optional[Literal["active", "closed", "archived"]] = None
    # "" (empty string) explicitly clears the webhook; None means no change.
    # (field not sent, no changes); see PATCH /{campaign_id} and campaign_service.patch.
    webhook_url: Optional[str] = Field(None, max_length=500)
    webhook_format: Optional[Literal["slack", "discord", "generic"]] = None


class CampaignOut(BaseModel):
    id: str
    name: str
    description: Optional[str]
    scope_cidr: Optional[str]
    status: str
    is_active: bool
    notes: Optional[str]
    created_at: datetime
    closed_at: Optional[datetime]
    webhook_url: Optional[str] = None
    webhook_format: Optional[str] = None
    # Stats computed in the service (not columns)
    scan_count: int = 0
    audit_count: int = 0
    max_severity: Optional[str] = None

    @field_validator("name", "description", "notes", mode="before")
    @classmethod
    def _sanitize(cls, v):
        return sanitize_text(v) if isinstance(v, str) else v

    model_config = ConfigDict(from_attributes=True)
