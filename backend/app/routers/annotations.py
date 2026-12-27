"""Review status and notes keyed by finding hash."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.i18n import LanguageHeader, messages
from app.database import get_db
from app.services import annotation_service
from app.models.annotation import ANNOTATION_STATUSES

router = APIRouter(prefix="/api/v1/annotations", tags=["annotations"])


class AnnotationPatch(BaseModel):
    status: str | None = None
    note: str | None = None


@router.patch("/{finding_hash}")
def upsert_annotation(finding_hash: str, body: AnnotationPatch, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    """Create or update an annotation without changing the source finding."""
    if body.status is not None and body.status not in ANNOTATION_STATUSES:
        raise HTTPException(status_code=422, detail=messages(lang)["invalid_status"].format(options=list(ANNOTATION_STATUSES)))

    with db.begin():
        ann = annotation_service.upsert(db, finding_hash, status=body.status, note=body.note)
        return {"finding_hash": ann.finding_hash, "status": ann.status, "note": ann.note}
