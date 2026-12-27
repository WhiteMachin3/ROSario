from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Dict

from pydantic import BaseModel, ConfigDict, field_validator


class PayloadCreate(BaseModel):
    message_type: str
    name: str
    description: str = ""
    payload: Dict[str, Any]

    @field_validator("message_type", "name")
    @classmethod
    def _not_empty(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("must not be empty")
        return v


class PayloadUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    payload: Dict[str, Any] | None = None


class PayloadOut(BaseModel):
    id: str
    message_type: str
    name: str
    description: str
    payload: Dict[str, Any]
    is_builtin: bool
    created_at: datetime

    @field_validator("payload", mode="before")
    @classmethod
    def _parse_payload(cls, v: Any) -> Any:
        if isinstance(v, str):
            return json.loads(v)
        return v

    model_config = ConfigDict(from_attributes=True)
