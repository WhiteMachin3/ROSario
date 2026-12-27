"""passive_traffic_audit: Scapy sniff of all target TCP/UDP traffic (not just RTPS).

Identifies non-ROS protocols used by the robot: MQTT, gRPC, HTTP, HTTPS, NTP, mDNS, DNS, SSH, Modbus, and others. Reveals attack surface beyond the ROS network, including cloud backends, IoT brokers, and remote management services.

Fully passive strategy: listens only and generates no traffic. Runs in the worker's `network_mode: host` network."""
from __future__ import annotations

import json
from collections import Counter, defaultdict

from rosario_contracts import AttackModule, AuditReportSchema, Finding, ProgressTicker, Severity, TargetParams, resolve_sniff_interface

# Destination port → known protocol mapping. Simple inference, no DPI.
_PORT_LABELS = {
    22:    ("SSH",          Severity.MEDIUM, "Remote shell access. If exposed without a key/MFA, it is HIGH risk."),
    23:    ("Telnet",        Severity.HIGH,   "Plaintext, deprecated. Any presence is a HIGH finding."),
    25:    ("SMTP",          Severity.LOW,    "Email delivery. Unusual in robots."),
    53:    ("DNS",           Severity.INFO,   "DNS queries — useful for identifying a cloud backend by name."),
    80:    ("HTTP",          Severity.MEDIUM, "Web service without TLS. If it is an HMI/API, likely an attack vector."),
    123:   ("NTP",           Severity.INFO,   "Time synchronization. Normal."),
    443:   ("HTTPS",         Severity.LOW,    "Encrypted web service."),
    502:   ("Modbus/TCP",    Severity.HIGH,   "Industrial protocol with no authentication by default. High risk."),
    1883:  ("MQTT",          Severity.HIGH,   "IoT broker. Without TLS+auth → exposed telemetry/commands."),
    5353:  ("mDNS",          Severity.INFO,   "Local discovery. Normal on a LAN."),
    8080:  ("HTTP-alt",      Severity.MEDIUM, "Alternative web service. Common for HMIs."),
    8883:  ("MQTT-TLS",      Severity.LOW,    "Encrypted MQTT."),
    9090:  ("rosbridge_ws",  Severity.CRITICAL, "WebSocket gateway → entire ROS network. CRITICAL."),
    9091:  ("rosbridge_wss", Severity.HIGH,   "WS gateway over TLS."),
    11311: ("rosmaster",     Severity.CRITICAL, "Unauthenticated ROS 1 rosmaster XML-RPC."),
    27017: ("MongoDB",       Severity.HIGH,   "Database. Without auth → telemetry exfiltration."),
    50051: ("gRPC",          Severity.MEDIUM, "Binary RPC. Common in Apex.AI / Eve Robotics stacks."),
}

# DDS RTPS ports: 7400 + 250 * domain_id. Incomplete list, but covers common cases.
def _is_rtps_port(p: int) -> bool:
    return 7400 <= p <= 7400 + 250 * 232  # domain 0..232


class PassiveTrafficAuditModule(AttackModule):
    MODULE_NAME = "passive_traffic_audit"
    ROS_VERSION = "any"
    REQUIRES_ROS = False
    PHASE = "recon"
    DEFAULT_DURATION = 20
    DESCRIPTION = (
        "Passively sniff ALL TCP/UDP traffic from the target (not just RTPS). "
        "Identifies non-ROS protocols (MQTT, gRPC, HTTP, NTP, Modbus, mDNS, "
        "SSH, MongoDB...) — reveals the cloud backend and attack surface "
        "which ROS reconnaissance does not see."
    )
    REQUIRED_PARAMS: list[str] = []
    OPTIONAL_PARAMS = ["interface", "duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        try:
            from scapy.all import sniff, IP, TCP, UDP
        except ImportError as e:
            return AuditReportSchema(
                session_id=params.audit_session_id, module_name=self.MODULE_NAME,
                severity=Severity.INFO, summary="Scapy is unavailable", findings=[],
                success=False, error_message=str(e),
            )

        duration = min(max(params.duration_seconds, 5), 120)
        iface = resolve_sniff_interface(params.target_ip, params.interface)
        host = params.target_ip
        self.log.info(f"Passive TCP/UDP sniff on {iface} to {host} for {duration}s...")

        # Per-destination-port stats involving the target
        port_count: Counter = Counter()
        peer_count: dict[int, Counter] = defaultdict(Counter)
        proto_count = Counter({"tcp": 0, "udp": 0})

        def _on_pkt(pkt):
            if not pkt.haslayer(IP):
                return
            src, dst = pkt[IP].src, pkt[IP].dst
            if host not in (src, dst):
                return
            if pkt.haslayer(TCP):
                proto_count["tcp"] += 1
                p = pkt[TCP].dport if dst == host else pkt[TCP].sport
                port_count[("tcp", p)] += 1
                peer_count[p][src if dst == host else dst] += 1
            elif pkt.haslayer(UDP):
                proto_count["udp"] += 1
                p = pkt[UDP].dport if dst == host else pkt[UDP].sport
                port_count[("udp", p)] += 1
                peer_count[p][src if dst == host else dst] += 1

        try:
            with ProgressTicker(self.log, duration, stage="sniffing TCP+UDP"):
                sniff(iface=iface, filter=f"host {host}", prn=_on_pkt, timeout=duration, store=False)
        except PermissionError:
            return AuditReportSchema(
                session_id=params.audit_session_id, module_name=self.MODULE_NAME,
                severity=Severity.INFO, summary="NET_RAW permission unavailable",
                findings=[], success=False, error_message="PermissionError",
            )
        except Exception as e:
            return AuditReportSchema(
                session_id=params.audit_session_id, module_name=self.MODULE_NAME,
                severity=Severity.INFO, summary=f"Sniffer failed: {type(e).__name__}",
                findings=[], success=False, error_message=str(e),
            )

        # Resumir
        known_services = []
        unknown_ports = []
        rtps_packets = 0

        for (proto, port), count in port_count.most_common():
            if _is_rtps_port(port) and proto == "udp":
                rtps_packets += count
                continue
            label = _PORT_LABELS.get(port)
            if label:
                name, sev, desc = label
                known_services.append({
                    "port": port, "proto": proto, "name": name,
                    "packets": count, "severity": sev.value,
                    "peers": list(peer_count[port].keys())[:3],
                    "description": desc,
                })
            elif port > 1024 and count >= 3:
                # Ephemeral port with significant traffic — record it without an alert
                unknown_ports.append({"port": port, "proto": proto, "packets": count})

        findings: list[Finding] = []
        order = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]
        worst = Severity.INFO
        for svc in known_services:
            sev = Severity(svc["severity"])
            if order.index(sev) > order.index(worst):
                worst = sev
            findings.append(Finding(
                title=f"{svc['name']} ({svc['proto']}/{svc['port']}) — {svc['packets']} packets",
                description=svc["description"],
                evidence=f"peers: {svc['peers']}",
                severity=sev,
            ))

        if not known_services and not unknown_ports and rtps_packets == 0:
            findings.append(Finding(
                title="No observable traffic to/from the target",
                description=(
                    "Neither TCP nor UDP from the host produced capturable traffic. Possible causes: "
                    "host is inactive, wrong interface, IGMP snooping blocking, target "
                    "on another subnet that is not routable from the worker."
                ),
                evidence=f"host={host}, iface={iface}, duration={duration}s",
                severity=Severity.INFO,
            ))

        return AuditReportSchema(
            session_id=params.audit_session_id, module_name=self.MODULE_NAME,
            severity=worst,
            summary=(
                f"Traffic from {host}: {proto_count['tcp']} TCP + {proto_count['udp']} UDP, "
                f"{len(known_services)} known services, {rtps_packets} RTPS."
            ),
            findings=findings,
            raw_output=json.dumps({
                "host": host, "iface": iface, "duration_seconds": duration,
                "proto_count": dict(proto_count),
                "known_services": known_services,
                "unknown_ports_seen": unknown_ports[:15],
                "rtps_packets": rtps_packets,
            }, indent=2, ensure_ascii=False),
            success=True,
        )
