"""Utilities shared by routers and schemas."""
from __future__ import annotations

import re
from typing import Any, Optional

# C0 control characters that are NOT valid in JSON strings and that
# no strict parser accepts without escaping (\x00-\x08, \x0b, \x0c, \x0e-\x1f).
# Conservamos tab (\x09), newline (\x0a) y carriage return (\x0d).
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def sanitize_text(s: Optional[str]) -> Optional[str]:
    """Remove problematic C0 control characters from a string.

    Worker modules may store `str(msg)` from ROS messages containing binary
    bytes (sensor_msgs, etc.) in `raw_output` or `graph_json`. Although
    `json.dumps` escapes them correctly, some client parsers (jq, Python
    `json.loads` with strict=True) reject them. Sanitizing at the boundary
    ensures clean output for all consumers.
    """
    if s is None:
        return None
    return _CTRL_RE.sub("", s)


def sanitize_json_value(v: Any) -> Any:
    """Recursively traverse dict/list/str and remove control characters."""
    if isinstance(v, str):
        return sanitize_text(v)
    if isinstance(v, dict):
        return {k: sanitize_json_value(val) for k, val in v.items()}
    if isinstance(v, list):
        return [sanitize_json_value(x) for x in v]
    return v
