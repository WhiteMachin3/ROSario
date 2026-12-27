"""CRUD endpoints for payload templates used by injection and spoofing modules."""
from __future__ import annotations

import json
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.payload import PayloadEntry
from app.schemas.payload import PayloadCreate, PayloadOut, PayloadUpdate

router = APIRouter(prefix="/api/v1/payloads", tags=["payloads"])


@router.get("", response_model=List[PayloadOut])
def list_payloads(
    message_type: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    q = db.query(PayloadEntry)
    if message_type:
        q = q.filter(PayloadEntry.message_type == message_type)
    return q.order_by(PayloadEntry.is_builtin.desc(), PayloadEntry.name).all()


@router.post("", response_model=PayloadOut, status_code=201)
def create_payload(body: PayloadCreate, db: Session = Depends(get_db)):
    entry = PayloadEntry(
        message_type=body.message_type,
        name=body.name,
        description=body.description,
        payload_json=json.dumps(body.payload),
        is_builtin=False,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry


@router.patch("/{payload_id}", response_model=PayloadOut)
def update_payload(payload_id: str, body: PayloadUpdate, db: Session = Depends(get_db)):
    entry = db.get(PayloadEntry, payload_id)
    if not entry:
        raise HTTPException(404, "Payload no encontrado")
    if entry.is_builtin:
        raise HTTPException(403, "Los payloads predefinidos no se pueden modificar")
    if body.name is not None:
        entry.name = body.name.strip()
    if body.description is not None:
        entry.description = body.description
    if body.payload is not None:
        entry.payload_json = json.dumps(body.payload)
    db.commit()
    db.refresh(entry)
    return entry


@router.delete("/{payload_id}", status_code=204)
def delete_payload(payload_id: str, db: Session = Depends(get_db)):
    entry = db.get(PayloadEntry, payload_id)
    if not entry:
        raise HTTPException(404, "Payload no encontrado")
    if entry.is_builtin:
        raise HTTPException(403, "Los payloads predefinidos no se pueden eliminar")
    db.delete(entry)
    db.commit()
