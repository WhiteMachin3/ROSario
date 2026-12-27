"""ros1_credential_sniff: passive Scapy sniffer for TCPROS traffic.

Unlike ros1_topic_listen (which explicitly subscribes through the ROS API) and
ros1_traffic_capture (which connects to a publisher over a socket), this module
generates no traffic and does not interact with the master. It only listens on
the wire and applies regular expressions to TCP payloads.

Fully stealthy: it does not even query the rosmaster.

Strategy:
  1. Run scapy.sniff(filter="tcp", ...) on the interface.
  2. Detect TCPROS by length-prefixed payloads with ASCII headers such as
     "callerid=", "topic=", "type=", and "md5sum=".
  3. Apply credential/token patterns to all TCP payloads.
  4. Associate matches with (src_ip, dst_ip, dst_port) and return findings.

Does not depend on the `rostopic` binary or installed message types; it analyzes
raw bytes. Works against any TCPROS communication (rosmaster XML-RPC on 11311
and TCPROS publishers on high ports)."""
from __future__ import annotations

import json
import re
from collections import defaultdict

from rosario_contracts import AttackModule, AuditReportSchema, Finding, ProgressTicker, Severity, TargetParams, resolve_sniff_interface

# Same patterns as ros1_topic_listen for consistency across modules.
# Sorted by descending severity — the first match sets the finding severity.
#
# Note: does NOT include a "private IP" pattern — TCPROS headers contain
# `callerid=`/IP in plaintext as a NORMAL part of the protocol (that is how
# the connection header, not a leak). Marking this as a finding of severity
# MEDIUM fired on every observed TCPROS connection, with no actual indication of
# exposed secret — pure noise, removed instead of downgraded to INFO because
# it adds nothing beyond the aggregate finding "unauthenticated TCPROS traffic"
# (see below) says more clearly.
_SENSITIVE_PATTERNS: list[tuple[str, re.Pattern, Severity]] = [
    ("API key / token",      re.compile(rb"(?i)(api[_-]?key|token|secret|jwt|bearer)\s*[=:]\s*\S+"),
     Severity.CRITICAL),
    ("Password",           re.compile(rb"(?i)(pass(word)?|pwd|clave)\s*[=:]\s*\S+"),
     Severity.CRITICAL),
    ("SSH key path",         re.compile(rb"(?:/[a-zA-Z0-9_\-./]+)?\.ssh/(id_rsa|id_ecdsa|id_ed25519)\b"),
     Severity.HIGH),
    ("Hash bcrypt/SHA",      re.compile(rb"\$2[abxy]\$\d{2}\$[./0-9A-Za-z]{53}|[a-fA-F0-9]{64}"),
     Severity.HIGH),
]

# TCPROS markers — their presence indicates the TCP flow is ROS 1.
# TCPROS spec: each connection begins with a connection header serialized as
# a list of "key=value\n" preceded by a 4-byte length prefix.
_TCPROS_MARKERS = (b"callerid=", b"topic=", b"md5sum=", b"type=", b"tcp_nodelay=")


def _matches_tcpros(payload: bytes) -> bool:
    """Does this payload look like a TCPROS connection header?"""
    if len(payload) < 8:
        return False
    # Look for at least two distinct markers in the first 512 bytes
    head = payload[:512]
    return sum(1 for m in _TCPROS_MARKERS if m in head) >= 2


class ROS1CredentialSniffModule(AttackModule):
    MODULE_NAME = "ros1_credential_sniff"
    ROS_VERSION = "1"
    PHASE = "recon"
    DEFAULT_DURATION = 60
    DESCRIPTION = (
        "Passive Scapy sniffer for TCPROS traffic. Applies regex patterns for "
        "credentials/tokens/paths in payloads without needing the binary "
        "rostopic or querying the master. Completely stealthy."
    )
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = ["interface", "duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        try:
            from scapy.all import sniff, TCP, IP, Raw
        except ImportError as e:
            return AuditReportSchema(
                session_id=params.audit_session_id, module_name=self.MODULE_NAME,
                severity=Severity.INFO, summary="Scapy is unavailable on the worker",
                findings=[], success=False, error_message=str(e),
            )

        duration = min(max(params.duration_seconds, 5), 300)
        iface = resolve_sniff_interface(params.target_ip, params.interface)
        self.log.info(
            f"Starting credential sniff on {iface} for {duration}s "
            "(fully passive mode — does not contact the master)"
        )

        # Aggregated results
        tcpros_flows: set[tuple[str, str, int]] = set()
        # Hits: list of (pattern_name, severity, src→dst, snippet)
        hits: list[dict] = []
        # Cap defensivo
        CAP_HITS = 200
        bytes_seen = {"n": 0}

        def _on_pkt(pkt):
            if not (pkt.haslayer(TCP) and pkt.haslayer(Raw) and pkt.haslayer(IP)):
                return
            payload: bytes = bytes(pkt[Raw].load)
            if not payload:
                return
            bytes_seen["n"] += len(payload)

            src = pkt[IP].src
            dst = pkt[IP].dst
            dport = int(pkt[TCP].dport)

            if _matches_tcpros(payload):
                tcpros_flows.add((src, dst, dport))

            if len(hits) >= CAP_HITS:
                return

            # Apply all patterns — a payload may match several.
            for name, regex, sev in _SENSITIVE_PATTERNS:
                m = regex.search(payload)
                if m:
                    snippet = m.group(0)
                    # Truncate and sanitize the snippet for the report
                    try:
                        snippet_str = snippet.decode("utf-8", errors="replace")[:80]
                    except Exception:
                        snippet_str = repr(snippet)[:80]
                    hits.append({
                        "pattern": name,
                        "severity": sev.value,
                        "src": src, "dst": dst, "dport": dport,
                        "snippet": snippet_str,
                    })
                    if len(hits) >= CAP_HITS:
                        return

        try:
            with ProgressTicker(self.log, duration, stage="sniffing TCPROS"):
                sniff(
                    iface=iface,
                    filter="tcp",
                    prn=_on_pkt,
                    timeout=duration,
                    store=False,
                )
        except PermissionError:
            return AuditReportSchema(
                session_id=params.audit_session_id, module_name=self.MODULE_NAME,
                severity=Severity.INFO,
                summary="Capture permission denied (NET_RAW). Check cap_add in docker-compose.",
                findings=[], success=False, error_message="PermissionError",
            )
        except Exception as e:
            self.log.error(f"Sniff failed: {type(e).__name__}: {e}")
            return AuditReportSchema(
                session_id=params.audit_session_id, module_name=self.MODULE_NAME,
                severity=Severity.INFO, summary=f"Sniffer failed: {type(e).__name__}",
                findings=[], success=False, error_message=str(e),
            )

        # Group by (pattern, dst_port) to avoid flooding the user with one finding per hit
        by_pattern: dict[tuple[str, int], list[dict]] = defaultdict(list)
        for h in hits:
            by_pattern[(h["pattern"], h["dport"])].append(h)

        findings: list[Finding] = []
        sev_order = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]
        overall = Severity.INFO

        for (pattern, dport), group in by_pattern.items():
            sev = Severity(group[0]["severity"])
            if sev_order.index(sev) > sev_order.index(overall):
                overall = sev
            sample = list({(g["src"], g["snippet"]) for g in group})[:5]
            evidence = "; ".join(f"{s} → {snip}" for s, snip in sample)
            findings.append(Finding(
                title=f"{pattern} exposed in TCPROS traffic (port {dport}) — {len(group)} hits",
                description=(
                    f"Pattern detected '{pattern}' in {len(group)} TCP payloads from port {dport}. "
                    "TCPROS traffic is unencrypted, so any attacker with "
                    "network access can extract credentials and sensitive data from the wire."
                ),
                evidence=evidence,
                severity=sev,
            ))

        if tcpros_flows and not findings:
            findings.append(Finding(
                title=f"Unauthenticated TCPROS traffic — {len(tcpros_flows)} flows observed",
                description=(
                    "TCPROS connections observed (callerid/topic/md5sum headers in plaintext). "
                    "The protocol provides no authentication or encryption: any network participant "
                    "can read content. No credentials were detected during the capture "
                    "window, but the structural risk remains."
                ),
                evidence=", ".join(f"{s}→{d}:{p}" for s, d, p in list(tcpros_flows)[:5]),
                severity=Severity.MEDIUM,
            ))
            overall = Severity.MEDIUM

        if not findings:
            findings.append(Finding(
                title=f"No TCPROS traffic or credentials on '{iface}' ({duration}s)",
                description=(
                    "The sniff observed no connections with TCPROS headers or sensitive "
                    "patterns. Possible causes: encapsulated traffic, incorrect interface, "
                    "robot was inactive during the capture window."
                ),
                evidence=f"interface={iface}, duration={duration}s, bytes_seen={bytes_seen['n']}",
                severity=Severity.INFO,
            ))

        raw = {
            "interface": iface,
            "duration_seconds": duration,
            "bytes_seen": bytes_seen["n"],
            "tcpros_flows": [f"{s}→{d}:{p}" for s, d, p in list(tcpros_flows)[:50]],
            "hits_total": len(hits),
            "hits_by_pattern": {f"{p}:{port}": len(g) for (p, port), g in by_pattern.items()},
            "samples": hits[:50],
        }

        return AuditReportSchema(
            session_id=params.audit_session_id, module_name=self.MODULE_NAME,
            severity=overall,
            summary=(
                f"Credential sniff: {len(tcpros_flows)} flujos TCPROS, "
                f"{len(hits)} sensitive pattern hits."
            ),
            findings=findings,
            raw_output=json.dumps(raw, indent=2),
            success=True,
        )
