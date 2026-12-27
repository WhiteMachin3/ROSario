"""
ROS 2 passive topic listening module.

Any DDS participant in the same domain can subscribe to any
topic without authentication or authorization. Capture messages and detect patterns
sensitive data: credentials, API tokens, internal IPs.
"""
from __future__ import annotations

import json
import time
from typing import Any

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
    scan_text_secrets,
)


def _msg_to_text(msg: Any) -> str:
    try:
        if hasattr(msg, "data") and isinstance(msg.data, (str, bytes)):
            return msg.data if isinstance(msg.data, str) else msg.data.decode(errors="replace")
    except Exception:
        pass
    parts = []
    if hasattr(msg, "get_fields_and_field_types"):
        for field in msg.get_fields_and_field_types():
            try:
                parts.append(f"{field}={getattr(msg, field)}")
            except Exception:
                pass
        return " ".join(parts) if parts else str(msg)
    try:
        return str(msg)
    except Exception:
        return ""


class ROS2TopicListenModule(AttackModule):
    MODULE_NAME = "ros2_topic_listen"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 30
    DESCRIPTION = (
        "Passively listen to a ROS 2 topic without authentication (DDS/RTPS). "
        "Detect sensitive information (credentials, IPs, tokens). "
        "Any participant in the same DDS domain can read all topics without restriction."
    )
    REQUIRED_PARAMS = ["topic", "message_type"]
    OPTIONAL_PARAMS = ["duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        if not params.topic:
            raise ValueError("Required parameter 'topic' (e.g. /credentials, /chatter)")
        if not params.message_type:
            raise ValueError("Required parameter 'message_type' (e.g. std_msgs/String)")

    def run(self, params: TargetParams) -> AuditReportSchema:
        import os
        import rclpy
        from rclpy.qos import QoSProfile, ReliabilityPolicy, DurabilityPolicy
        from rosidl_runtime_py.utilities import get_message

        os.environ["ROS_DOMAIN_ID"] = str(params.ros_domain_id)

        topic = params.topic
        self.log.info(
            f"Subscribing to '{topic}' (domain {params.ros_domain_id}) "
            f"for {params.duration_seconds}s"
        )

        captured: list[dict] = []

        rclpy.init()
        node = rclpy.create_node("rosario_listener")

        # Try typed subscription first; fall back to string/bytes
        qos = QoSProfile(
            depth=50,
            reliability=ReliabilityPolicy.BEST_EFFORT,
            durability=DurabilityPolicy.VOLATILE,
        )

        msg_type_str = params.message_type
        parts = msg_type_str.split("/")
        if len(parts) == 2:
            msg_type_str = f"{parts[0]}/msg/{parts[1]}"

        try:
            msg_class = get_message(msg_type_str)
        except Exception as e:
            self.log.warning(f"Could not resolve type '{msg_type_str}': {e} — using std_msgs/String")
            msg_class = get_message("std_msgs/msg/String")

        def _callback(msg):
            text = _msg_to_text(msg)
            captured.append({"text": text[:500]})
            self.log.info(f"Message captured on {topic}: {text[:120]}")

        node.create_subscription(msg_class, topic, _callback, qos)
        self.log.info(f"Subscription active — waiting for messages on '{topic}'...")

        start = time.time()
        end_time = start + params.duration_seconds
        last_pct = -5
        try:
            while time.time() < end_time:
                rclpy.spin_once(node, timeout_sec=0.3)
                elapsed = time.time() - start
                pct = int(100 * elapsed / max(params.duration_seconds, 1))
                if pct - last_pct >= 5:
                    self.log.progress(elapsed / params.duration_seconds, f"listening · {len(captured)} messages")
                    last_pct = pct
            self.log.progress(1.0, "analyzing")
        finally:
            node.destroy_node()
            rclpy.shutdown()

        # Detect sensitive patterns
        findings: list[Finding] = []
        sensitive_hits: list[dict] = []
        all_text = " ".join(c["text"] for c in captured)

        for name, sev, unique in scan_text_secrets(all_text):
            sensitive_hits.append({"pattern": name, "matches": unique})
            findings.append(Finding(
                title=f"Sensitive data in '{topic}': {name}",
                description=(
                    f"ROS 2 topic '{topic}' sends sensitive data of type '{name}' in plaintext. "
                    f"Any node in the same DDS domain (ID={params.ros_domain_id}) can "
                    f"subscribe without authentication or encryption."
                ),
                evidence=f"Examples found: {unique}",
                severity=sev,
            ))

        if not findings and captured:
            findings.append(Finding(
                title=f"ROS 2 topic '{topic}' accessible without authentication",
                description=(
                    f"Captured {len(captured)} messages from topic '{topic}' (domain {params.ros_domain_id}) "
                    f"without credentials. No sensitive-data patterns were found in the topic "
                    f"recognized, but their contents are accessible to any DDS participant in the domain."
                ),
                evidence=captured[0]["text"][:300] if captured else "",
                severity=Severity.MEDIUM,
            ))
        elif not captured:
            findings.append(Finding(
                title=f"No traffic on '{topic}' for {params.duration_seconds}s",
                description="No messages received. The topic may be inactive or the domain_id may be incorrect.",
                evidence="",
                severity=Severity.INFO,
            ))

        if findings:
            sev_order = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]
            severity = max(findings, key=lambda f: sev_order.index(f.severity)).severity
        else:
            severity = Severity.INFO

        self.log.success(f"Capture complete: {len(captured)} messages, {len(findings)} findings")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=(
                f"Passive ROS 2 listening on '{topic}': captured {len(captured)} messages. "
                f"Detected {len(sensitive_hits)} sensitive data types."
            ),
            findings=findings,
            raw_output=json.dumps(captured[:20], indent=2),
            success=True,
        )
