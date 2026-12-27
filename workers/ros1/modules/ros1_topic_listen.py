"""
Passive ROS 1 topic listener.

Any node on the network can subscribe to any topic without authentication
or authorization. Captures messages and detects sensitive patterns: credentials,
API tokens, internal IPs, passwords.
"""
from __future__ import annotations

import json
import queue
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


def _extract_text(msg: Any) -> str:
    """Best-effort extraction of string content from any ROS message."""
    try:
        # std_msgs/String
        if hasattr(msg, "data") and isinstance(msg.data, (str, bytes)):
            return msg.data if isinstance(msg.data, str) else msg.data.decode(errors="replace")
    except Exception:
        pass
    try:
        return str(msg)
    except Exception:
        return ""


class ROS1TopicListenModule(AttackModule):
    MODULE_NAME = "ros1_topic_listen"
    ROS_VERSION = "1"
    PHASE = "recon"
    DEFAULT_DURATION = 30
    DESCRIPTION = (
        "Passively listens to a ROS 1 topic without authentication. "
        "Detects sensitive information (credentials, IPs, tokens). "
        "Any node on the network can read all topics without restriction."
    )
    REQUIRED_PARAMS = ["topic"]
    OPTIONAL_PARAMS = ["duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        if not params.topic:
            raise ValueError("Required parameter 'topic' (e.g. /credentials, /chatter)")

    def run(self, params: TargetParams) -> AuditReportSchema:
        import rospy

        os_env_master = params.master_uri or f"http://{params.target_ip}:11311"
        import os
        os.environ["ROS_MASTER_URI"] = os_env_master

        topic = params.topic
        self.log.info(f"Subscribing to '{topic}' for {params.duration_seconds}s "
                      f"(master: {os_env_master})")

        captured: list[dict] = []
        msg_queue: queue.Queue = queue.Queue()

        def _cb(msg):
            text = _extract_text(msg)
            msg_queue.put(text)

        # Resolve message class dynamically or use AnyMsg
        try:
            import rostopic
            msg_class, _, _ = rostopic.get_topic_class(topic, blocking=True)
        except Exception:
            msg_class = None

        rospy.init_node("rosario_listener", anonymous=True)

        if msg_class:
            sub = rospy.Subscriber(topic, msg_class, _cb, queue_size=50)
        else:
            from rospy import AnyMsg
            sub = rospy.Subscriber(topic, AnyMsg, lambda m: msg_queue.put(str(m)))

        start = time.time()
        end = start + params.duration_seconds
        last_pct = -5
        while time.time() < end and not rospy.is_shutdown():
            try:
                text = msg_queue.get(timeout=0.5)
                captured.append({"text": text[:500]})
                self.log.info(f"Message captured: {text[:120]}")
            except queue.Empty:
                pass
            elapsed = time.time() - start
            pct = int(100 * elapsed / max(params.duration_seconds, 1))
            if pct - last_pct >= 5:
                self.log.progress(elapsed / params.duration_seconds, f"escuchando · {len(captured)} msgs")
                last_pct = pct
        self.log.progress(1.0, "analizando")
        sub.unregister()

        # Analyze content for sensitive patterns
        findings: list[Finding] = []
        sensitive_hits: list[dict] = []

        all_text = " ".join(c["text"] for c in captured)
        for name, sev, unique in scan_text_secrets(all_text):
            sensitive_hits.append({"pattern": name, "matches": unique})
            findings.append(Finding(
                title=f"Sensitive data on '{topic}': {name}",
                description=(
                    f"Topic '{topic}' transmits plaintext sensitive data of type '{name}'. "
                    f"Any node on the same network can subscribe without authentication or encryption."
                ),
                evidence=f"Examples found: {unique}",
                severity=sev,
            ))

        if not findings and captured:
            findings.append(Finding(
                title=f"Topic '{topic}' accessible without authentication",
                description=(
                    f"Captured {len(captured)} messages from topic '{topic}' "
                    f"without presenting credentials. The topic contains no sensitive data "
                    f"recognized sensitive patterns, but its contents are accessible to any participant."
                ),
                evidence=captured[0]["text"][:300] if captured else "",
                severity=Severity.MEDIUM,
            ))
        elif not captured:
            findings.append(Finding(
                title=f"No traffic on '{topic}' for {params.duration_seconds}s",
                description=(
                    "No messages were received during the listening window. Two possible causes: "
                    "the topic has no active publisher, or there is a message definition mismatch "
                    "between ROS versions/distributions — the publisher "
                    "rejects the connection due to a different MD5 without this subscriber receiving an "
                    "explicit error (rospy cannot distinguish these cases). Check with `rostopic hz` on the "
                    "robot itself to confirm whether the topic is publishing."
                ),
                evidence="",
                severity=Severity.INFO,
            ))

        severity = Severity.INFO
        if findings:
            sev_order = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]
            severity = max(findings, key=lambda f: sev_order.index(f.severity)).severity

        self.log.success(f"Capture complete: {len(captured)} messages, {len(findings)} findings")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=(
                f"Passive listening on '{topic}': {len(captured)} messages captured. "
                f"{len(sensitive_hits)} sensitive data types detected."
            ),
            findings=findings,
            raw_output=json.dumps(captured[:20], indent=2),
            success=True,
        )
