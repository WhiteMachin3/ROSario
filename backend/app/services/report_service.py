"""Render individual and campaign reports from existing records.

Import WeasyPrint only for PDF requests so other formats work without its
native libraries. Pass presentation settings directly to each render.
"""
from __future__ import annotations

import ipaddress
import json
import re
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import List, Optional

from jinja2 import Environment, FileSystemLoader, select_autoescape

from app.i18n import language, messages

_TEMPLATES_DIR = Path(__file__).resolve().parent.parent / "templates"

_SEV_RANK = {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}
_SEV_ORDER = ["critical", "high", "medium", "low", "info"]


@lru_cache(maxsize=1)
def _env() -> Environment:
    return Environment(
        loader=FileSystemLoader(str(_TEMPLATES_DIR)),
        autoescape=select_autoescape(["html"]),
    )


_IPV6_RE = re.compile(
    r"(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{0,4}:){2,7}"
    r"(?:(?:[0-9]{1,3}\.){3}[0-9]{1,3}|[0-9A-Fa-f]{0,4})"
    r"(?:%[A-Za-z0-9_.-]+)?(?![0-9A-Fa-f:])"
)
_IP_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
_MAC_RE = re.compile(r"\b(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\b")


def anonymize(data: dict) -> dict:
    """Replace network addresses with consistent aliases across nested data."""
    raw = json.dumps(data, ensure_ascii=False)

    # Mask IPv6 before IPv4 so mapped addresses cannot be partially replaced.
    ipv6map: dict[str, str] = {}

    def _replace_ipv6(match: re.Match) -> str:
        try:
            canonical = str(ipaddress.IPv6Address(match.group(0)))
        except ipaddress.AddressValueError:
            return match.group(0)
        if canonical not in ipv6map:
            ipv6map[canonical] = f"host-{len(ipv6map) + 1}"
        return ipv6map[canonical]

    raw = _IPV6_RE.sub(_replace_ipv6, raw)

    ipmap: dict[str, str] = {}
    for ip in _IP_RE.findall(raw):
        if ip not in ipmap:
            ipmap[ip] = f"host-{len(ipv6map) + len(ipmap) + 1}"
    macmap: dict[str, str] = {}
    for mac in _MAC_RE.findall(raw):
        k = mac.lower()
        if k not in macmap:
            macmap[k] = f"mac-{len(macmap) + 1}"

    raw = _IP_RE.sub(lambda m: ipmap[m.group(0)], raw)
    raw = _MAC_RE.sub(lambda m: macmap[m.group(0).lower()], raw)
    out = json.loads(raw)
    # Do not expose a top-level hostname alongside the address alias.
    if out.get("hostname"):
        out["hostname"] = out.get("target_ip") or "host"
    return out


def _counts(findings: List[dict]) -> dict:
    c = {s: 0 for s in _SEV_ORDER}
    for f in findings:
        c[f.get("severity", "info")] = c.get(f.get("severity", "info"), 0) + 1
    return c


def _top_finding(findings: List[dict]) -> Optional[dict]:
    if not findings:
        return None
    return max(findings, key=lambda f: (_SEV_RANK.get(f.get("severity", "info"), 0), f.get("cvss_score") or 0))


def _severity(value: str | None, labels: dict) -> str:
    return labels[value] if value in _SEV_RANK else value or "—"


def _date(value, lang: str, *, short: bool = False) -> str:
    """Format the calendar date without converting or discarding the time zone."""
    raw = str(value or "")
    try:
        day = date.fromisoformat(raw[:10])
    except ValueError:
        return raw or "—"
    display = day.strftime("%d/%m/%Y" if language(lang) == "es" else "%m/%d/%Y")
    return display if short else display + raw[10:].replace("T", " ", 1)


def _summary(intro: str, findings: List[dict], labels: dict) -> str:
    total = len(findings)
    if not total:
        return f"{intro} {labels['no_findings']}"
    counts = _counts(findings)
    breakdown = ", ".join(f"{labels[s]}: {counts[s]}" for s in _SEV_ORDER if counts[s])
    top = _top_finding(findings)
    cvss = f" (CVSS {top['cvss_score']})" if top.get("cvss_score") is not None else ""
    parts = [
        intro,
        labels["summary_one" if total == 1 else "summary_many"].format(count=total, breakdown=breakdown),
        labels["top"].format(title=top.get("title", "—"), cvss=cvss),
    ]
    title = (top.get("remediation") or {}).get("title")
    if title:
        parts.append(labels["priority"].format(title=title))
    return " ".join(parts)


def executive_summary_for_report(r: dict, lang: str = "en") -> str:
    labels = messages(lang)
    intro = labels["report_intro"].format(
        module=r.get("module_name") or "—",
        target=r.get("target_ip") or r.get("target_id") or "—",
        date=_date(r.get("created_at"), lang, short=True),
    )
    return _summary(intro, r.get("findings") or [], labels)


def executive_summary_for_campaign(c: dict, lang: str = "en") -> str:
    labels = messages(lang)
    count = c.get("n_hosts", 0)
    intro = labels["campaign_one" if count == 1 else "campaign_many"].format(
        count=count, name=c.get("name", "—"), date=_date(c.get("created_at"), lang, short=True),
    )
    return _summary(intro, c.get("findings") or [], labels)


def render_report_html(report: dict, lang: str = "en") -> str:
    report = {**report, "executive_summary": report.get("executive_summary") or executive_summary_for_report(report, lang)}
    return _env().get_template("report.html").render(
        r=report, lang=language(lang), labels=messages(lang), severity_label=_severity,
        created=_date(report.get("created_at"), lang),
    )


def render_report_pdf(report: dict, lang: str = "en") -> bytes:
    from weasyprint import HTML
    return HTML(string=render_report_html(report, lang)).write_pdf()


def render_report_markdown(report: dict, lang: str = "en") -> str:
    labels = messages(lang)
    r = report
    out: List[str] = [
        f"# {labels['report']} — {r.get('module_name', '—')}",
        "",
        f"- **{labels['target']}:** {r.get('target_ip') or r.get('target_id') or '—'}",
        f"- **{labels['overall']}:** {_severity(r.get('severity', 'info'), labels)}",
        f"- **{labels['result']}:** {labels['success'] if r.get('success') else labels['failure']}",
        f"- **{labels['date']}:** {_date(r.get('created_at'), lang)}",
        "",
        f"## {labels['executive']}",
        "",
        report.get("executive_summary") or executive_summary_for_report(r, lang),
        "",
        r.get("summary") or "",
        "",
        f"## {labels['findings']} ({len(r.get('findings') or [])})",
        "",
    ]
    out += _findings_markdown(r.get("findings") or [], labels)
    if r.get("raw_output"):
        out += ["", f"## {labels['raw']}", "", "```", r["raw_output"], "```"]
    return "\n".join(out)


def _findings_markdown(findings: List[dict], labels: dict) -> List[str]:
    if not findings:
        return [f"_{labels['no_findings']}_"]
    out: List[str] = []
    for f in findings:
        out.append(f"### [{_severity(f.get('severity', 'info'), labels).upper()}] {f.get('title', '')}")
        out.append("")
        if f.get("description"):
            out.append(f.get("description"))
            out.append("")
        if f.get("evidence"):
            out += [f"**{labels['evidence']}:**", "", "```", str(f["evidence"]), "```", ""]
        if f.get("mitre_techniques"):
            out.append(f"**MITRE ATT&CK:** {', '.join(f['mitre_techniques'])}")
        if f.get("cvss_score"):
            out.append(f"**CVSS:** {f['cvss_score']} (`{f.get('cvss_vector', '')}`)")
        rem = f.get("remediation") or {}
        if rem.get("title"):
            out += ["", f"**{labels['mitigation']} — {rem['title']}:**"]
            for s in rem.get("steps", []):
                out.append(f"- {s}")
        out.append("")
    return out


def render_campaign_html(camp: dict, lang: str = "en") -> str:
    camp = {**camp, "executive_summary": camp.get("executive_summary") or executive_summary_for_campaign(camp, lang)}
    return _env().get_template("campaign_report.html").render(
        c=camp, lang=language(lang), labels=messages(lang), severity_label=_severity,
        created=_date(camp.get("created_at"), lang),
    )


def render_campaign_pdf(camp: dict, lang: str = "en") -> bytes:
    from weasyprint import HTML
    return HTML(string=render_campaign_html(camp, lang)).write_pdf()


def render_campaign_markdown(camp: dict, lang: str = "en") -> str:
    labels = messages(lang)
    out: List[str] = [
        f"# {labels['campaign_report']} — {camp.get('name', '—')}",
        "",
        f"- **{labels['overall']}:** {_severity(camp.get('overall'), labels)}",
        f"- **{labels['hosts']}:** {camp.get('n_hosts', 0)}",
        f"- **{labels['total']}:** {len(camp.get('findings') or [])}",
        f"- **{labels['date']}:** {_date(camp.get('created_at'), lang)}",
        "",
        f"## {labels['executive']}",
        "",
        camp.get("executive_summary") or executive_summary_for_campaign(camp, lang),
        "",
        f"## {labels['hosts']}",
        "",
        f"| Host | {labels['highest']} | {labels['score']} |",
        "|---|---|---|",
    ]
    for h in camp.get("hosts", []):
        out.append(f"| {h['ip']} | {_severity(h.get('severity'), labels)} | {h.get('score') if h.get('score') is not None else '—'} |")
    out += ["", f"## {labels['by_severity']} ({len(camp.get('findings') or [])})", ""]
    findings = camp.get("findings") or []
    for sev in _SEV_ORDER:
        group = [f for f in findings if f.get("severity") == sev]
        if not group:
            continue
        out.append(f"### {labels[sev].upper()} ({len(group)})")
        out.append("")
        for f in group:
            occ = f.get("occurrences") or 1
            suffix = f" (×{occ})" if occ > 1 else ""
            out.append(f"- **{f.get('title', '')}**{suffix} — `{f.get('target_ip', '')}` ({f.get('module', '')})")
        out.append("")
    return "\n".join(out)
