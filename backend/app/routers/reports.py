"""Report listing, annotation enrichment and export."""
from __future__ import annotations

import json
import logging
from itertools import islice
from typing import Callable, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session, joinedload

from app.i18n import LanguageHeader, language, messages
from app.database import get_db
from app.models import Annotation
from app.models.audit import AuditReport, AuditSession
from app.schemas import AuditReportOut
from app.services import campaign_service, findings_query, session_cleanup
from app.services.findings_query import finding_hash
from app.utils import sanitize_json_value, sanitize_text

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/reports", tags=["reports"])


def _enrich(db: Session, reports: List[AuditReport]) -> List[AuditReportOut]:
    """Attach finding hashes and existing annotations to each report."""
    rows: list[tuple[AuditReportOut, list[str]]] = []
    needed_hashes: set[str] = set()
    for r in reports:
        o = AuditReportOut.model_validate(r)
        hashes = [
            finding_hash(f.get("title", ""), r.session_id, f.get("evidence") or "")
            for f in o.findings
        ]
        needed_hashes.update(hashes)
        rows.append((o, hashes))
    # Even a single report can contain more findings than SQLite's bind limit.
    keys = iter(needed_hashes)
    ann_by_hash = {}
    while batch := list(islice(keys, 500)):
        for annotation in db.query(Annotation).filter(Annotation.finding_hash.in_(batch)):
            ann_by_hash[annotation.finding_hash] = annotation
    out: List[AuditReportOut] = []
    for o, hashes in rows:
        for f, h in zip(o.findings, hashes):
            f["finding_hash"] = h
            a = ann_by_hash.get(h)
            f["annotation"] = {"status": a.status, "note": a.note} if a else {"status": "new", "note": ""}
        out.append(o)
    return out


def _serve_export(
    *, fmt: str, base: str, payload: dict, lang: str = "en",
    pdf: Callable[[], bytes], html: Callable[[], str], md: Callable[[], str],
) -> Response:
    """Render only the requested format and keep the JSON schema stable."""
    if fmt == "pdf":
        try:
            content = pdf()
        except Exception as exc:
            logger.exception("PDF rendering failed")
            raise HTTPException(status_code=503, detail=messages(lang)["pdf_error"]) from exc
        media, ext, body = "application/pdf", "pdf", content
    elif fmt == "html":
        media, ext, body = "text/html; charset=utf-8", "html", html()
    elif fmt in ("md", "markdown"):
        media, ext, body = "text/markdown; charset=utf-8", "md", md()
    else:
        media, ext, body = "application/json", "json", json.dumps(payload, indent=2, ensure_ascii=False)
    return Response(
        content=body, media_type=media,
        headers={"Content-Language": language(lang), "Vary": "Accept-Language", "Content-Disposition": f"attachment; filename={base}.{ext}"},
    )


@router.get("", response_model=List[AuditReportOut])
def list_reports(
    severity: Optional[str] = None,
    session_id: Optional[str] = None,
    target_id: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """List reports in the active campaign with optional severity and target filters.

    A session ID selects a specific report independently of the active campaign.
    Load targets with sessions to avoid additional queries for each address.
    """
    active = campaign_service.get_active(db)
    q = (
        db.query(AuditReport)
        .join(AuditSession, AuditReport.session_id == AuditSession.id)
        .options(joinedload(AuditReport.session).joinedload(AuditSession.target))
        .order_by(AuditReport.created_at.desc())
    )
    if session_id:
        q = q.filter(AuditReport.session_id == session_id)
    else:
        q = q.filter(AuditSession.campaign_id == active.id)
    if target_id:
        q = q.filter(AuditSession.target_id == target_id)
    if severity:
        q = q.filter(AuditReport.severity == severity)
    # Keep one ordered cursor and the existing list response. Discard ORM
    # objects and intermediate annotation maps after each page.
    reports = iter(q.yield_per(250))
    result = []
    while batch := list(islice(reports, 250)):
        result.extend(_enrich(db, batch))
    return result


# Important: declare this before `/{report_id}` so it is not captured as an ID.
@router.get("/aggregate")
def aggregate_findings(db: Session = Depends(get_db)):
    """Group findings by title and severity in the active campaign."""
    active = campaign_service.get_active(db)
    return {"campaign_id": active.id, "findings": findings_query.aggregate_findings(db, active.id)}


@router.get("/{report_id}", response_model=AuditReportOut)
def get_report(report_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    report = (
        db.query(AuditReport)
        .options(joinedload(AuditReport.session).joinedload(AuditSession.target))
        .filter(AuditReport.id == report_id)
        .first()
    )
    if not report:
        raise HTTPException(status_code=404, detail=messages(lang)["missing_report"])
    return _enrich(db, [report])[0]


@router.delete("/{report_id}", status_code=204)
def delete_report(report_id: str, db: Session = Depends(get_db), lang: LanguageHeader = "en"):
    """Remove the report, its session, annotations and related files."""
    report = db.query(AuditReport).filter(AuditReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail=messages(lang)["missing_report"])
    session_id = report.session_id
    session = db.get(AuditSession, session_id)
    session_cleanup.schedule(db, [session_id])
    if session:
        db.delete(session)
    else:
        db.delete(report)
    db.commit()

    session_cleanup.drain([session_id])


@router.get("/export/{report_id}")
def export_report(
    report_id: str, format: str = "json", anonymize: bool = False,
    db: Session = Depends(get_db), lang: LanguageHeader = "en",
):
    """Export a localized document with optional address masking."""
    report = (
        db.query(AuditReport)
        .options(joinedload(AuditReport.session).joinedload(AuditSession.target))
        .filter(AuditReport.id == report_id)
        .first()
    )
    if not report:
        raise HTTPException(status_code=404, detail=messages(lang)["missing_report"])

    from app.services import report_service

    # Exclude findings marked as false positives before generating the summary.
    raw_findings = sanitize_json_value(json.loads(report.findings_json))
    report_hashes = {
        finding_hash(f.get("title", ""), report.session_id, f.get("evidence") or "")
        for f in raw_findings
    }
    fp = {
        h for (h,) in db.query(Annotation.finding_hash)
        .filter(Annotation.status == "false_positive", Annotation.finding_hash.in_(report_hashes))
        .all()
    } if report_hashes else set()
    findings = [
        f for f in raw_findings
        if finding_hash(f.get("title", ""), report.session_id, f.get("evidence") or "") not in fp
    ]

    export = {
        "id": report.id,
        "session_id": report.session_id,
        "target_id": report.target_id,
        "target_ip": report.target_ip,
        "module_name": sanitize_text(report.module_name),
        "severity": max(
            (f.get("severity", "info") for f in findings),
            key=lambda sev: findings_query._SEVERITY_RANK.get(sev, 0),
            default="info",
        ),
        "summary": sanitize_text(report.summary),
        "findings": findings,
        "raw_output": sanitize_text(report.raw_output),
        "success": report.success,
        "error_message": sanitize_text(report.error_message),
        "created_at": report.created_at.isoformat(),
    }
    export["executive_summary"] = report_service.executive_summary_for_report(export, lang)
    if anonymize:
        export = report_service.anonymize(export)

    base = f"report_{report_id[:8]}" + ("_anon" if anonymize else "")
    return _serve_export(
        fmt=format, base=base, payload=export, lang=lang,
        pdf=lambda: report_service.render_report_pdf(export, lang),
        html=lambda: report_service.render_report_html(export, lang),
        md=lambda: report_service.render_report_markdown(export, lang),
    )
