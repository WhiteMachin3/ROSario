"""
ros2_param_dump: Dump all parameters from all ROS 2 nodes.
Detect sensitive data and relevant security parameters.
"""
from __future__ import annotations

import json
import os
import subprocess

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
    match_sensitive,
    ROS_NAME_RE,
)


def _run(cmd: list[str], env: dict, timeout: int = 20) -> str:
    result = subprocess.run(
        ["bash", "-c", f"source /opt/ros/humble/setup.bash && {' '.join(cmd)}"],
        capture_output=True, text=True, timeout=timeout, env=env,
    )
    return result.stdout.strip()


class ROS2ParamDumpModule(AttackModule):
    MODULE_NAME = "ros2_param_dump"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 5
    DESCRIPTION = "Dump all ROS 2 node parameters and detect sensitive data."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = []

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}

        self.log.info(f"Enumerating nodes (DOMAIN_ID={params.ros_domain_id})...")

        nodes_out = _run(["ros2", "node", "list"], env)
        nodes = [n.strip() for n in nodes_out.splitlines() if n.strip() and not n.startswith("WARNING")]
        self.log.info(f"Nodes found: {len(nodes)}")

        all_params: dict[str, dict] = {}
        findings: list[Finding] = []

        for node in nodes:
            # node comes from DDS discovery (`ros2 node list`), not client input
            # client — but a hostile participant could advertise a name
            # with shell metacharacters. _run interpolates cmd into bash -c,
            # so discard it BEFORE using it in any subprocess.
            if not ROS_NAME_RE.match(node):
                continue
            try:
                # List node parameters
                list_out = _run(["ros2", "param", "list", node], env, timeout=10)
                param_names = [p.strip() for p in list_out.splitlines() if p.strip() and not p.startswith("WARNING") and not p.startswith(node)]

                node_params: dict[str, str] = {}
                for pname in param_names[:50]:  # max 50 params per node
                    if not ROS_NAME_RE.match(pname):
                        continue
                    try:
                        val_out = _run(["ros2", "param", "get", node, pname], env, timeout=5)
                        node_params[pname] = val_out
                    except Exception:
                        node_params[pname] = "<error>"

                if node_params:
                    all_params[node] = node_params
                    self.log.info(f"  {node}: {len(node_params)} parameters")

            except Exception as e:
                self.log.warning(f"Error querying {node}: {e}")

        # Sensitivity analysis
        total_params = sum(len(v) for v in all_params.values())

        if total_params > 0:
            findings.append(
                Finding(
                    title=f"ROS 2 parameters accessible without authentication ({total_params} total)",
                    description="All node parameters are readable by any DDS participant in the domain.",
                    evidence=f"Nodes: {len(all_params)}, Parameters: {total_params}",
                    severity=Severity.HIGH,
                )
            )

        for node, params_dict in all_params.items():
            for pname, value_str in params_dict.items():
                full_path = f"{node}/{pname}"
                hit = match_sensitive(pname, value_str)
                if hit:
                    severity, label = hit
                    findings.append(
                        Finding(
                            title=f"{label} in parameter: {full_path}",
                            description=f"Parameter '{pname}' on node '{node}' may contain sensitive information.",
                            evidence=f"Value: {value_str[:200]}",
                            severity=severity,
                        )
                    )
                    self.log.warning(f"[SENSIBLE] {label} en {full_path}")

        severity = Severity.CRITICAL if any(f.severity == Severity.CRITICAL for f in findings) else \
                   Severity.HIGH if any(f.severity == Severity.HIGH for f in findings) else \
                   Severity.MEDIUM if findings else Severity.INFO

        self.log.success(f"Dump complete: {total_params} parameters, {len(findings)} findings")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"{total_params} parameters across {len(all_params)} nodes. {len(findings)} findings.",
            findings=findings,
            raw_output=json.dumps(all_params, indent=2, ensure_ascii=False),
            success=True,
        )
