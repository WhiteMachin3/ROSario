"""
ros2_secure_probe: estimates whether SROS2/DDS-Security is active in the ROS 2 domain.

Honest limitation: the only signals available without deploying an RTPS parser of the
SEC_PREFIX/SEC_POSTFIX submessages are active probes from the worker itself (`ros2 node list`,
`ros2 topic pub`) — not a check of the target wire. A target with SROS2 in
*Enforce* mode (rejecting participants without certificates) still returns nodes in `ros2 node list`
if it shares `ros_domain_id` with other lab bots: DDS discovery covers the entire domain,
not individual IPs — any participant in the same domain_id is visible, whether or not it is the target
using the selected mode. Therefore this module does NOT escalate to CRITICAL/HIGH based only on these signals; they are
indicative, not conclusive. For a reliable verdict, cross-check with wire evidence
(`ros2_dds_sniffer`) or the configuration record (`ros_config_audit`).
"""
from __future__ import annotations

import json
import os
import subprocess

from rosario_contracts import AttackModule, AuditReportSchema, Finding, Severity, TargetParams

# Limit severity to avoid false critical findings caused by inconclusive probe results.
_MAX_RELIABLE_SEVERITY = Severity.LOW


def _run_bash(cmd: str, env: dict, timeout: int = 15) -> tuple[str, str]:
    result = subprocess.run(
        ["bash", "-c", f"source /opt/ros/humble/setup.bash && {cmd}"],
        capture_output=True, text=True, timeout=timeout, env=env,
    )
    return result.stdout.strip(), result.stderr.strip()


class ROS2SecureProbeModule(AttackModule):
    MODULE_NAME = "ros2_secure_probe"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 10
    DESCRIPTION = "List nodes and publish to a test topic from the worker; does not verify remote configuration."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = []

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}

        self.log.info(f"Checking DDS security in domain_id={params.ros_domain_id}...")

        findings: list[Finding] = []
        evidence: dict = {}

        # 1. Check ROS_SECURITY_* environment variables.
        security_vars = {
            "ROS_SECURITY_ENABLE": os.environ.get("ROS_SECURITY_ENABLE", "NOT_SET"),
            "ROS_SECURITY_STRATEGY": os.environ.get("ROS_SECURITY_STRATEGY", "NOT_SET"),
            "ROS_SECURITY_KEYSTORE": os.environ.get("ROS_SECURITY_KEYSTORE", "NOT_SET"),
        }
        evidence["security_env_vars"] = security_vars

        # sros2_enabled describes the WORKER environment (not the target) — it is only used for
        # informational logs/summaries, never to determine finding severity.
        sros2_enabled = security_vars.get("ROS_SECURITY_ENABLE", "").upper() in ("TRUE", "1")

        # 2. Try listing nodes without credentials. Indicative, NOT conclusive (ver
        # limitation in the module docstring) — cap at _MAX_RELIABLE_SEVERITY.
        nodes_out, nodes_err = _run_bash("ros2 node list", env)
        nodes = [n for n in nodes_out.splitlines() if n.strip() and not n.startswith("WARNING")]

        evidence["nodes_accessible_without_credentials"] = len(nodes) > 0
        evidence["nodes_found"] = nodes

        if len(nodes) > 0:
            self.log.warning(f"Listed {len(nodes)} nodes without DDS credentials (indicative signal)")
            findings.append(
                Finding(
                    title="ROS 2 nodes discoverable without credentials (indicative signal)",
                    description=f"Discovered {len(nodes)} nodes without presenting credentials "
                                f"SROS2. This does NOT by itself confirm that the domain is open: "
                                f"DDS discovery covers the full domain (not individual IPs), so it may include "
                                f"participants from other hosts in the same ros_domain_id, and a domain with "
                                f"SROS2 in Enforce mode may remain visible in discovery while "
                                f"blocking data access. Confirm with wire evidence "
                                f"(`ros2_dds_sniffer`) before assuming DDS-Security is absent.",
                    evidence=f"Nodes: {nodes[:10]}",
                    severity=_MAX_RELIABLE_SEVERITY,
                )
            )
        else:
            self.log.info("Could not list nodes — DDS-Security may be active, or no nodes may be active")
            findings.append(
                Finding(
                    title="No discoverable nodes from the worker",
                    description="No nodes were discovered without credentials. The domain may have "
                                "SROS2/DDS-Security configured, or there may simply be no active nodes in "
                                "this ros_domain_id — both explanations are equally plausible given "
                                "this signal.",
                    evidence=f"ROS_SECURITY_ENABLE (worker)={security_vars['ROS_SECURITY_ENABLE']}",
                    severity=Severity.INFO,
                )
            )

        # 3. Check whether topics can be published without restriction. Same caveat as above.
        pub_test_out, pub_test_err = _run_bash(
            "timeout 3 ros2 topic pub --once /rosario_probe_test std_msgs/msg/String '{data: test}' 2>&1 || true",
            env, timeout=8
        )
        evidence["publish_without_auth"] = "error" not in pub_test_out.lower() and "denied" not in pub_test_out.lower()

        if evidence["publish_without_auth"] and nodes:
            findings.append(
                Finding(
                    title="Publishing to topics without apparent rejection (indicative signal)",
                    description="Publishing to a test topic created by this worker succeeded without receiving an error or "
                                "'denied' explicit denial. This does not prove that the target will accept/process "
                                "that traffic: the worker's own DDS does not reliably report rejections at the "
                                "application level. Confirm using wire evidence.",
                    evidence=pub_test_out[:200],
                    severity=_MAX_RELIABLE_SEVERITY,
                )
            )

        severity = max((f.severity for f in findings), key=list(Severity).index, default=Severity.INFO)

        self.log.success(f"Probe complete: SROS2 {'not detected' if not sros2_enabled else 'detected'} on the worker")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"SROS2/DDS-Security: {len(nodes)} node(s) discoverable without credentials (indicative "
                    f"indicative, not conclusive — see findings). {len(findings)} findings.",
            findings=findings,
            raw_output=json.dumps(evidence, indent=2),
            success=True,
        )
