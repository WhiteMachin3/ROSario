"""Shared logic for ROS 1 / ROS 2 module pairs.

inject/param_dump/tf_poison/... modules are counterparts. They differ only in
client library (rospy vs. rclpy) but repeat validation, progress-aware publish
loops, effect-based severity decisions, and secret-detection heuristics. This
module contains the **ROS-agnostic** logic (testable without rospy/rclpy); each
worker acts as an adapter to its API.

Everything here is pure and has no ROS dependencies; it imports only from the
shared contracts package."""
from __future__ import annotations

import re
import time
from typing import Callable, List, Optional, Sequence, Tuple

from .schemas import AuditReportSchema, Finding, Severity


def is_audit_tool_node(name: str) -> bool:
    """Whether a ROS graph name belongs to ROS CLI/ROSario inspection tools.

    ROS CLI starts persistent `_ros2cli_daemon_*` nodes in each domain it
    touches. Counting them as target nodes creates false positives in domain
    posture and cross-domain discovery audits. ROSario's own probes are also
    excluded from target evidence.
    """
    leaf = name.rstrip("/").rsplit("/", 1)[-1].lower()
    return leaf.startswith(("_ros2cli_daemon", "rosario_"))

# ── Passive sniffing interface resolution ───────────────────────────────────────


def resolve_sniff_interface(target_ip: Optional[str], requested: Optional[str]) -> str:
    """Resolve the network interface to use for passive sniffing (Scapy).

    If the operator explicitly specifies an interface, use it as-is. Otherwise,
    resolve it through the OS route table to `target_ip` (same mechanism as
    `detect_outbound_ip` in base.py), not through a hard-coded "eth0" or the
    "any" pseudo-device. In this deployment (`network_mode: host`), "any" points
    to all physical host interfaces rather than the target's network, and this
    Scapy build (without libpcap bindings, using pure AF_PACKET) does not support
    it as "all interfaces"; it raises `ValueError: Interface 'any' not found`.
    Route resolution avoids relying on a particular network topology."""
    if requested:
        return requested
    if target_ip:
        try:
            from scapy.all import conf
            iface, _, _ = conf.route.route(target_ip)
            if iface:
                return iface
        except Exception:
            pass
    return "eth0"


# ── ROS name validation (node/service/topic/param/action) ───────────
#
# Several modules interpolate these values directly into `bash -c "... {name}
# ..."` to call the `ros2`/`ros1` CLI. Without validation, a name containing
# `; command #` would be direct shell injection into the worker process (which
# runs in network_mode: host with NET_ADMIN/NET_RAW — RCE with network access
# host). A valid ROS name uses ASCII alphanumeric characters plus / _ ~ -; any
# anything else is rejected BEFORE building the command.
ROS_NAME_RE = re.compile(r"^[A-Za-z0-9_/~-]+$")


def validate_ros_name(name: Optional[str], label: str = "name") -> None:
    """Validate a ROS name (node/service/topic/param/action). Raise ValueError if
    empty or not matched by ROS_NAME_RE. Call this BEFORE passing `name` to any
    subprocess or `bash -c` invocation."""
    if not name or not ROS_NAME_RE.match(name):
        raise ValueError(f"{label} is invalid: {name!r}")


# ── Message type validation ────────────────────────────────────────────

_NAME = r"[a-zA-Z_][a-zA-Z0-9_]*"


def validate_message_type(message_type: Optional[str], *, allow_msg_infix: bool = False) -> None:
    """Validate 'pkg/Type' (ROS 1) or 'pkg/msg/Type' (ROS 2, with allow_msg_infix).

    Called BEFORE resolving the class so an arbitrary package name is not built
    from unsanitized input. Raise ValueError if it does not match.
    """
    if not message_type:
        raise ValueError("Required parameter 'message_type' (e.g. geometry_msgs/Twist)")
    pattern = rf"^{_NAME}(/msg)?/{_NAME}$" if allow_msg_infix else rf"^{_NAME}/{_NAME}$"
    if not re.match(pattern, message_type):
        expected = "'pkg/Type' o 'pkg/msg/Type'" if allow_msg_infix else "'pkg/Type' (ej: geometry_msgs/Twist)"
        raise ValueError(f"message_type is invalid: {message_type!r}. Expected format {expected}")


# ── Progress-aware publish loop ────────────────────────────────────────

def run_publish_loop(
    log,
    duration_seconds: float,
    publish_once: Callable[[], None],
    subscriber_count: Callable[[], int],
    *,
    is_alive: Optional[Callable[[], bool]] = None,
    interval: float = 0.5,
    label: str = "inyectando",
) -> Tuple[int, int]:
    """Publish in a loop for `duration_seconds`, measuring subscriber counts.

    Return (messages_sent, max_observed_subscribers). The maximum subscriber
    count confirms an observable effect: publishing without connections proves
    that a topic is writable, not that it has impact. Emit progress about every
    10%.

    `publish_once`/`subscriber_count`/`is_alive` are ROS adapters provided by
    the worker (rospy or rclpy); this module imports no ROS libraries."""
    count = 0
    max_subs = 0
    start = time.time()
    end_time = start + duration_seconds
    last_pct = -10
    while time.time() < end_time and (is_alive is None or is_alive()):
        publish_once()
        count += 1
        max_subs = max(max_subs, subscriber_count())
        log.info(f"Message #{count} published")
        time.sleep(interval)
        elapsed = time.time() - start
        pct = int(100 * elapsed / max(duration_seconds, 1))
        if pct - last_pct >= 10:
            log.progress(elapsed / max(duration_seconds, 1), f"{label} · {count} msgs ({max_subs} subs)")
            last_pct = pct
    log.progress(1.0, "finished")
    return count, max_subs


def build_inject_result(
    *,
    module_name: str,
    session_id: str,
    topic: str,
    message_type: str,
    message_payload,
    count: int,
    max_subs: int,
    critical_topics,
    suppress_results: Optional[dict] = None,
) -> AuditReportSchema:
    """Build a report for an injection module from the measured effect.

    A matched reader shows that a subscriber is visible, not that it processed
    the payload. Seeing no readers also does not prove that the remote node
    rejects publications. Shared report logic for ROS 1 and ROS 2.

    Optional `suppress_results`: nodes silenced through suppress_legit_publisher
    before injection (see publisher_suppress). Record these in finding/raw_output
    so it is clear whether the malicious payload was the only visible publisher."""
    subscriber_discovered = max_subs > 0
    suppressed_ok = [n for n, r in (suppress_results or {}).items() if r == "ok"]
    suppress_note = f" Legitimate publisher(s) silenced before injection: {', '.join(suppressed_ok)}." if suppressed_ok else ""
    if subscriber_discovered:
        # ROS graph/transport matching proves a reader is reachable, not that
        # it processed the payload or produced a physical effect.
        severity = Severity.HIGH
        title = f"Published to topic with subscriber detected on {topic} (effect unverified)"
        description = (
            f"Published {count} messages of type {message_type} on {topic} "
            f"without authentication and detected {max_subs} connected subscriber(s). "
            f"This does not confirm delivery, processing, or physical change.{suppress_note}"
        )
    else:
        severity = Severity.LOW
        title = f"No subscribers detected on {topic}"
        description = (
            f"Attempted to publish {count} messages on {topic}, but no "
            "subscriber was observed during the window. This does not show that a remote node accepts the messages."
        )

    finding = Finding(
        title=title,
        description=description,
        evidence=f"Payload: {message_payload}\nMessages sent: {count}\nMax subscribers: {max_subs}",
        severity=severity,
        confidence="likely" if subscriber_discovered else "potential",
    )
    summary = (
        f"Injection on {topic}: {count} messages, {max_subs} subscriber(s) → "
        f"{'subscriber detected; effect not verified' if subscriber_discovered else 'no subscribers observed'}"
    )
    raw_output = None
    if suppress_results is not None:
        import json
        raw_output = json.dumps({"suppress_legit_publisher": True, "suppress_results": suppress_results}, indent=2)
    return AuditReportSchema(
        session_id=session_id,
        module_name=module_name,
        severity=severity,
        summary=summary,
        findings=[finding],
        raw_output=raw_output,
        success=True,
    )


# ── Secret-detection heuristic ────────────────────────────────────────────────────
#
# There are TWO families, depending on the shape of the scanned data (not interchangeable):
#
#   1. SENSITIVE_PATTERNS + match_sensitive — for PARAMETER name+value
#      (structured data). First-match semantics: return the most severe. Used by
#      the param_dump module.
#   2. MESSAGE_TEXT_PATTERNS + scan_text_secrets — for FREE TEXT in messages
#      decoded. Iterate-all + extract-samples semantics: a stream may
#      contain multiple secrets and should produce one finding per type. Used by
#      topic_listen (ros1/ros2) y traffic_capture.
#
# credential_sniff intentionally keeps its own bytes-safe table (omits the
# base64 pattern to avoid noise from raw wire data).

# --- Family 1: parameters (name+value) ---
# Sorted by descending severity: `match_sensitive` returns the FIRST
# pattern that matches, so the most severe must come first. In particular, URL before
# IP; otherwise, `mqtt://1.2.3.4:1883` would match the IP pattern and be
# downgraded to MEDIUM instead of the HIGH severity warranted by a scheme URL.
#
# The credential pattern matches substrings in both name and value. Without
# this structure, `/planner/replan_token_timeout=30` would trigger CRITICAL just
# because the name contains "token" despite its trivial numeric value. `_CREDENTIAL_NAME_RE`
# is checked against the name separately. Count it as a credential only if the
# NAME is suggestive AND the VALUE is non-trivial (not bool/number/empty), or if
# actual VALUE contains the suggestive substring (credential embedded in the data).
_CREDENTIAL_NAME_RE = re.compile(r"password|passwd|secret|token|api_key|apikey|credential", re.I)
# Valid octet range (0–255); without it, a firmware version such as
# "4.12.1.0" was marked MEDIUM "hardcoded IP" only because it looked like an IP.
_OCTET = r"(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])"
_IP_RE = re.compile(rf"\b{_OCTET}(?:\.{_OCTET}){{3}}\b")

SENSITIVE_PATTERNS: Sequence[Tuple[re.Pattern, "Severity", str]] = [
    (re.compile(r"(?:ssh|ftp|http|https|mqtt|amqp)://[^\s\"']+"), Severity.HIGH, "URL with possible private endpoint"),
    (_IP_RE, Severity.MEDIUM, "IP hardcodeada"),
    (re.compile(r"(?:/home/|/root/|/etc/|/var/|/opt/ros/)[^\s\"']+"), Severity.LOW, "System path"),
]


def _is_trivial_value(value: str) -> bool:
    """Return true if `value` is a bool, number, or empty; it cannot be a real credential."""
    v = value.strip().strip("'\"").lower()
    if v in ("", "true", "false", "none", "null"):
        return True
    try:
        float(v)
        return True
    except ValueError:
        return False


def match_sensitive(name: Optional[str] = None, value: Optional[str] = None, *extra_texts: Optional[str]) -> Optional[Tuple["Severity", str]]:
    """Return the first matching sensitive pattern (severity, label).

    `name`/`value` are the name and value of the inspected parameter/data. This
    lets the credential pattern require both a suggestive name and a value,
    instead of matching a standalone substring. `extra_texts` is retained for
    compatibility with callers that pass more than two free-text candidates."""
    name = name or ""
    value = value or ""
    if _CREDENTIAL_NAME_RE.search(value) or (
        _CREDENTIAL_NAME_RE.search(name) and not _is_trivial_value(value)
    ):
        return Severity.CRITICAL, "Possible credential"

    candidates: List[str] = [t for t in (name, value, *extra_texts) if t]
    for pattern, severity, label in SENSITIVE_PATTERNS:
        if any(pattern.search(t) for t in candidates):
            return severity, label
    return None


# --- Family 2: free-form message text ---
# Patterns such as "key=value" in decoded message text.
# Single shared source for ROS 1/ROS 2 topic_listen and traffic_capture, which
# would otherwise duplicate the same regular-expression set.
MESSAGE_TEXT_PATTERNS: Sequence[Tuple[str, re.Pattern, "Severity"]] = [
    # Non-capturing groups (?:...): with capturing groups, `findall` returns
    # only the group content (or an empty tuple if there are 2+ groups), not the
    # full string; the evidence shown to the operator omitted the secret
    # actual value and leaves only the keyword. With `(?:...)` the full match
    # (key=value) is what `findall` returns.
    ("API key / token",           re.compile(r"(?i)(?:api[_-]?key|token|secret|jwt)\s*[=:]\s*\S+"), Severity.CRITICAL),
    ("Password",                re.compile(r"(?i)(?:pass(?:word)?|pwd|clave)\s*[=:]\s*\S+"), Severity.CRITICAL),
    ("Internal IP address",      re.compile(r"\b(?:10|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+\b"), Severity.HIGH),
    ("Token / encoded string", re.compile(r"[A-Za-z0-9+/]{10,}={0,2}|[A-Za-z0-9_\-!@#$%^&*]{14,}"), Severity.MEDIUM),
]

_CODED_TOKEN_LABEL = "Token / encoded string"


def _has_char_variety(s: str, min_classes: int = 3) -> bool:
    """Cheap entropy filter: require a mix of at least three character classes.

    Without this, an ordinary lowercase/underscore identifier of 14+ characters
    (e.g. a TF frame_id such as `camera_color_optical_frame`) would match as a
    possible encoded token. Real tokens/base64 often mix uppercase, lowercase,
    digits, and symbols; robot identifiers do not."""
    classes = sum((
        any(c.islower() for c in s),
        any(c.isupper() for c in s),
        any(c.isdigit() for c in s),
        any(not c.isalnum() for c in s),
    ))
    return classes >= min_classes


def scan_text_secrets(text: str, *, max_examples: int = 5) -> List[Tuple[str, "Severity", List[str]]]:
    """Scan free text with MESSAGE_TEXT_PATTERNS (all matches, not first-match).

    For EACH matching pattern, return (label, severity, unique examples). This
    reproduces the heuristic formerly duplicated by topic_listen and
    traffic_capture (including `str(m)` for each match and the example cap),
    except that the "encoded string" pattern also requires character variety
    (see `_has_char_variety`) to avoid matching long ordinary identifiers."""
    out: List[Tuple[str, "Severity", List[str]]] = []
    for label, pattern, severity in MESSAGE_TEXT_PATTERNS:
        matches = [str(m) for m in pattern.findall(text)]
        if label == _CODED_TOKEN_LABEL:
            matches = [m for m in matches if _has_char_variety(m)]
        if matches:
            uniq = list(dict.fromkeys(matches))[:max_examples]
            out.append((label, severity, uniq))
    return out
