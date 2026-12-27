"""Audit chaining: use reconnaissance results to suggest logical next steps with
parameters already filled in.

This does not execute anything; it turns the scanner into a guided kill chain.
Each proposal is a ``{module_name, params, reason, severity}`` dict displayed by
the frontend under "Next steps", with a *Launch* button that pre-fills
AuditLauncher. A human always takes the final action, consistent with the N≥2
physical-risk confirmation.

Domain knowledge (which ROS entities enable which techniques) lives in
`services/ros_knowledge.py` and is shared with the kill-chain graph. This module
handles presentation only: graph classification, technique instantiation,
deduplication, and impact ranking."""
from __future__ import annotations

from typing import Any, Dict, List

from app.services import ros_knowledge as rk


class Suggestion(dict):
    """Attack suggestion. Dict can be serialized directly to JSON."""

    def __init__(self, module_name: str, params: Dict[str, Any], reason: str,
                 severity: str = "high", priority: int = 50, reason_key: str = "", reason_entity: str = ""):
        super().__init__(
            module_name=module_name,
            params={k: v for k, v in params.items() if v not in (None, "")},
            reason=reason,
            reason_key=reason_key,
            reason_entity=reason_entity,
            severity=severity,
            priority=priority,
        )


def _instantiate(tech: rk.Technique, ros_version: str, *, entity_label: str,
                 topic: dict | None = None, service: dict | None = None) -> Suggestion:
    """Build a Suggestion from a technique and its matching entity."""
    params: Dict[str, Any] = dict(tech.extra_params)
    if tech.inject == "topic" and topic is not None:
        params["topic"] = topic.get("name")
        mtype = topic.get("type")
        params["message_type"] = mtype if mtype and mtype != "unknown" else tech.default_type
    elif tech.inject == "service" and service is not None:
        params["service_name"] = service.get("name")
        params["service_type"] = service.get("type") or ""
    return Suggestion(
        rk.module_for(tech, ros_version),
        params,
        tech.reason.format(entity=entity_label),
        severity=tech.severity,
        priority=tech.priority,
        reason_key=tech.reason_key,
        reason_entity=entity_label,
    )


def _needs_sros2_wire_check(findings: List[Dict[str, Any]]) -> bool:
    """Suggest the wire probe only after an inconclusive secure_probe signal.

    A generic text search for words such as "SROS2" also matched negative
    findings (including a verified protected domain), which recommended the
    bypass again after it had already found no unauthenticated access.
    """
    titles = [(f.get("title") or "").lower() for f in (findings or [])]
    has_unverified_signal = any(
        "nodos ros 2 descubribles sin credenciales" in title for title in titles
    )
    has_wire_result = any(
        title.startswith((
            "unauthenticated participation detected in domain",
            "sin acceso no autenticado observado en domain",
        ))
        for title in titles
    )
    return has_unverified_signal and not has_wire_result


# Limit suggestions to avoid overwhelming users; keep the highest-priority ones.
_MAX_SUGGESTIONS = 6


def suggest(ros_version: str, graph: Dict[str, Any], findings: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Evaluate the discovered graph against the knowledge base and return suggestions
    ordered by impact, deduplicated, and capped."""
    v = ros_version if ros_version in ("1", "2") else "2"
    topics = [t for t in (graph.get("topics") or []) if t.get("name")]
    services = [s for s in (graph.get("services") or []) if s.get("name")]
    actions = [a for a in (graph.get("actions") or []) if a.get("name")]
    raw: List[Suggestion] = []

    # Topics → techniques for their category.
    for t in topics:
        cat = rk.classify_topic(t["name"], t.get("type") or "")
        for tech in rk.TECHNIQUES.get(cat or "", []):
            raw.append(_instantiate(tech, v, entity_label=t["name"], topic=t))

    # Services → techniques. For generic SERVICE, use only the first to avoid noise.
    service_emitted = False
    for s in services:
        cat = rk.classify_service(s["name"])
        if not cat:
            continue
        if cat == rk.SERVICE:
            if service_emitted:
                continue
            service_emitted = True
        label = rk.lifecycle_node_of(s["name"]) if cat == rk.LIFECYCLE else s["name"]
        for tech in rk.TECHNIQUES.get(cat, []):
            raw.append(_instantiate(tech, v, entity_label=label, service=s))

    # Navigation actions.
    for a in actions:
        if rk.is_nav(a["name"]):
            for tech in rk.TECHNIQUES.get(rk.NAVIGATION, []):
                raw.append(_instantiate(tech, v, entity_label=a["name"]))

    # A positive node-list signal is inconclusive because discovery is domain
    # wide; propose the wire test to verify it. Do not infer absence/presence
    # from arbitrary SROS2 wording in a finding.
    if v == "2" and _needs_sros2_wire_check(findings):
        raw.append(Suggestion(
            "ros2_sros2_bypass", {},
            "Unauthenticated discovery signal: verify domain participation on the wire.",
            severity="high", priority=60, reason_key="suggestionSros2Wire",
        ))

    # Deduplicate by (module, topic/service) and cap by priority.
    seen = set()
    deduped: List[Suggestion] = []
    for s in sorted(raw, key=lambda x: x["priority"], reverse=True):
        p = s["params"]
        key = (s["module_name"], p.get("topic") or p.get("service_name") or "")
        if key in seen:
            continue
        seen.add(key)
        deduped.append(s)

    out = deduped[:_MAX_SUGGESTIONS]
    for s in out:
        s.pop("priority", None)
    return out
