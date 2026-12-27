"""Query findings stored as JSON arrays in SQLite.

JSON1 filters and aggregates report findings inside SQLite, keeping the
report payloads out of application memory for summary queries.
"""
from __future__ import annotations

import hashlib
import json
from typing import Dict, List

from sqlalchemy import select, text
from sqlalchemy.orm import Session

_SCORE_WEIGHTS = {"critical": 30, "high": 15, "medium": 5, "low": 1, "info": 0}


def finding_hash(title: str, session_id: str, evidence: str = "") -> str:
    """Build a stable identifier from the title, session ID and evidence.

    Evidence distinguishes findings that share a title within one session.
    The individual and campaign exports use this same identifier to match
    false-positive annotations.
    """
    return hashlib.sha256(f"{title}{session_id}{evidence}".encode()).hexdigest()

def _register_sqlite_finding_hash(db: Session) -> None:
    """Register the same finding identity function for indexed SQL filters."""
    connection = db.connection().connection
    driver_connection = getattr(connection, "driver_connection", connection)

    def _hash(title, session_id, evidence):
        # Python's finding construction uses f.get("title", "") and
        # f.get("evidence") or "". Preserve those identity semantics for
        # normal JSON values while SQLite supplies extracted scalars.
        evidence = evidence or ""
        return finding_hash(str(title), str(session_id), str(evidence))

    driver_connection.create_function("rosario_finding_hash", 3, _hash, deterministic=True)


def _false_positive_hashes(db: Session, hashes: set[str]) -> set[str]:
    """Fetch matching FP annotations in bounded IN lists."""
    if not hashes:
        return set()
    from app.models import Annotation

    candidates = list(hashes)
    false_positives: set[str] = set()
    for start in range(0, len(candidates), 500):
        false_positives.update(
            h for (h,) in db.query(Annotation.finding_hash)
            .filter(
                Annotation.status == "false_positive",
                Annotation.finding_hash.in_(candidates[start:start + 500]),
            )
            .all()
        )
    return false_positives


_NOT_FALSE_POSITIVE = """
AND NOT EXISTS (
    SELECT 1 FROM annotations a
    WHERE a.status = 'false_positive'
      AND a.finding_hash = rosario_finding_hash(
          CASE WHEN json_type(je.value, '$.title') IS NULL THEN ''
               ELSE json_extract(je.value, '$.title') END,
          s.id,
          COALESCE(json_extract(je.value, '$.evidence'), '')
      )
)
"""


def delete_annotations_for_sessions(db: Session, session_ids: List[str]) -> int:
    """Delete finding annotations for sessions being removed.

    Resolve the identifiers from the reports before deleting them so notes
    that may contain evidence or personal information do not become orphaned.
    """
    if not session_ids:
        return 0
    from app.models import Annotation
    from app.models.audit import AuditReport

    hashes: set[str] = set()
    for session_id, findings_json in (
        db.query(AuditReport.session_id, AuditReport.findings_json)
        .filter(AuditReport.session_id.in_(session_ids))
        .all()
    ):
        try:
            findings = json.loads(findings_json or "[]")
        except (ValueError, TypeError):
            continue
        if not isinstance(findings, list):
            continue
        hashes.update(
            finding_hash(f.get("title", ""), session_id, f.get("evidence") or "")
            for f in findings if isinstance(f, dict)
        )

    deleted = 0
    hash_list = list(hashes)
    for start in range(0, len(hash_list), 500):
        deleted += (
            db.query(Annotation)
            .filter(Annotation.finding_hash.in_(hash_list[start:start + 500]))
            .delete(synchronize_session=False)
        )
    return deleted


_SEVERITY_RANK = {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}


def severity_breakdown(db: Session, target_id: str) -> Dict[str, int]:
    """Count findings in completed reports by severity.

    Exclude findings marked as false positives. Omit severity levels without findings.
    """
    _register_sqlite_finding_hash(db)
    rows = db.execute(
        text(
            """
            SELECT json_extract(je.value, '$.severity') AS sev, COUNT(*) AS n
            FROM audit_sessions s
            JOIN audit_reports r ON r.session_id = s.id
            JOIN json_each(r.findings_json) je
            WHERE s.target_id = :tid AND s.status = 'done'
            """ + _NOT_FALSE_POSITIVE + """
            GROUP BY sev
            """
        ),
        {"tid": target_id},
    ).all()
    return {(sev or "info"): n for sev, n in rows}


def has_done_report(db: Session, target_id: str) -> bool:
    """Return whether the target has a report from a completed session."""
    return db.execute(
        text(
            """
            SELECT 1 FROM audit_sessions s
            JOIN audit_reports r ON r.session_id = s.id
            WHERE s.target_id = :tid AND s.status = 'done'
            LIMIT 1
            """
        ),
        {"tid": target_id},
    ).first() is not None


def security_score(db: Session, target_id: str, counts: Dict[str, int] | None = None) -> int | None:
    """Return the severity-weighted score out of 100.

    Ignore false positives. An assessed target without applicable findings
    receives 100. A target without a completed report receives None.
    """
    if not has_done_report(db, target_id):
        return None
    if counts is None:
        counts = severity_breakdown(db, target_id)
    penalty = sum(counts.get(sev, 0) * w for sev, w in _SCORE_WEIGHTS.items())
    return max(0, 100 - penalty)


def aggregate_findings(db: Session, campaign_id: str) -> List[dict]:
    """Group campaign findings by title and severity, excluding false positives.

    Include occurrence counts, affected target counts and addresses. Sort by
    severity and then by frequency in descending order.
    """
    _register_sqlite_finding_hash(db)
    rows = db.execute(
        text(
            """
            SELECT
                json_extract(je.value, '$.title')    AS title,
                json_extract(je.value, '$.severity') AS severity,
                COUNT(*)                             AS occurrences,
                COUNT(DISTINCT s.target_id)          AS target_count,
                GROUP_CONCAT(DISTINCT t.ip)          AS target_ips
            FROM audit_sessions s
            JOIN audit_reports r ON r.session_id = s.id
            JOIN targets t       ON t.id = s.target_id
            JOIN json_each(r.findings_json) je
            WHERE s.campaign_id = :cid AND s.status = 'done'
            """ + _NOT_FALSE_POSITIVE + """
            -- The severity alias also names a column on audit_reports.
            -- Group by the JSON expression to use the finding severity.
            GROUP BY json_extract(je.value, '$.title'), json_extract(je.value, '$.severity')
            ORDER BY occurrences DESC
            """
        ),
        {"cid": campaign_id},
    ).all()
    out = [
        {
            "title": title,
            "severity": severity or "info",
            "occurrences": occurrences,
            "target_count": target_count,
            "target_ips": sorted((target_ips or "").split(",")) if target_ips else [],
        }
        for title, severity, occurrences, target_count, target_ips in rows
    ]
    # Sort by severity and then by frequency, both descending.
    out.sort(key=lambda f: (_SEVERITY_RANK.get(f["severity"], -1), f["occurrences"]), reverse=True)
    return out


def _parse_findings(raw: str) -> list[dict]:
    try:
        values = json.loads(raw or "[]")
    except (ValueError, TypeError):
        return []
    if not isinstance(values, list):
        return []
    return [value for value in values if isinstance(value, dict)]


def _visible_findings(db: Session, batch, known: set[str] | None):
    """Filter one batch without retaining report objects or hashing items twice."""
    if known is not None and not known:
        for row in batch:
            yield row, _parse_findings(row.findings_json)
        return
    parsed = []
    for row in batch:
        items = [
            (finding_hash(f.get("title", ""), row.session_id, f.get("evidence") or ""), f)
            for f in _parse_findings(row.findings_json)
        ]
        parsed.append((row, items))
    if known is None:
        known = _false_positive_hashes(db, {key for _, items in parsed for key, _ in items})
    for row, items in parsed:
        yield row, [finding for key, finding in items if key not in known]


def campaign_findings(db: Session, campaign_id: str, *, completed_only: bool):
    """Stream only the columns needed by the two report views, including empty reports."""
    from app.models import Annotation, AuditReport, AuditSession, Target

    statement = (
        select(
            AuditReport.id, AuditReport.session_id, AuditReport.findings_json,
            AuditSession.target_id, AuditSession.status, AuditSession.module_name,
            Target.ip.label("target_ip"),
        )
        .join(AuditSession, AuditSession.id == AuditReport.session_id)
        .outerjoin(Target, Target.id == AuditSession.target_id)
        .where(AuditSession.campaign_id == campaign_id)
        .execution_options(yield_per=500)
    )
    if completed_only:
        statement = statement.where(AuditSession.status == "done")
    else:
        statement = statement.order_by(AuditReport.created_at.desc())

    with db.execute(statement) as rows:
        # Keep small exclusion lists in memory. For larger sets, look up only
        # candidates in the current batch, respecting SQLite's bind limit.
        exclusions = set(db.scalars(
            select(Annotation.finding_hash).where(Annotation.status == "false_positive").limit(501)
        ))
        known = exclusions if len(exclusions) <= 500 else None
        for batch in rows.partitions(500):
            yield from _visible_findings(db, batch, known)


def aggregate_findings_detailed(db: Session, campaign_id: str) -> List[dict]:
    """Group findings for review and include each affected host and report.

    Exclude false positives. Include session, module and report identifiers
    so the interface can link to individual reports.
    """
    groups: Dict[tuple, dict] = {}
    for r, findings in campaign_findings(db, campaign_id, completed_only=True):
        for f in findings:
            key = (f.get("title", ""), f.get("severity", "info"))
            g = groups.get(key)
            if g is None:
                g = {"title": key[0], "severity": key[1], "occurrences": 0, "affected": []}
                groups[key] = g
            g["occurrences"] += 1
            g["affected"].append({
                "target_ip": r.target_ip or r.target_id or "—",
                "session_id": r.session_id,
                "report_id": r.id,
                "module": r.module_name,
            })

    out = list(groups.values())
    for g in out:
        g["target_count"] = len({a["target_ip"] for a in g["affected"]})
    out.sort(key=lambda f: (_SEVERITY_RANK.get(f["severity"], -1), f["occurrences"]), reverse=True)
    return out

