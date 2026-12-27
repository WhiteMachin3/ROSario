"""Vulnerability-centric endpoint: deduplicated findings from the active campaign,
with affected host details for linking to each report."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import campaign_service, findings_query

router = APIRouter(prefix="/api/v1/findings", tags=["findings"])


@router.get("")
def list_findings(db: Session = Depends(get_db)):
    """Findings from the active campaign grouped by (title, severity), with
    occurrences, affected host count, and details for each occurrence."""
    active = campaign_service.get_active(db)
    return {
        "campaign_id": active.id,
        "findings": findings_query.aggregate_findings_detailed(db, active.id),
    }
