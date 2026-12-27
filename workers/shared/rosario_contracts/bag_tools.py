"""ROS-agnostic rosbag analysis.

`summarize()` accepts already-deserialized records—{topic, type, t, text}—from
either a ROS 1 .bag or ROS 2 .db3. It produces a JSON-serializable summary with
topic frequency, cadence anomalies, and findings (secrets in message text and
other anomalies). Reading the bag itself is version-specific and handled by
each worker."""
from __future__ import annotations

import re
from typing import Dict, List, Sequence

from .module_helpers import scan_text_secrets
from .schemas import Severity

# Cadence anomaly thresholds.
_GAP_SECONDS = 5.0          # gap without messages considered anomalous
_BURST_FACTOR = 20.0        # burst: interval < average/factor

# Physically impossible sensor values (possible perception spoofing or
# sensor failure): NaN, ±Inf, or absurd magnitudes (exponent ≥ 20).
_NAN_RE = re.compile(r"(?<![A-Za-z])nan(?![A-Za-z])", re.I)
# Only "inf"/"-inf"/"+inf" as a token (Python float repr). Without the optional group
# (inity)? so the English word "Infinity" in text fields is not flagged.
_INF_RE = re.compile(r"(?<![A-Za-z])[-+]?inf(?![A-Za-z])", re.I)
_HUGE_RE = re.compile(r"[-+]?\d*\.?\d+[eE][+]?(\d{2,})")


def _scan_impossible(text: str) -> set[str]:
    """Labels for physically impossible values found in message text."""
    out: set[str] = set()
    if _NAN_RE.search(text):
        out.add("NaN")
    if _INF_RE.search(text):
        out.add("Inf")
    for m in _HUGE_RE.finditer(text):
        try:
            if int(m.group(1)) >= 20:
                out.add("extreme magnitude (exp≥20)")
                break
        except ValueError:
            continue
    return out


def _finding(title: str, severity: Severity, description: str, evidence: str = "") -> dict:
    return {"title": title, "severity": severity.value, "description": description, "evidence": evidence}


def _topic_statistics(by_topic: Dict[str, List[float]], type_by_topic: Dict[str, str]):
    """Compute topic frequencies and cadence in deterministic topic order."""
    topics: List[dict] = []
    anomalies: List[dict] = []
    for topic, ts in sorted(by_topic.items()):
        ts.sort()
        count = len(ts)
        tspan = (ts[-1] - ts[0]) if count >= 2 else 0.0
        hz = round(count / tspan, 2) if tspan > 0 else 0.0
        topics.append({"name": topic, "type": type_by_topic.get(topic, ""), "count": count, "hz": hz})
        anomalies.extend(_cadence_anomalies(topic, ts, tspan))
    return topics, anomalies


def _cadence_anomalies(topic: str, ts: List[float], tspan: float) -> List[dict]:
    count = len(ts)
    if count < 3 or not tspan > 0:
        return []
    anomalies: List[dict] = []
    gaps = [ts[i + 1] - ts[i] for i in range(count - 1)]
    mean = tspan / (count - 1)
    big = [g for g in gaps if g >= _GAP_SECONDS and g > mean * 3]
    if big:
        anomalies.append({"topic": topic, "kind": "gap",
                          "detail": f"{len(big)} gap(s) ≥ {_GAP_SECONDS}s (max {round(max(big),1)}s)"})
    bursts = [g for g in gaps if mean > 0 and g < mean / _BURST_FACTOR]
    if len(bursts) > count * 0.1:
        anomalies.append({"topic": topic, "kind": "burst",
                          "detail": f"bursts detected ({len(bursts)} very short intervals)"})
    return anomalies


def _highest_severity(findings: List[dict]) -> Severity:
    sev_rank = {Severity.INFO: 0, Severity.LOW: 1, Severity.MEDIUM: 2, Severity.HIGH: 3, Severity.CRITICAL: 4}
    worst = Severity.INFO
    for f in findings:
        s = Severity(f["severity"])
        if sev_rank[s] > sev_rank[worst]:
            worst = s
    return worst


def _format_findings(
    secret_hits: Dict[str, dict], anomalies: List[dict],
    impossible_by_topic: Dict[str, set], max_secret_examples: int,
) -> List[dict]:
    """Keep the original report order and evidence formatting."""
    findings: List[dict] = []
    for label, hit in secret_hits.items():
        findings.append(_finding(
            f"Sensitive data in bag messages: {label}", hit["severity"],
            "The rosbag content includes data that appears sensitive (exfiltrated telemetry "
            "that traveled in cleartext on the bus). Anyone who obtains the bag can read them without attacking the robot.",
            evidence=", ".join(hit["examples"][:max_secret_examples]),
        ))
    for a in anomalies:
        findings.append(_finding(
            f"Cadence anomaly on {a['topic']} ({a['kind']})", Severity.LOW,
            "Irregular publishing pattern: may indicate message loss, a node that went down "
            "during recording, or stream manipulation.", evidence=a["detail"],
        ))
    # Physically impossible sensor values → possible perception spoofing.
    for topic, labels in sorted(impossible_by_topic.items()):
        findings.append(_finding(
            f"Physically impossible values on {topic}", Severity.MEDIUM,
            "The topic contains values a real sensor cannot produce (NaN, ±Inf, or extreme magnitude). "
            "This may indicate perception spoofing (injection of false data on the bus), data corruption, or a "
            "faulty sensor. In localization/navigation, such values destabilize the system.",
            evidence=", ".join(sorted(labels)),
        ))
    return findings


def summarize(records: Sequence[dict], *, max_secret_examples: int = 5) -> dict:
    """Summarize bag records. Return a JSON-serializable dict.

    records: chronologically ordered sequence of
    {"topic": str, "type": str, "t": float, "text": str|None}. Records are
    sorted internally by `t` per topic if necessary."""
    by_topic: Dict[str, List[float]] = {}
    type_by_topic: Dict[str, str] = {}
    secret_hits: Dict[str, dict] = {}   # label -> {severity, examples[]}
    impossible_by_topic: Dict[str, set] = {}  # topic -> {labels for impossible values}
    n = 0

    for r in records:
        topic = r.get("topic") or "?"
        by_topic.setdefault(topic, []).append(float(r.get("t") or 0.0))
        if r.get("type"):
            type_by_topic[topic] = r["type"]
        n += 1
        text = r.get("text")
        if text:
            for label, severity, examples in scan_text_secrets(text, max_examples=max_secret_examples):
                hit = secret_hits.setdefault(label, {"severity": severity, "examples": []})
                for ex in examples:
                    if ex not in hit["examples"] and len(hit["examples"]) < max_secret_examples:
                        hit["examples"].append(ex)
            imp = _scan_impossible(text)
            if imp:
                impossible_by_topic.setdefault(topic, set()).update(imp)

    # Global time span.
    all_t = [t for ts in by_topic.values() for t in ts]
    span = (max(all_t) - min(all_t)) if len(all_t) >= 2 else 0.0

    topics, anomalies = _topic_statistics(by_topic, type_by_topic)

    findings = _format_findings(secret_hits, anomalies, impossible_by_topic, max_secret_examples)
    worst = _highest_severity(findings)

    return {
        "message_count": n,
        "duration_seconds": round(span, 2),
        "topics": topics,
        "anomalies": anomalies,
        "findings": findings,
        "severity": worst.value,
        "summary": (
            f"{n} messages across {len(topics)} topics ({round(span,1)}s). "
            f"{len([f for f in findings if 'sensitive' in f['title']])} sensitive data finding(s), "
            f"{len(anomalies)} cadence anomaly/ies."
        ),
    }
