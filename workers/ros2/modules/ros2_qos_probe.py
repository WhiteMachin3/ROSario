"""
ros2_qos_probe: detects QoS incompatibilities between ROS 2 publishers and subscribers.
A QoS mismatch causes messages to be silently discarded — without an error in the robot log.
"""
from __future__ import annotations

import json
import os
import re
import subprocess

from rosario_contracts import AttackModule, AuditReportSchema, Finding, Severity, TargetParams, ROS_NAME_RE


def _run_bash(cmd: str, env: dict, timeout: int = 20) -> str:
    result = subprocess.run(
        ["bash", "-c", f"source /opt/ros/humble/setup.bash && {cmd}"],
        capture_output=True, text=True, timeout=timeout, env=env,
    )
    return result.stdout.strip()


def _parse_qos_block(text: str) -> dict:
    """Extract QoS fields from a ros2 topic info --verbose text block."""
    qos = {}
    for line in text.splitlines():
        line = line.strip()
        if "Reliability:" in line:
            qos["reliability"] = line.split(":", 1)[1].strip()
        elif "Durability:" in line:
            qos["durability"] = line.split(":", 1)[1].strip()
        elif "Liveliness:" in line:
            qos["liveliness"] = line.split(":", 1)[1].strip()
        elif "History" in line and "Kind:" in line:
            qos["history"] = line.split(":", 1)[1].strip()
    return qos


class ROS2QoSProbeModule(AttackModule):
    MODULE_NAME = "ros2_qos_probe"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 20
    DESCRIPTION = "Detect QoS incompatibilities between ROS 2 publishers and subscribers."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = []

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}

        self.log.info(f"Getting topic list (DOMAIN_ID={params.ros_domain_id})...")

        topics_out = _run_bash("ros2 topic list -t", env)
        topic_lines = [l.strip() for l in topics_out.splitlines() if l.strip() and not l.startswith("WARNING")]

        topics = []
        for line in topic_lines:
            if " [" in line and line.endswith("]"):
                name, type_part = line.rsplit(" [", 1)
                topics.append({"name": name.strip(), "type": type_part.rstrip("]")})
            else:
                topics.append({"name": line, "type": "unknown"})

        self.log.info(f"Analyzing QoS for {len(topics)} topics...")

        findings: list[Finding] = []
        results: list[dict] = []

        for topic in topics[:30]:  # limit to 30 topics to avoid timeouts
            tname = topic["name"]
            # tname comes from DDS discovery (not client input), but a
            # hostile network participant could advertise a name with
            # shell metacharacters — discard it BEFORE interpolating it into
            # the _run_bash bash -c (same pattern as ros2_action_hijack).
            if not ROS_NAME_RE.match(tname):
                continue
            try:
                info_out = _run_bash(f"ros2 topic info --verbose {tname}", env, timeout=8)

                # Split publisher/subscriber blocks.
                pub_blocks = re.findall(r"Publisher\s+\d+(.*?)(?=Publisher\s+\d+|Subscription\s+\d+|$)", info_out, re.S)
                sub_blocks = re.findall(r"Subscription\s+\d+(.*?)(?=Publisher\s+\d+|Subscription\s+\d+|$)", info_out, re.S)

                pub_qos_list = [_parse_qos_block(b) for b in pub_blocks]
                sub_qos_list = [_parse_qos_block(b) for b in sub_blocks]

                mismatches = []
                for pub_qos in pub_qos_list:
                    for sub_qos in sub_qos_list:
                        # RELIABLE subscriber with BEST_EFFORT publisher = silent loss
                        if pub_qos.get("reliability") == "BEST_EFFORT" and sub_qos.get("reliability") == "RELIABLE":
                            mismatches.append({
                                "issue": "reliability_mismatch",
                                "pub": pub_qos.get("reliability"),
                                "sub": sub_qos.get("reliability"),
                                "description": "BEST_EFFORT publisher with RELIABLE subscriber — messages are silently discarded",
                            })
                        # VOLATILE publisher with TRANSIENT_LOCAL subscriber.
                        if pub_qos.get("durability") == "VOLATILE" and sub_qos.get("durability") == "TRANSIENT_LOCAL":
                            mismatches.append({
                                "issue": "durability_mismatch",
                                "pub": pub_qos.get("durability"),
                                "sub": sub_qos.get("durability"),
                                "description": "VOLATILE publisher with TRANSIENT_LOCAL subscriber — subscriber does not receive previous messages",
                            })

                topic_result = {
                    "topic": tname,
                    "type": topic["type"],
                    "publishers": len(pub_qos_list),
                    "subscribers": len(sub_qos_list),
                    "mismatches": mismatches,
                }
                results.append(topic_result)

                if mismatches:
                    self.log.warning(f"QoS mismatch on {tname}: {mismatches[0]['issue']}")
                    findings.append(
                        Finding(
                            title=f"QoS incompatibility on topic: {tname}",
                            description=f"Topic '{tname}' has incompatible QoS settings that cause silent message loss.",
                            evidence="; ".join(m["description"] for m in mismatches),
                            severity=Severity.MEDIUM,
                        )
                    )

            except Exception as e:
                self.log.warning(f"Could not analyze {tname}: {e}")

        if not findings and results:
            findings.append(
                Finding(
                    title=f"QoS consistent across {len(results)} analyzed topics",
                    description="No obvious QoS incompatibilities were detected. "
                                "Critical navigation topics should use RELIABLE/TRANSIENT_LOCAL.",
                    evidence=f"Topics analyzed: {len(results)}",
                    severity=Severity.INFO,
                )
            )

        severity = Severity.MEDIUM if any(f.severity == Severity.MEDIUM for f in findings) else Severity.INFO

        self.log.success(f"QoS probe complete: {len(results)} topics, {len(findings)} findings")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"{len(results)} topics analyzed. {sum(1 for r in results if r['mismatches'])} with QoS mismatches.",
            findings=findings,
            raw_output=json.dumps({"topics": results}, indent=2),
            success=True,
        )
