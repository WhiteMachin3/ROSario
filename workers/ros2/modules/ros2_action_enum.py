"""
ros2_action_enum: Enumerate active action servers in a ROS 2 domain.
Identifies navigation (Nav2), manipulation (MoveIt), and mission-critical servers.
"""
from __future__ import annotations

import json
import os
import subprocess

from rosario_contracts import AttackModule, AuditReportSchema, Finding, Severity, TargetParams

# Critical action types — motion or mission control
_CRITICAL_ACTION_TYPES = {
    "nav2_msgs/action/NavigateToPose",
    "nav2_msgs/action/NavigateThroughPoses",
    "nav2_msgs/action/FollowPath",
    "nav2_msgs/action/ComputePathToPose",
    "nav2_msgs/action/Spin",
    "nav2_msgs/action/DriveOnHeading",
    "nav2_msgs/action/BackUp",
    "moveit_msgs/action/MoveGroup",
    "moveit_msgs/action/ExecuteTrajectory",
    "control_msgs/action/FollowJointTrajectory",
    "control_msgs/action/GripperCommand",
}

_HIGH_ACTION_KEYWORDS = ["move", "navigate", "goto", "execute", "mission", "arm", "dock", "undock"]


def _run_bash(cmd: str, env: dict, timeout: int = 20) -> str:
    result = subprocess.run(
        ["bash", "-c", f"source /opt/ros/humble/setup.bash && {cmd}"],
        capture_output=True, text=True, timeout=timeout, env=env,
    )
    return result.stdout.strip()


class ROS2ActionEnumModule(AttackModule):
    MODULE_NAME = "ros2_action_enum"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 10
    DESCRIPTION = "Enumerate ROS 2 action servers and identify critical control points."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = []

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}

        self.log.info(f"Enumerating action servers (DOMAIN_ID={params.ros_domain_id})...")

        raw_out = _run_bash("ros2 action list -t", env)
        lines = [l.strip() for l in raw_out.splitlines() if l.strip() and not l.startswith("WARNING")]

        actions: list[dict] = []
        for line in lines:
            # Format: /action_name [pkg/action/Type]
            if " [" in line and line.endswith("]"):
                name, type_part = line.rsplit(" [", 1)
                action_type = type_part.rstrip("]")
            else:
                name = line
                action_type = "unknown"
            actions.append({"name": name.strip(), "type": action_type})

        self.log.info(f"Action servers found: {len(actions)}")

        findings: list[Finding] = []

        if actions:
            findings.append(
                Finding(
                    title=f"{len(actions)} action server(s) exposed without authentication",
                    description="Action servers are accessible without authentication in the DDS domain. "
                                "Any client can send goals, cancel active actions, or query their status.",
                    evidence=", ".join(a["name"] for a in actions),
                    severity=Severity.HIGH,
                )
            )

        for action in actions:
            atype = action["type"]
            aname = action["name"]

            if atype in _CRITICAL_ACTION_TYPES:
                findings.append(
                    Finding(
                        title=f"Critical navigation/manipulation action server: {aname}",
                        description=f"The action server '{aname}' of type '{atype}' allows direct control "
                                    f"over robot movement or missions without authentication.",
                        evidence=f"type: {atype}",
                        severity=Severity.CRITICAL,
                    )
                )
                self.log.warning(f"[CRITICAL] Action server: {aname} ({atype})")
            elif any(kw in aname.lower() for kw in _HIGH_ACTION_KEYWORDS):
                findings.append(
                    Finding(
                        title=f"High-risk action server by name: {aname}",
                        description="The action server name suggests motion or mission control.",
                        evidence=f"name: {aname}, type: {atype}",
                        severity=Severity.HIGH,
                    )
                )

        severity = Severity.CRITICAL if any(f.severity == Severity.CRITICAL for f in findings) else \
                   Severity.HIGH if findings else Severity.INFO

        self.log.success(f"Enumeration complete: {len(actions)} action servers, {len(findings)} findings")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"{len(actions)} action server(s) found. {len(findings)} findings.",
            findings=findings,
            raw_output=json.dumps({"action_servers": actions}, indent=2),
            success=True,
        )
