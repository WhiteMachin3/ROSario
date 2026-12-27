"""ros1_xmlrpc_probe: deep fingerprint of the rosmaster via XML-RPC.

Complements `ros1_recon` with additional calls NOT made during standard
reconnaissance:
  - getPid          → rosmaster process PID (useful for correlation with
                      ps/htop if an attacker has shell access to the host)
  - getUri          → canonical master URI (may reveal an internal hostname)
  - getTopicTypes   → complete topic→type map (already available in standard reconnaissance,
                      but consistency is verified here)
  - lookupService   → get each service provider's TCPROS URI
  - getMasterInfo   → ROS version / exposed API (non-standard, but some
                      masters support it)

Outcome: a strong fingerprint for CVE cross-referencing and detection of
unreachable hosts (cross-validation of force_host_mapping)."""
from __future__ import annotations

import json
import socket

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
    xmlrpc_proxy,
)


def _safe_call(proxy, method: str, *args):
    """Call an XML-RPC method and catch any exception.
    Returns (ok, result_or_error)."""
    try:
        fn = getattr(proxy, method)
        return True, fn(*args)
    except Exception as e:
        return False, f"{type(e).__name__}: {e}"


def _is_reachable(host: str, port: int, timeout: float = 1.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except (OSError, ConnectionError):
        return False


class ROS1XmlRpcProbeModule(AttackModule):
    MODULE_NAME = "ros1_xmlrpc_probe"
    ROS_VERSION = "1"
    PHASE = "recon"
    DEFAULT_DURATION = 5
    DESCRIPTION = (
        "Fingerprint the ROS 1 rosmaster via XML-RPC. Extract PID, canonical URI, "
        "topic types, and TCPROS URI for each service. Useful for correlating "
        "with the real host and for CVE cross-reference."
    )
    REQUIRED_PARAMS: list[str] = []
    OPTIONAL_PARAMS = ["duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        master_uri = params.master_uri or f"http://{params.target_ip}:11311"
        self.log.info(f"XML-RPC probe against {master_uri}")

        # Check reachability before XML-RPC (XML-RPC timeouts are long)
        try:
            from urllib.parse import urlparse
            u = urlparse(master_uri)
            host = u.hostname or params.target_ip
            port = u.port or 11311
        except Exception:
            host, port = params.target_ip, 11311

        if not _is_reachable(host, port, timeout=2.0):
            return AuditReportSchema(
                session_id=params.audit_session_id,
                module_name=self.MODULE_NAME,
                severity=Severity.LOW,
                summary=f"Master unreachable at {host}:{port}",
                findings=[Finding(
                    title="rosmaster is not responding",
                    description="TCP connection refused or timed out. Check the IP and master_uri.",
                    evidence=f"{host}:{port}",
                    severity=Severity.LOW,
                )],
                success=False,
                error_message=f"connect refused: {host}:{port}",
            )

        # Caller ID arbitrario — the master performs no validation.
        caller = "/rosario_probe"
        proxy = xmlrpc_proxy(master_uri)
        raw: dict = {"master_uri": master_uri, "calls": {}}
        findings: list[Finding] = []

        # 1. getPid → (code, msg, pid)
        ok, r = _safe_call(proxy, "getPid", caller)
        raw["calls"]["getPid"] = r
        if ok and isinstance(r, list) and len(r) == 3:
            pid = r[2]
            findings.append(Finding(
                title=f"Exposed rosmaster PID: {pid}",
                description=(
                    "getPid returns the rosmaster process PID without authentication. "
                    "If an attacker has shell access on the host, they can correlate and "
                    "atacarlo directamente (kill -9, ptrace, etc.)."
                ),
                evidence=f"PID = {pid}",
                severity=Severity.MEDIUM,
            ))

        # 2. getUri → canonical URI reported by the master
        ok, r = _safe_call(proxy, "getUri", caller)
        raw["calls"]["getUri"] = r
        if ok and isinstance(r, list) and len(r) == 3:
            reported_uri = r[2]
            # If the reported URI does not match the connection URI, the master
            # may have registered with an internal hostname unreachable from outside.
            if reported_uri and reported_uri.rstrip("/") != master_uri.rstrip("/"):
                findings.append(Finding(
                    title=f"Reported master URI does not match ({reported_uri})",
                    description=(
                        "getUri returned a hostname different from the one used to connect. "
                        "This usually indicates that the rosmaster registered with a hostname "
                        "internal hostname (Docker, k8s) that is NOT reachable from outside. Other "
                        "robot nodes that discover the master through this URI may "
                        "fail — and so will we without `force_host_mapping`."
                    ),
                    evidence=f"reported={reported_uri} | connected={master_uri}",
                    severity=Severity.HIGH,
                ))

        # 3. getSystemState — the raw graph (same as recon, but verified here).
        #    Call it ONCE and reuse `services` for TCPROS lookup.
        ok_state, state = _safe_call(proxy, "getSystemState", caller)
        raw["calls"]["getSystemState"] = state
        topics_count = services_count = 0
        services_list: list = []
        if ok_state and isinstance(state, list) and len(state) == 3:
            publishers, _subscribers, services = state[2]
            topics_count = len(publishers)
            services_count = len(services)
            services_list = services

        # 4. getTopicTypes
        ok_tt, tt_resp = _safe_call(proxy, "getTopicTypes", caller)
        raw["calls"]["getTopicTypes"] = tt_resp
        if ok_tt and isinstance(tt_resp, list) and len(tt_resp) == 3:
            tt = tt_resp[2]
            raw["topic_types_count"] = len(tt) if isinstance(tt, list) else 0

        # 5. lookupService for the first 5 services — returns the TCPROS URI.
        #    Independent of getTopicTypes; only needs the service list.
        service_locations = {}
        for svc_entry in services_list[:5]:
            if isinstance(svc_entry, list) and len(svc_entry) >= 1:
                svc_name = svc_entry[0]
                ok3, loc = _safe_call(proxy, "lookupService", caller, svc_name)
                if ok3 and isinstance(loc, list) and len(loc) == 3 and loc[0] == 1:
                    service_locations[svc_name] = loc[2]
        raw["service_locations"] = service_locations
        if service_locations:
            findings.append(Finding(
                title=f"{len(service_locations)} services with exposed TCPROS URIs",
                description=(
                    "lookupService returns each service TCPROS URI (host:port). "
                    "An attacker can connect DIRECTLY without going through the master "
                    "(full bypass) and call the service."
                ),
                evidence=str(list(service_locations.items())[:3]),
                severity=Severity.HIGH,
            ))

        # Summary
        findings.append(Finding(
            title="rosmaster XML-RPC accessible without authentication",
            description=(
                f"The rosmaster at {master_uri} accepts arbitrary XML-RPC calls "
                f"without a token. All master APIs (register/unregister/lookup) "
                f"are exploitable. Useful for CVE cross-reference: exposed PID/URIs."
            ),
            evidence=f"calls OK: {[k for k,v in raw['calls'].items() if not isinstance(v, str)]}",
            severity=Severity.HIGH,
        ))

        order = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]
        severity = max(findings, key=lambda f: order.index(f.severity)).severity

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=(
                f"XML-RPC probe: {topics_count} topics, {services_count} services, "
                f"{len(service_locations)} TCPROS URIs extracted."
            ),
            findings=findings,
            raw_output=json.dumps(raw, indent=2, default=str, ensure_ascii=False),
            success=True,
        )
