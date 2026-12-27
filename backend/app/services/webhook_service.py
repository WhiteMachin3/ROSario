"""Send a per-campaign webhook notification when each audit completes.

Supported formats: Slack (payload {"text"}), Discord (payload {"content"}),
and generic (structured JSON). Fail soft by design: an unavailable or failing
webhook must never prevent saving the AuditReport (see
audit_service._process_audit_result).
"""
from __future__ import annotations

import logging
import threading

import httpx

from app.config import settings
from app.models.audit import AuditReport, AuditSession
from app.models.campaign import Campaign

logger = logging.getLogger(__name__)

_TIMEOUT_SECONDS = 5.0


def _report_url(report_id: str) -> str:
    base = settings.public_url.rstrip("/") if settings.public_url else ""
    return f"{base}/reports?report={report_id}"


def _build_payload(fmt: str, session: AuditSession, report: AuditReport, findings_count: int) -> dict:
    sev = report.severity.upper()
    url = _report_url(report.id)
    plural = "s" if findings_count != 1 else ""
    text = (
        f"[{session.module_name}] {report.summary or 'audit completed'} — "
        f"{sev} ({findings_count} hallazgo{plural}) — {url}"
    )
    if fmt == "slack":
        return {"text": text}
    if fmt == "discord":
        return {"content": text}
    return {
        "module_name": session.module_name,
        "severity": report.severity,
        "success": report.success,
        "findings_count": findings_count,
        "summary": report.summary,
        "report_url": url,
    }


def _post(url: str, payload: dict, campaign_id: str) -> None:
    try:
        httpx.post(url, json=payload, timeout=_TIMEOUT_SECONDS)
    except Exception as e:
        # Webhook URLs often contain tokens in the path/query;
        # HTTP exceptions may also include the full URL. Do not log
        # the URL or exception text, to avoid leaking credentials.
        logger.warning("Campaign webhook %s failed (%s)", campaign_id, type(e).__name__)


def notify_audit_complete(campaign: Campaign, session: AuditSession, report: AuditReport,
                           findings_count: int) -> None:
    """Dispatch the webhook on a separate thread without waiting for its response.

    `_process_audit_result`, which calls this function, runs through
    `_poll_audit` from ordinary synchronous GET handlers (`GET /audits/{id}`,
    `GET /targets/{id}`); it does NOT run outside the event loop. A blocking
    `httpx.post` here would delay that request by up to `_TIMEOUT_SECONDS`
    (several seconds for an unroutable webhook URL), coupling frontend read
    latency to a third-party service. The thread is fire-and-forget; failures
    are logged and never propagated."""
    if not campaign.webhook_url:
        return
    fmt = campaign.webhook_format or "generic"
    payload = _build_payload(fmt, session, report, findings_count)
    threading.Thread(
        target=_post, args=(campaign.webhook_url, payload, campaign.id),
        daemon=True,
    ).start()
