"""Campaign endpoints (work sessions): CRUD and activation. Each campaign isolates
its targets, scans, audits, and reports."""
from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.i18n import LanguageHeader
from app.database import get_db
from app.schemas import CampaignCreate, CampaignOut, CampaignPatch
from app.services import campaign_service as svc

router = APIRouter(prefix="/api/v1/campaigns", tags=["campaigns"])


@router.get("/active", response_model=CampaignOut)
def active(db: Session = Depends(get_db)):
    c = svc.get_active(db)
    return svc.with_stats(db, c)


@router.get("", response_model=List[CampaignOut])
def list_all(db: Session = Depends(get_db)):
    # Lazy-initialize the Default campaign if the database is empty
    svc.get_active(db)
    return svc.list_with_stats(db, svc.list_campaigns(db))


@router.post("", response_model=CampaignOut, status_code=201)
def create(body: CampaignCreate, db: Session = Depends(get_db)):
    c = svc.create(db, name=body.name, description=body.description,
                   scope_cidr=body.scope_cidr, notes=body.notes,
                   webhook_url=body.webhook_url, webhook_format=body.webhook_format,
                   activate=True)
    return svc.with_stats(db, c)


@router.get("/{campaign_id}", response_model=CampaignOut)
def get_one(campaign_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    c = svc.get_or_404(db, campaign_id, lang=lang)
    return svc.with_stats(db, c)


@router.get("/{campaign_id}/report")
def campaign_report(
    campaign_id: str, format: str = "pdf", anonymize: bool = False,
    db: Session = Depends(get_db), lang: LanguageHeader = "en",
):
    """Export a localized document with optional address masking."""
    from app.routers.reports import _serve_export
    from app.services import report_service

    c = svc.get_or_404(db, campaign_id, lang=lang)
    data = svc.aggregate_campaign_report(db, c)
    data["executive_summary"] = report_service.executive_summary_for_campaign(data, lang)
    if anonymize:
        data = report_service.anonymize(data)
    base = f"campaign_{campaign_id[:8]}" + ("_anon" if anonymize else "")
    return _serve_export(
        fmt=format, base=base, payload=data, lang=lang,
        pdf=lambda: report_service.render_campaign_pdf(data, lang),
        html=lambda: report_service.render_campaign_html(data, lang),
        md=lambda: report_service.render_campaign_markdown(data, lang),
    )


@router.post("/{campaign_id}/revert-all")
def revert_all(campaign_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    """Revert all reversible attacks in the campaign (not all modules support
    reverting; see `audit_service.revert_campaign`)."""
    from app.services import audit_service

    svc.get_or_404(db, campaign_id)  # Return 404 early if the campaign does not exist
    return audit_service.revert_campaign(db, campaign_id, lang)


@router.patch("/{campaign_id}", response_model=CampaignOut)
def patch(campaign_id: str, body: CampaignPatch, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    c = svc.get_or_404(db, campaign_id, lang=lang)
    c = svc.patch(db, c, **body.model_dump(exclude_unset=True))
    return svc.with_stats(db, c)


@router.post("/{campaign_id}/activate", response_model=CampaignOut)
def activate(campaign_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    c = svc.get_or_404(db, campaign_id, lang=lang)
    c = svc.activate_campaign(db, c)
    return svc.with_stats(db, c)


@router.post("/{campaign_id}/close", response_model=CampaignOut)
def close(campaign_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    c = svc.get_or_404(db, campaign_id, lang=lang)
    c = svc.close_campaign(db, c)
    return svc.with_stats(db, c)


@router.delete("/{campaign_id}")
def delete(campaign_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    """Delete the session and ALL associated resources (scans, audits, reports).

    If it was the active session, ensure another one is active (or create Default).
    """
    c = svc.get_or_404(db, campaign_id, lang=lang)
    counts = svc.delete_campaign(db, c)
    return {"status": "ok", "deleted": counts}
