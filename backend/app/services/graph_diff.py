"""Diff graph snapshots captured before and after a module.

Compare two `SnapshotCapture` snapshots (nodes, typed topics, services) and
return what was added, removed, or changed. The graph-diff endpoint uses this
to render the graph (green=added, red=removed, yellow=modified).
"""
from __future__ import annotations


def _topic_map(snap: dict) -> dict:
    return {t["name"]: t.get("type", "") for t in (snap.get("topics") or [])}


def diff(before: dict, after: dict) -> dict:
    before = before or {}
    after = after or {}
    nb, na = set(before.get("nodes") or []), set(after.get("nodes") or [])
    sb, sa = set(before.get("services") or []), set(after.get("services") or [])
    tb, ta = _topic_map(before), _topic_map(after)

    # "Modified" topics: same name, different type.
    topics_modified = sorted(
        t for t in (set(tb) & set(ta)) if tb[t] != ta[t] and tb[t] and ta[t]
    )
    return {
        "nodes_added": sorted(na - nb),
        "nodes_removed": sorted(nb - na),
        "topics_added": sorted(set(ta) - set(tb)),
        "topics_removed": sorted(set(tb) - set(ta)),
        "topics_modified": topics_modified,
        "services_added": sorted(sa - sb),
        "services_removed": sorted(sb - sa),
        "counts": {
            "nodes": {"before": len(nb), "after": len(na)},
            "topics": {"before": len(tb), "after": len(ta)},
            "services": {"before": len(sb), "after": len(sa)},
        },
    }
