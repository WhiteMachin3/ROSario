"""
ROS 2 passive discovery module via RTPS sniffing (Scapy).

Strategy:
- Captures UDP packets whose payload starts with the RTPS magic bytes (\x52\x54\x50\x53)
- Derives ROS_DOMAIN_ID from the destination port: domain_id = (dst_port - 7400) // 250
- Does not rely on multicast; works with unicast traffic between already-associated participants
- Requires network_mode: host and cap_add: NET_RAW for Scapy's raw socket

Network scanning logic lives in the `modules.scan` package, split by
responsibility (RTPS, L2/L3 discovery, service probing, orchestration).
This file contains the module class and re-exports public symbols that
imported by `celery_worker`.
"""
from __future__ import annotations

import json
from collections import defaultdict

from scapy.all import UDP, IP, sniff

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    ProgressTicker,
    Severity,
    TargetParams,
    resolve_sniff_interface,
)

from modules.scan.rtps import RTPS_MAGIC, DDS_PORT_BASE, DDS_PORT_STEP, _deduce_domain_id
# Re-exports for import compatibility (celery_worker and potential consumers).
from modules.scan.interfaces import list_host_interfaces  # noqa: F401
from modules.scan.lan_scan import run_lan_scan_impl  # noqa: F401

__all__ = ["ROS2DiscoverModule", "list_host_interfaces", "run_lan_scan_impl"]


class ROS2DiscoverModule(AttackModule):
    MODULE_NAME = "ros2_discover"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 15
    DESCRIPTION = "Passive RTPS sniffer. Detect ROS 2 nodes even when multicast is blocked."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = ["interface", "duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        iface = resolve_sniff_interface(params.target_ip, params.interface)
        self.log.info(f"Starting RTPS sniffer on interface {iface} for {params.duration_seconds}s")

        rtps_hosts: dict[str, set[int]] = defaultdict(set)

        def _on_packet(pkt):
            if UDP in pkt and IP in pkt:
                payload = bytes(pkt[UDP].payload)
                if payload[:4] == RTPS_MAGIC:
                    src_ip = pkt[IP].src
                    domain_id = _deduce_domain_id(pkt[UDP].dport)
                    if domain_id is not None:
                        if domain_id not in rtps_hosts[src_ip]:
                            self.log.info(f"RTPS detected: {src_ip} — domain_id={domain_id}")
                        rtps_hosts[src_ip].add(domain_id)

        with ProgressTicker(self.log, params.duration_seconds, stage="discovering RTPS"):
            sniff(
                iface=iface,
                filter="udp",
                prn=_on_packet,
                timeout=params.duration_seconds,
                store=False,
            )

        findings: list[Finding] = []

        if not rtps_hosts:
            self.log.warning("No RTPS traffic detected. The robot may be inactive or traffic may not reach this interface.")
            return AuditReportSchema(
                session_id=params.audit_session_id,
                module_name=self.MODULE_NAME,
                severity=Severity.INFO,
                summary="No RTPS traffic detected on the network",
                findings=[],
                success=True,
            )

        for ip, domain_ids in rtps_hosts.items():
            for did in sorted(domain_ids):
                findings.append(
                    Finding(
                        title=f"ROS 2 node discovered: {ip}",
                        description=f"RTPS traffic detected from {ip} on ROS_DOMAIN_ID={did}. "
                                    f"The system does not require authentication to participate in the DDS domain.",
                        evidence=f"IP: {ip} | ROS_DOMAIN_ID: {did} | Calculated base port: {DDS_PORT_BASE + DDS_PORT_STEP * did}",
                        severity=Severity.HIGH,
                    )
                )
            self.log.success(f"ROS 2 host confirmed: {ip} with domain_ids={sorted(domain_ids)}")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=Severity.HIGH if findings else Severity.INFO,
            summary=f"Detected {len(rtps_hosts)} ROS 2 host(s) on the network through passive RTPS sniffing",
            findings=findings,
            raw_output=json.dumps(
                {ip: sorted(dids) for ip, dids in rtps_hosts.items()}, indent=2
            ),
            success=True,
        )


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="ROS2 RTPS passive sniffer smoke test")
    parser.add_argument("--interface", default="eth0")
    parser.add_argument("--duration", type=int, default=15)
    args = parser.parse_args()

    params = TargetParams(
        target_ip="0.0.0.0",
        ros_version="2",
        audit_session_id="smoke-test",
        interface=args.interface,
        duration_seconds=args.duration,
    )

    class DummyEmitter:
        def info(self, m): print(f"[INFO] {m}")
        def warning(self, m): print(f"[WARN] {m}")
        def error(self, m): print(f"[ERR!] {m}")
        def success(self, m): print(f"[OK  ] {m}")
        def emit(self, m, level="info"): print(f"[{level.upper()}] {m}")

    module = ROS2DiscoverModule(DummyEmitter())
    result = module.execute(params)
    print("\n=== RESULT ===")
    print(result.model_dump_json(indent=2))
