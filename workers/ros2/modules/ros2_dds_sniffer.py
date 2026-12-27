"""ros2_dds_sniffer: passive RTPS sniffer with DATA submessage decoding.

Unlike ros2_discover (presence detection only) and ros2_dds_probe (vendor
identification only), this module:
  1. Builds an entityId → (topic_name, type_name) map from SEDP announcements
     (DATA submessages on the builtin PublicationsReader 0x000003C2 and
     SubscriptionsReader 0x000004C2 endpoints).
  2. When it sees DATA from a user-topic writer, looks up the entityId and
     decodes the CDR payload.
  3. Decodes known types (std_msgs/String, geometry_msgs/Twist) directly with
     `struct.unpack` (without requiring their .msg definitions on the worker).
     Other payloads are shown as truncated hex dumps.

Stealth: does NOT create a DDS participant, so the target does not see a new
node in discovery. Bypasses controls based on participant allowlists.

Real limitation of stealth mode: SEDP announcements are normally sent ONCE,
when an endpoint is created. Reliable retransmission occurs only if a reader
sends ACKNACK, which this sniffer never does because it does not join as a
participant. On an already-converged, running ROS 2 graph (the common case: a
robot that has been on for a while), the sniff window is unlikely to see any
new SEDP announcements. The entityId→(topic,type) map may remain empty, and the
module may decode nothing even while capturing hundreds of real DATA packets.
For a stable system's topic/type map, use `ros2_discover` or `ros2_recon` (real
participant join sees the full state). This module decodes traffic most
reliably when started as an endpoint is created or just after, or when repeated
runs happen to overlap with a new announcement.

Implementation notes:
- RTPS spec: Header(20B) + submessages. Each submessage: SubmessageId(1) +
  Flags(1) + OctetsToNextHeader(2) + body.
- DATA body: extraFlags(2) + octetsToInlineQos(2) + readerEntityId(4) +
  writerEntityId(4) + writerSN(8) + [inlineQos] + serializedData.
- SEDP announcements are DATA submessages whose writerEntityId is a builtin
  endpoint: 0x000003C2 (publications) or 0x000004C2 (subscriptions). The SEDP
  CDR payload contains a parameter list with PIDs; PID_TOPIC_NAME=0x0005,
  PID_TYPE_NAME=0x0007."""
from __future__ import annotations

import json

from rosario_contracts import AttackModule, AuditReportSchema, Finding, ProgressTicker, Severity, TargetParams, resolve_sniff_interface

# RTPS/CDR parser and primitives (pure, unit-testable without ROS) — modules/rtps_codec.py.
# The parser maps SEDP entityId→type and decodes user-topic DATA by type
# advertised (with sanity validation). All byte-level logic lives in the codec.
from modules.rtps_codec import _RTPS_MAGIC, _parse_rtps


# _parse_rtps and CDR primitives live in modules/rtps_codec.py
# (pure, without ROS → unit-tested in tests/test_rtps_codec.py).


class ROS2DDSSnifferModule(AttackModule):
    MODULE_NAME = "ros2_dds_sniffer"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 30
    DESCRIPTION = (
        "Passive RTPS sniffer with CDR decoding. Reads topics without joining the "
        "DDS domain — invisible to the victim's discovery. Maps SEDP "
        "(publications/subscriptions builtin) → topic/type and decodes "
        "known payloads (std_msgs/String, geometry_msgs/Twist). Note: SEDP mapping only "
        "is reliable for endpoints created during the sniff window — against a "
        "a graph that has already converged may yield nothing to decode despite capturing real traffic; "
        "use ros2_discover/ros2_recon for the graph of an already stable system."
    )
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = ["interface", "duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        try:
            from scapy.all import sniff, Raw
        except ImportError:
            return AuditReportSchema(
                session_id=params.audit_session_id,
                module_name=self.MODULE_NAME,
                severity=Severity.INFO,
                summary="Scapy unavailable on the worker",
                findings=[],
                success=False,
                error_message="ImportError: scapy",
            )

        duration = min(max(params.duration_seconds, 5), 120)
        iface = resolve_sniff_interface(params.target_ip, params.interface)
        self.log.info(
            f"Starting passive RTPS sniffer on {iface} for {duration}s "
            f"(stealth mode — no DDS participant is created)"
        )

        entity_map: dict = {}
        captured: list = []
        sedp_seen = 0
        data_seen = 0
        # Defensive cap: if a topic is noisy (LaserScan/Image), we do not want
        # running out of memory — stop storing payloads after the cap
        # but continue parsing to maintain metrics.
        CAP = 500

        def _on_pkt(pkt):
            nonlocal sedp_seen, data_seen
            if not pkt.haslayer(Raw):
                return
            raw = bytes(pkt[Raw].load)
            if not raw.startswith(_RTPS_MAGIC):
                return
            before_sedp = len(entity_map)
            # local_capture is a NEW (empty) list once the cap is reached,
            # so its "before" is 0, not len(captured) — comparing against
            # before_data (based on the actual `captured` list) made the
            # condition below (`len(local_capture) > before_data`)
            # always false past the cap (0 or 1 is never > ~500), and data_seen
            # stopped incrementing silently despite continued parsing.
            local_capture = [] if len(captured) >= CAP else captured
            before_local = len(local_capture)
            _parse_rtps(
                raw,
                entity_map,
                local_capture,
                # log only while the map was empty BEFORE this packet
                # (before_sedp==0): _parse_rtps only calls log() if it actually
                # adds a new SEDP entry, so this already limits logging
                # on the first discovery without spam on subsequent ones. The
                # the previous condition checked len(entity_map) (the state
                # AFTER parsing) before calling _parse_rtps — at that
                # point entity_map had not changed yet, so the condition
                # reduced to "before_sedp==0 and before_sedp>0", which is always
                # false: the "first SEDP" log never fired.
                log=(lambda m: self.log.info(m)) if before_sedp == 0 else None,
            )
            if len(entity_map) > before_sedp:
                sedp_seen += len(entity_map) - before_sedp
            if len(local_capture) > before_local:
                data_seen += len(local_capture) - before_local

        try:
            with ProgressTicker(self.log, duration, stage="sniffing RTPS"):
                sniff(
                    iface=iface,
                    filter="udp",
                    prn=_on_pkt,
                    timeout=duration,
                    store=False,
                )
        except PermissionError:
            return AuditReportSchema(
                session_id=params.audit_session_id,
                module_name=self.MODULE_NAME,
                severity=Severity.INFO,
                summary="Capture permissions missing (NET_RAW). Check cap_add in docker-compose.",
                findings=[],
                success=False,
                error_message="PermissionError",
            )
        except Exception as e:
            self.log.error(f"Sniffer failed: {type(e).__name__}: {e}")
            return AuditReportSchema(
                session_id=params.audit_session_id,
                module_name=self.MODULE_NAME,
                severity=Severity.INFO,
                summary=f"Sniffer failed: {type(e).__name__}",
                findings=[],
                success=False,
                error_message=str(e),
            )

        self.log.success(
            f"Sniff complete: {sedp_seen} endpoints announced, "
            f"{data_seen} user-topic DATA samples captured"
        )

        findings: list[Finding] = []
        topics_summary = sorted({v["topic"] for v in entity_map.values()})
        types_summary = sorted({v["type"] for v in entity_map.values()})

        decoded_strings = [c["decoded"]["as_string"] for c in captured if "decoded" in c and "as_string" in c["decoded"]]
        decoded_twists = [c for c in captured if "decoded" in c and "as_twist" in c["decoded"]]

        if entity_map:
            findings.append(Finding(
                title=f"Filterable SEDP without auth — {len(topics_summary)} exposed topics",
                description=(
                    "SEDP (Simple Endpoint Discovery Protocol) announcements are "
                    "visible without joining the DDS domain. An attacker with network access "
                    "can enumerate the entire ROS 2 topology without appearing as a participant. "
                    "This bypasses controls "
                    "based on discovery allowlists."
                ),
                evidence=f"Topics discovered through passive SEDP: {topics_summary[:20]}",
                severity=Severity.HIGH,
            ))

        if decoded_strings or decoded_twists:
            sample = (decoded_strings[:3] + [str(t["decoded"]["as_twist"]) for t in decoded_twists[:3]])
            findings.append(Finding(
                title=f"CDR payloads decoded without joining the domain ({len(decoded_strings) + len(decoded_twists)})",
                description=(
                    "DATA submessage payloads are decoded using knowledge of the "
                    "static CDR schema (no .msg file is required). This "
                    "shows that an attacker can see plaintext topic contents "
                    "/cmd_vel, /chatter, etc. without the robot detecting it."
                ),
                evidence=" | ".join(s[:80] for s in sample),
                severity=Severity.CRITICAL,
            ))

        if not entity_map and not captured:
            findings.append(Finding(
                title=f"No RTPS traffic on '{iface}' for {duration}s",
                description=(
                    "No DDS traffic was observed. Possible causes: IGMP snooping blocking "
                    "discovery, no active participants in the domain, or an incorrect interface."
                ),
                evidence=f"interface={iface}, duration={duration}s",
                severity=Severity.INFO,
            ))

        raw = {
            "interface": iface,
            "duration_seconds": duration,
            "sedp_endpoints_seen": len(entity_map),
            "data_user_topics_seen": data_seen,
            "topics_via_sedp": topics_summary[:50],
            "types_via_sedp": types_summary[:50],
            "decoded_string_samples": decoded_strings[:10],
            "decoded_twist_samples": [t["decoded"]["as_twist"] for t in decoded_twists[:10]],
            "raw_capture_truncated": captured[:50],
        }

        severity = Severity.INFO
        if findings:
            order = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]
            severity = max(findings, key=lambda f: order.index(f.severity)).severity

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=(
                f"DDS sniffer: {len(topics_summary)} topics via SEDP, "
                f"{len(decoded_strings) + len(decoded_twists)} payloads decoded, "
                f"{data_seen} DATA samples captured in {duration}s."
            ),
            findings=findings,
            raw_output=json.dumps(raw, indent=2),
            success=True,
        )
