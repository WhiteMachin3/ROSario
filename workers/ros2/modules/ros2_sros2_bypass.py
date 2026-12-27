"""
ros2_sros2_bypass: check on the wire whether the DDS domain accepts participants without
authentication. This is a domain-level test, not host-level: DDS does not bind nodes
observed to the IP selected in the UI.

Unlike `ros2_secure_probe` — which reads `ROS_SECURITY_*` from the worker
environment — this module creates an rclpy participant WITHOUT credentials in the domain
of the target and attempts to discover nodes/topics and receive traffic. Nodes
discovered may belong to any host in the same domain:

  - If successful → the domain allows unauthenticated participation by at
    least one participant. This does not prove that the selected host is the
    source, nor that all domain topics accept unauthenticated traffic.
  - If it discovers or receives nothing during the window → no unauthenticated
    access was observed in that domain during the test (INFO). This does not
    identify the cause.

The verdict describes the observed domain posture, not the security of the
selected individual host.
"""
from __future__ import annotations

import os
import time

from rosario_contracts import AttackModule, AuditReportSchema, Finding, Severity, TargetParams

# Builtin topics that do not count as "target discovery".
_BUILTIN_TOPICS = {"/parameter_events", "/rosout"}


class ROS2SROS2BypassModule(AttackModule):
    MODULE_NAME = "ros2_sros2_bypass"
    ROS_VERSION = "2"
    PHASE = "exploit"
    DEFAULT_DURATION = 20
    DESCRIPTION = "Check on the wire for participants accessible without credentials in the selected DDS domain."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = ["duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        # Unauthenticated probe: target domain + clear any SROS2 configuration
        # that may exist in the worker environment.
        os.environ["ROS_DOMAIN_ID"] = str(int(params.ros_domain_id))
        for k in ("ROS_SECURITY_ENABLE", "ROS_SECURITY_STRATEGY",
                  "ROS_SECURITY_KEYSTORE", "ROS_SECURITY_ENCLAVE_OVERRIDE"):
            os.environ.pop(k, None)

        import rclpy
        from std_msgs.msg import String

        self.log.info(f"SROS2 probe without credentials in domain {params.ros_domain_id} "
                      f"({params.duration_seconds}s)...")

        rclpy.init()
        node = rclpy.create_node("rosario_sros2_probe")
        try:
            msgs = {"n": 0}
            # Opportunistic subscription to /chatter (demo) to confirm data reception.
            node.create_subscription(String, "/chatter",
                                     lambda m: msgs.__setitem__("n", msgs["n"] + 1), 10)

            deadline = time.time() + max(int(params.duration_seconds), 10)
            discovered: list[str] = []
            topics: list[str] = []
            while time.time() < deadline:
                rclpy.spin_once(node, timeout_sec=0.5)
                discovered = [
                    n for n in node.get_node_names()
                    if n != "rosario_sros2_probe" and not n.startswith("_ros2cli")
                ]
                try:
                    topics = [
                        t for t, _ in node.get_topic_names_and_types()
                        if t not in _BUILTIN_TOPICS
                    ]
                except Exception:
                    topics = []
                if discovered or msgs["n"] > 0:
                    break

            bypass = bool(discovered) or msgs["n"] > 0

            if bypass:
                finding = Finding(
                    title=f"Unauthenticated participation detected in domain {params.ros_domain_id}",
                    description=(
                        f"A participant without credentials discovered nodes or received data in domain "
                        f"{params.ros_domain_id} (nodes: {discovered or '—'}; /chatter messages: {msgs['n']}). "
                        f"The test only demonstrates access to those domain participants: it does not identify "
                        f"whether they belong to the selected host ({params.target_ip}), nor does it confirm "
                        "read/write permissions for other nodes or topics."
                    ),
                    evidence=(f"target_ip={params.target_ip} (host attribution not verified) · "
                              f"domain={params.ros_domain_id} · nodes={discovered} · "
                              f"msgs={msgs['n']} · topics={topics[:10]}"),
                    severity=Severity.HIGH, confidence="confirmed",
                )
                # Joining/discovery confirms domain-level access, but not
                # write permission or control of the selected host/topic.
                severity = Severity.HIGH
                summary = f"Domain {params.ros_domain_id} OPEN: unauthenticated participation confirmed"
            else:
                finding = Finding(
                    title=f"No unauthenticated access observed in domain {params.ros_domain_id}",
                    description=(
                        f"The participant without credentials discovered no nodes and received no traffic in "
                        f"domain {params.ros_domain_id} during the test. This does not identify policies "
                        "per host or topic, nor does it by itself prove SROS2 is the cause."
                    ),
                    evidence=(f"target_ip={params.target_ip} (host attribution not verified) · "
                              f"domain={params.ros_domain_id} · nodes=[] · msgs=0"),
                    severity=Severity.INFO, confidence="likely",
                )
                severity = Severity.INFO
                summary = f"Domain {params.ros_domain_id}: no unauthenticated access was observed"

            return AuditReportSchema(
                session_id=params.audit_session_id, module_name=self.MODULE_NAME,
                severity=severity, summary=summary, findings=[finding], success=True,
            )
        finally:
            try:
                node.destroy_node()
            except Exception:
                pass
            try:
                rclpy.shutdown()
            except Exception:
                pass
