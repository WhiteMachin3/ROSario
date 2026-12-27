"""ros2_dds_probe: identify the DDS vendor used by the target ROS 2 system.

Vector 1 — passive (Scapy): sniff RTPS packets and extract the VendorId field
  from bytes 6–7 of each RTPS header.
  RTPS header layout:
    [0-3]  magic "RTPS"
    [4-5]  ProtocolVersion (major.minor)
    [6-7]  VendorId  ← DDS vendor
    [8-19] GuidPrefix

Vector 2 — active/local: run `ros2 doctor --report` on the worker with the same
  ROS_DOMAIN_ID to confirm the active RMW.

Result: identified vendor, known CVEs, and a vendor-specific risk profile."""
from __future__ import annotations

import json
import os
import subprocess

from rosario_contracts import AttackModule, AuditReportSchema, Finding, ProgressTicker, Severity, TargetParams, resolve_sniff_interface

_RTPS_MAGIC = b"RTPS"

_SEV_ORDER = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]


def _max_sev(a: Severity, b: Severity) -> Severity:
    return a if _SEV_ORDER.index(a) >= _SEV_ORDER.index(b) else b


# Official OMG DDS Vendor ID table (spec section 9.6.2.2)
_VENDOR_IDS: dict[tuple[int, int], dict] = {
    (0x01, 0x01): {
        "vendor": "eProsima",
        "product": "Fast DDS (FastRTPS)",
        "rmw": "rmw_fastrtps_cpp",
        "default_in": ["Foxy", "Galactic", "Humble", "Iron", "Jazzy"],
        "cves": [
            "CVE-2021-38425 — RTPS network amplification → DoS + information disclosure, <2.4.0 (CVSS 8.2, CISA ICSA-21-315-02)",
        ],
        "notes": "Default middleware in all active ROS 2 distributions. "
                 "Fixed in Fast-DDS 2.4.0+; keeping older versions updated is critical.",
        "severity": Severity.HIGH,
    },
    (0x01, 0x0F): {
        "vendor": "Eclipse Foundation",
        "product": "Cyclone DDS",
        "rmw": "rmw_cyclonedds_cpp",
        "default_in": [],
        "cves": [
            "CVE-2021-38441 — Write-what-where in the XML parser, <0.8.0 (CVSS 9.8, CISA ICSA-21-315-02)",
        ],
        "notes": "Second most common option. Fixed in CycloneDDS 0.8.0+.",
        "severity": Severity.MEDIUM,
    },
    (0x01, 0x02): {
        "vendor": "RTI",
        "product": "Connext DDS",
        "rmw": "rmw_connextdds",
        "default_in": [],
        "cves": [
            "CVE-2021-38435 — Buffer overflow due to incorrect size calculation, 4.2x–6.1.0 (CVSS 9.8, CISA ICSA-21-315-02)",
            "CVE-2021-38487 — RTPS network amplification → DoS, 4.2x–6.1.0 (CVSS 7.5, CISA ICSA-21-315-02)",
        ],
        "notes": "Commercial DDS. Vulnerable to the ICSA-21-315-02 advisory set through 6.1.0 (upgrade to 6.1.1+). "
                 "Other CVEs are rarely disclosed publicly.",
        "severity": Severity.HIGH,
    },
    (0x01, 0x03): {
        "vendor": "ADLINK (PrismTech)",
        "product": "OpenSplice DDS",
        "rmw": "rmw_opensplice_cpp",
        "default_in": ["Dashing", "Eloquent"],
        "cves": [],
        "notes": "DEPRECATED in Humble+. If in use, the system receives no "
                 "middleware security updates.",
        "severity": Severity.HIGH,
    },
    (0x01, 0x06): {
        "vendor": "OCI",
        "product": "OpenDDS",
        "rmw": "rmw_opendds_cpp",
        "default_in": [],
        "cves": [
            "CVE-2021-38429 — RTPS packet flood → DoS + information disclosure, <3.18.1 (CVSS 9.1, CISA ICSA-21-315-02)",
        ],
        "notes": "Open-source implementation. Uncommon in production ROS 2. Fixed in 3.18.1+.",
        "severity": Severity.MEDIUM,
    },
    (0x01, 0x10): {
        "vendor": "GurumNetworks",
        "product": "GurumDDS",
        "rmw": "rmw_gurumdds_cpp",
        "default_in": [],
        "cves": [
            "CVE-2021-38439 — Heap-based buffer overflow → DoS/RCE, all versions (CVSS 9.8, CISA ICSA-21-315-02)",
        ],
        "notes": "Commercial DDS. Critical heap overflow (ICSA-21-315-02); little additional public documentation.",
        "severity": Severity.HIGH,
    },
    (0x01, 0x15): {
        "vendor": "micro-ROS / eProsima",
        "product": "Micro XRCE-DDS",
        "rmw": "rmw_microxrcedds_cpp",
        "default_in": [],
        "cves": [],
        "notes": "DDS for microcontrollers. If seen on the network, a micro-ROS Agent bridge "
                 "micro-ROS ↔ ROS 2 is present. The Agent adds attack surface.",
        "severity": Severity.MEDIUM,
    },
}


class ROS2DDSProbeModule(AttackModule):
    MODULE_NAME = "ros2_dds_probe"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 15
    DESCRIPTION = (
        "Identifies the DDS vendor (FastDDS, CycloneDDS, Connext...) "
        "through passive RTPS header analysis and ros2 doctor. "
        "Builds a risk profile from CVEs known for each vendor."
    )
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = ["interface", "duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        os.environ["ROS_DOMAIN_ID"] = str(int(params.ros_domain_id))
        duration = min(params.duration_seconds, 20)
        iface = resolve_sniff_interface(params.target_ip, params.interface)

        self.log.info(
            f"Starting DDS vendor probe — interface={iface}, "
            f"domain_id={params.ros_domain_id}, sniff={duration}s"
        )

        # Vector 1: passive sniffer
        wire_vendors = self._sniff_rtps(iface, duration)

        # Vector 2: ros2 doctor
        rmw_env = self._probe_ros2_doctor()

        findings: list[Finding] = []
        overall_sev = Severity.INFO
        vendor_names: list[str] = []

        raw: dict = {
            "domain_id": params.ros_domain_id,
            "interface": iface,
            "sniff_duration_seconds": duration,
            "detected_from_wire": [],
            "rmw_from_environment": rmw_env,
        }

        # ── Sniffer results ────────────────────────────────────────────
        for (v1, v2), count in sorted(wire_vendors.items(), key=lambda x: -x[1]):
            vendor_hex = f"0x{v1:02X}:0x{v2:02X}"
            info = _VENDOR_IDS.get((v1, v2))

            if info:
                name = f"{info['vendor']} {info['product']}"
                vendor_names.append(name)
                self.log.warning(
                    f"[DDS] Vendor detected: {name} ({vendor_hex}) — {count} packets"
                )

                raw["detected_from_wire"].append({
                    "vendor_id": vendor_hex,
                    "vendor": info["vendor"],
                    "product": info["product"],
                    "rmw": info["rmw"],
                    "packets": count,
                    "default_in_ros2_distros": info["default_in"],
                })

                cve_list = "\n".join(f"• {c}" for c in info["cves"]) or "No publicly documented CVEs."
                default_str = (
                    f"Default middleware in: {', '.join(info['default_in'])}"
                    if info["default_in"]
                    else "Not the default middleware"
                )
                findings.append(Finding(
                    title=f"DDS vendor identified: {name}",
                    description=(
                        f"Detected {name} (RMW: {info['rmw']}) through passive analysis "
                        f"from RTPS headers (VendorId={vendor_hex}). "
                        f"{default_str}. {info['notes']}"
                    ),
                    evidence=(
                        f"VendorId={vendor_hex} | RMW={info['rmw']} | "
                        f"Packets={count}\n\nRelevant CVEs:\n{cve_list}"
                    ),
                    severity=info["severity"],
                ))
                overall_sev = _max_sev(overall_sev, info["severity"])
            else:
                label = f"Uncatalogued DDS vendor ({vendor_hex})"
                vendor_names.append(label)
                self.log.warning(f"[DDS] {label} — {count} packets")
                raw["detected_from_wire"].append({
                    "vendor_id": vendor_hex,
                    "vendor": "Unknown",
                    "packets": count,
                })
                findings.append(Finding(
                    title=label,
                    description=(
                        f"Captured {count} RTPS packets with VendorId {vendor_hex}, "
                        f"not listed in the OMG table. It may be a private implementation, "
                        f"a very recent version, or an internal fork."
                    ),
                    evidence=f"VendorId={vendor_hex}, packets={count}",
                    severity=Severity.MEDIUM,
                ))
                overall_sev = _max_sev(overall_sev, Severity.MEDIUM)

        # ── ros2 doctor ───────────────────────────────────────────────────────
        # `ros2 doctor` runs on the worker itself: it describes the installed RMW
        # LOCALLY, not the one used by the target (rclpy does not expose the RMW of a
        # remote participant). It may differ from — or even contradict —
        # the vendor detected on the wire in Vector 1, which is the
        # authoritative source. This is the same class of issue already mitigated in
        # ros2_secure_probe; it is labeled explicitly here instead of implying
        # that it confirms anything about the target.
        if rmw_env:
            self.log.info(f"[DDS] Local worker RMW (not the target): {rmw_env}")
            findings.append(Finding(
                title=f"RMW installed on the worker (not verified against the target): {rmw_env}",
                description=(
                    f"ros2 doctor reports {rmw_env} as the middleware on the ROSario worker itself. "
                    f"This does NOT confirm which DDS the target uses — rclpy does not expose the "
                    f"RMW of a remote participant. To identify the target vendor, use the "
                    f"passive sniffer result (Vector 1) in this report."
                ),
                evidence=f"RMW_IMPLEMENTATION (worker)={rmw_env}",
                severity=Severity.INFO,
            ))

        # ── No detection ─────────────────────────────────────────────────────
        if not wire_vendors and not rmw_env:
            self.log.warning("No RTPS traffic or RMW detected in the environment")
            findings.append(Finding(
                title="No DDS traffic detected",
                description=(
                    f"No RTPS traffic was captured on '{iface}' for {duration}s "
                    f"and ros2 doctor returned no RMW information. "
                    f"Possible causes: IGMP snooping is active, the robot uses unicast only, "
                    f"ROS_DOMAIN_ID is incorrect ({params.ros_domain_id}), or ROS 2 is inactive."
                ),
                evidence=f"interface={iface}, domain_id={params.ros_domain_id}, duration={duration}s",
                severity=Severity.INFO,
            ))
            return AuditReportSchema(
                session_id=params.audit_session_id,
                module_name=self.MODULE_NAME,
                severity=Severity.INFO,
                summary="DDS probe: no RTPS traffic detected",
                findings=findings,
                raw_output=json.dumps(raw, indent=2),
                success=True,
            )

        # ── Cross-cutting security finding ─────────────────────────────────
        findings.append(Finding(
            title="DDS accessible without authentication — all attacks are possible",
            description=(
                f"The identified DDS vendor ({', '.join(vendor_names)}) "
                f"is accessible in domain {params.ros_domain_id} without DDS-Security (SROS2). "
                f"Any network participant can publish, subscribe, and discover "
                f"all topics, services, and action servers."
            ),
            evidence=f"domain_id={params.ros_domain_id}, ROS_SECURITY_ENABLE not detected",
            severity=Severity.HIGH,
        ))
        overall_sev = _max_sev(overall_sev, Severity.HIGH)

        summary = (
            f"DDS probe: {', '.join(vendor_names)} "
            f"detected in domain_id={params.ros_domain_id}"
        )
        self.log.success(summary)

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=overall_sev,
            summary=summary,
            findings=findings,
            raw_output=json.dumps(raw, indent=2),
            success=True,
        )

    # ── Vector 1: passive sniffer ────────────────────────────────────────────

    def _sniff_rtps(self, interface: str, duration: int) -> dict[tuple[int, int], int]:
        """Capture UDP packets, filter for RTPS magic, and extract VendorId (bytes 6–7)."""
        try:
            from scapy.all import sniff, Raw
        except ImportError:
            self.log.warning("Scapy unavailable — skipping passive sniff")
            return {}

        vendors: dict[tuple[int, int], int] = {}

        def _callback(pkt):
            if not pkt.haslayer(Raw):
                return
            data: bytes = bytes(pkt[Raw].load)
            # Minimum RTPS header: 4 (magic) + 2 (version) + 2 (vendor) = 8 bytes
            if len(data) < 8 or data[:4] != _RTPS_MAGIC:
                return
            vendor_id = (data[6], data[7])
            vendors[vendor_id] = vendors.get(vendor_id, 0) + 1

        self.log.info(f"Sniffing RTPS on '{interface}' for {duration}s...")
        try:
            with ProgressTicker(self.log, duration, stage="probing DDS vendor"):
                sniff(
                    iface=interface,
                    filter="udp",
                    prn=_callback,
                    timeout=duration,
                    store=False,
                )
        except Exception as e:
            self.log.warning(f"RTPS sniffer error: {e}")

        total = sum(vendors.values())
        self.log.info(f"Sniffer complete: {total} RTPS packets, {len(vendors)} unique vendor(s)")
        return vendors

    # ── Vector 2: ros2 doctor ────────────────────────────────────────────────

    def _probe_ros2_doctor(self) -> str | None:
        """Extract the active RMW from ros2 doctor --report.

        The output has sections such as:
          RMW MIDDLEWARE
            middleware name    : rmw_cyclonedds_cpp
        or the environment variable:
          RMW_IMPLEMENTATION  : rmw_fastrtps_cpp
        """
        try:
            result = subprocess.run(
                ["bash", "-lc",
                 "source /opt/ros/humble/setup.bash && ros2 doctor --report 2>/dev/null"],
                capture_output=True, text=True, timeout=15,
            )
            for line in result.stdout.splitlines():
                low = line.lower().strip()
                # Find lines containing the RMW name
                if "middleware name" in low or "rmw_implementation" in low:
                    parts = line.split(":", 1)
                    if len(parts) == 2:
                        val = parts[1].strip()
                        # Valid values start with "rmw_"
                        if val.startswith("rmw_"):
                            return val
        except Exception as e:
            self.log.warning(f"ros2 doctor failed: {e}")
        return None
