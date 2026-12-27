"""
ros1_param_dump: Extracts all parameters from the ROS 1 parameter server.
Detects potential credentials, hardcoded IPs, and sensitive paths.
"""
from __future__ import annotations

import json

from rosario_contracts import (
    xmlrpc_proxy,
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
    match_sensitive,
)

CALLER_ID = "/rosario_param_dump"


def _flatten_params(params: dict, prefix: str = "") -> list[tuple[str, object]]:
    """Flatten the parameter tree into (path, value) pairs."""
    result = []
    for k, v in params.items():
        path = f"{prefix}/{k}" if prefix else f"/{k}"
        if isinstance(v, dict):
            result.extend(_flatten_params(v, path))
        else:
            result.append((path, v))
    return result


class ROS1ParamDumpModule(AttackModule):
    MODULE_NAME = "ros1_param_dump"
    ROS_VERSION = "1"
    PHASE = "recon"
    DEFAULT_DURATION = 5
    DESCRIPTION = "Dumps all ROS 1 server parameters and detects sensitive data."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = []

    def validate_params(self, params: TargetParams) -> None:
        if not params.master_uri:
            raise ValueError("Required parameter 'master_uri'")

    def run(self, params: TargetParams) -> AuditReportSchema:
        self.log.info(f"Connecting to ROS 1 parameter server at {params.master_uri}")

        master = xmlrpc_proxy(params.master_uri)

        try:
            code, msg, param_tree = master.getParam(CALLER_ID, "/")
        except Exception as e:
            raise ConnectionError(f"Could not connect to rosmaster: {e}")

        if code != 1:
            raise RuntimeError(f"getParam returned code {code}: {msg}")

        if not isinstance(param_tree, dict):
            param_tree = {}

        flat_params = _flatten_params(param_tree)
        self.log.info(f"Retrieved {len(flat_params)} parameters")

        findings: list[Finding] = []

        # General finding
        if flat_params:
            findings.append(
                Finding(
                    title=f"ROS 1 parameter server accessible ({len(flat_params)} parameters)",
                    description="The ROS 1 parameter server does not require authentication. "
                                "Any node can read and write all system parameters.",
                    evidence=f"Total parameters: {len(flat_params)}",
                    severity=Severity.HIGH,
                )
            )

        # Search for sensitive data (shared ROS 1/ROS 2 heuristic).
        for param_path, value in flat_params:
            value_str = str(value)
            hit = match_sensitive(param_path, value_str)
            if hit:
                severity, label = hit
                findings.append(
                    Finding(
                        title=f"{label} in parameter: {param_path}",
                        description=f"Parameter '{param_path}' may contain sensitive information.",
                        evidence=f"Value: {value_str[:200]}",
                        severity=severity,
                    )
                )
                self.log.warning(f"[SENSITIVE] {label} at {param_path}: {value_str[:100]}")

        severity = Severity.CRITICAL if any(f.severity == Severity.CRITICAL for f in findings) else \
                   Severity.HIGH if any(f.severity == Severity.HIGH for f in findings) else Severity.MEDIUM

        self.log.success(f"Dump complete: {len(flat_params)} parameters, {len(findings)} findings")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"{len(flat_params)} parameters extracted. {len(findings)} findings.",
            findings=findings,
            raw_output=json.dumps(
                {"parameters": {p: str(v) for p, v in flat_params}},
                indent=2,
                ensure_ascii=False,
            ),
            success=True,
        )
