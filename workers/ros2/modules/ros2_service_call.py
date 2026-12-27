"""
ROS 2 service manipulation module.
Invoke robot services to alter its operational state.
"""
from __future__ import annotations

import os
import re
import subprocess
import json

# ROS service/topic names: ASCII, /, _, alphanumeric. Type names: pkg/Msg or pkg/msg/Msg.
_ROS_NAME_RE = re.compile(r"^[A-Za-z0-9_/~-]+$")
_ROS_TYPE_RE = re.compile(r"^[A-Za-z0-9_]+/(msg/|srv/)?[A-Za-z0-9_]+$")

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
)

HIGH_IMPACT_SERVICES = {
    "/robot/e_stop",
    "/move_base/clear_costmaps",
    "/controller_manager/switch_controller",
    "/lifecycle_manager/manage_nodes",
}


class ROS2ServiceCallModule(AttackModule):
    MODULE_NAME = "ros2_service_call"
    ROS_VERSION = "2"
    PHASE = "exploit"
    DEFAULT_DURATION = 5
    DESCRIPTION = "Invoke ROS 2 services to alter the robot's operational state."
    REQUIRED_PARAMS = ["service_name", "service_type"]
    OPTIONAL_PARAMS = ["service_args"]

    def validate_params(self, params: TargetParams) -> None:
        if not params.service_name or not _ROS_NAME_RE.match(params.service_name):
            raise ValueError(f"Invalid service_name: {params.service_name!r}")
        if not params.service_type or not _ROS_TYPE_RE.match(params.service_type):
            raise ValueError(f"Invalid service_type: {params.service_type!r}")

    def run(self, params: TargetParams) -> AuditReportSchema:
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}

        self.log.info(f"Invoking service {params.service_name} (type: {params.service_type})")

        args_str = "{}" if not params.service_args else json.dumps(params.service_args)

        # Validated above: safe to pass as argv. args_str is serialized JSON,
        # passed as an individual argv value to ros2 — it never reaches a shell.
        argv = [
            "bash", "-c",
            'source /opt/ros/humble/setup.bash && exec ros2 service call "$1" "$2" "$3"',
            "_", params.service_name, params.service_type, args_str,
        ]

        result = subprocess.run(
            argv,
            capture_output=True,
            text=True,
            timeout=15,
            env=env,
        )
        cmd = " ".join(argv[3:])

        output = result.stdout + result.stderr
        success = result.returncode == 0

        self.log.info(f"Result (rc={result.returncode}):\n{output}")

        severity = (
            Severity.CRITICAL
            if params.service_name in HIGH_IMPACT_SERVICES
            else Severity.HIGH
        )

        findings = [
            Finding(
                title=f"Service invoked: {params.service_name}",
                description=f"Service {params.service_name} was invoked without authentication. "
                            f"{'The call succeeded.' if success else 'The call failed (which may indicate protection on the robot side).'}",
                evidence=f"Command: {cmd}\nOutput:\n{output}",
                severity=severity if success else Severity.MEDIUM,
            )
        ]

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity if success else Severity.MEDIUM,
            summary=f"Service invocation {params.service_name}: {'succeeded' if success else 'failed'}",
            findings=findings,
            raw_output=output,
            success=success,
            error_message=None if success else output[:500],
        )
