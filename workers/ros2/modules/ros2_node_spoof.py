"""Create an independent ROS 2 node and listen to the specified topic.

It does not replace an existing node's identity or publish altered messages.
The module's historical name does not describe a verified spoofing action.
"""
from __future__ import annotations

import json
import os
import time
from typing import Any

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
)


class ROS2NodeSpoofModule(AttackModule):
    MODULE_NAME = "ros2_node_spoof"
    ROS_VERSION = "2"
    PHASE = "post"
    DEFAULT_DURATION = 30
    DESCRIPTION = (
        "Create an independent node and, if its type is known, listen to a ROS 2 topic; "
        "it does not impersonate another node's identity or traffic."
    )
    REQUIRED_PARAMS = ["topic"]
    OPTIONAL_PARAMS = ["message_type", "spoof_node_name", "duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        if not params.topic:
            raise ValueError("Required parameter 'topic' for subscription")

    def run(self, params: TargetParams) -> AuditReportSchema:
        import rclpy
        from rclpy.qos import QoSProfile, ReliabilityPolicy

        os.environ["ROS_DOMAIN_ID"] = str(params.ros_domain_id)

        # ROS 2 node names must not contain '/' — strip namespace prefix if present
        raw_name = params.spoof_node_name or "rosario_spy_node"
        node_name = raw_name.lstrip("/").replace("/", "_")
        self.log.info(f"Creating node '{node_name}' to listen to {params.topic}")

        intercepted: list[dict[str, Any]] = []

        rclpy.init()
        node = rclpy.create_node(node_name)

        qos = QoSProfile(depth=10, reliability=ReliabilityPolicy.BEST_EFFORT)

        def _callback(msg):
            data = {}
            for field in msg.get_fields_and_field_types():
                try:
                    data[field] = str(getattr(msg, field))
                except Exception:
                    pass
            intercepted.append(data)
            self.log.success(f"Message received on {params.topic}: {data}")

        from rosidl_runtime_py.utilities import get_message

        try:
            if params.message_type:
                parts = params.message_type.split("/")
                if len(parts) == 2:
                    msg_type_str = f"{parts[0]}/msg/{parts[1]}"
                else:
                    msg_type_str = params.message_type
                msg_class = get_message(msg_type_str)
                node.create_subscription(msg_class, params.topic, _callback, qos)
                self.log.info(f"Subscription active on {params.topic} for {params.duration_seconds}s")
            else:
                self.log.warning("No message_type specified — only create the node, without a typed subscription")

            end_time = time.time() + params.duration_seconds
            while time.time() < end_time:
                rclpy.spin_once(node, timeout_sec=0.1)

        finally:
            node.destroy_node()
            rclpy.shutdown()

        # Only message receipt is confirmed, never spoofing.
        # Without message_type, no subscription is attempted.
        if intercepted:
            severity = Severity.CRITICAL
            confidence = "confirmed"
            description = (
                f"Node '{node_name}' subscribed to {params.topic} without authentication or "
                f"authorization and received {len(intercepted)} messages."
            )
        elif not params.message_type:
            severity = Severity.INFO
            confidence = "potential"
            description = (
                f"Node '{node_name}' was created, but message_type was missing and no subscription to "
                f"was attempted on {params.topic}."
            )
        else:
            severity = Severity.MEDIUM
            confidence = "potential"
            description = (
                f"Node '{node_name}' subscribed to {params.topic} without authentication or "
                f"authorization, but received no messages during the listening "
                f"window (no active publishers or no traffic during that period)."
            )

        findings = [
            Finding(
                title=f"Subscription on {params.topic}" + (" with messages received" if intercepted else " with no messages received"),
                description=description,
                evidence=json.dumps(intercepted[:5], indent=2),
                severity=severity,
                confidence=confidence,
            )
        ]

        self.log.success(f"Listening complete: received {len(intercepted)} messages")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"Listening from our own node: received {len(intercepted)} messages on {params.topic}",
            findings=findings,
            raw_output=json.dumps(intercepted, indent=2),
            success=True,
        )
