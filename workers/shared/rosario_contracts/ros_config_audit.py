"""ros_config_audit: audit ROS environment misconfigurations without launching attacks.

Review configuration reachable over the target network and report each weakness. This module is read-only: it does not change state or inject control traffic; it only queries what is already exposed.

  ROS 1 (XML-RPC to the target rosmaster):
    - rosmaster accessible from the network without authentication.
    - /use_sim_time = true (clock is manipulable → exposure to ros_clock_attack).
    - parameters containing credentials, IPs, or system paths (shared heuristic).

  ROS 2 (DDS discovery in the target domain):
    - DDS domain accessible without DDS-Security (SROS2): if nodes can be
      enumerated without credentials, any network participant can discover,
      read, and write.
    - ROS_DOMAIN_ID = 0 (default value, no domain isolation).
    - nodes with use_sim_time = true.

This reconnaissance module covers configuration posture not evaluated by dump/sniff modules. Shared module (`ROS_VERSION="any"`): choose the ROS 1 / ROS 2 branch through params.ros_version using lazy imports."""
from __future__ import annotations

import os
import re
import subprocess
import xml.etree.ElementTree as ET

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
    match_sensitive,
    ROS_NAME_RE,
)
from .module_helpers import is_audit_tool_node

_SEV_ORDER = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]

# OT/fieldbus protocol bridges: their presence connects the ROS network (without auth) to the
# bus industrial y sus PLCs/drives.
_OT_RE = re.compile(
    r"(modbus|opc[_-]?ua|ethercat|canopen|socketcan|profinet|j1939|ros_canopen|mavros)", re.I)


def _detect_ot_bridges(names: list[str]) -> list[Finding]:
    """Detect nodes/topics indicating a ROS↔OT bridge (detection only)."""
    hits = sorted({n for n in names if n and _OT_RE.search(n)})
    if not hits:
        return []
    return [Finding(
        title=f"OT/fieldbus protocol bridge detected ({len(hits)})",
        description=(
            "Nodes/topics indicate a bridge between ROS and an industrial protocol "
            "(Modbus/OPC-UA/EtherCAT/CANopen/PROFINET…). That gateway connects the ROS network (without "
            "with the OT bus and its PLCs/drives: an attacker on ROS can pivot to the physical "
            "process. Audit the OT segment carefully — use the 'Physical-safe' scan profile "
            "(without -sV/-O) to avoid disrupting fragile devices."
        ),
        evidence=", ".join(hits[:20]),
        severity=Severity.MEDIUM,
    )]


def _joint_limit_problems(limit: ET.Element) -> list[str]:
    """Describe the configured joint limits in the original report order."""
    problems: list[str] = []
    if limit.get("effort") in (None, "0", "0.0"):
        problems.append("effort≤0/missing")
    if limit.get("velocity") in (None, "0", "0.0"):
        problems.append("velocity≤0/missing")
    lo, up = limit.get("lower"), limit.get("upper")
    if lo is not None and up is not None:
        try:
            if float(lo) == float(up):
                problems.append("lower==upper")
        except ValueError:
            pass
    return problems


def _audit_urdf(xml_str: str) -> list[Finding]:
    """Check the URDF: revolute/prismatic joints without valid limits → self-damage.

    The URDF requires <limit> for revolute/prismatic joints; its absence (or effort/velocity
    null, or lower==upper) means an out-of-range command can move the joint
    beyond their safe range of motion. This threat is included in the official ROS 2 Threat Model.
    """
    if not xml_str or "<robot" not in xml_str:
        return []
    try:
        root = ET.fromstring(xml_str)
    except ET.ParseError:
        return []
    bad: list[str] = []
    for joint in root.iter("joint"):
        jtype = joint.get("type")
        name = joint.get("name", "?")
        if jtype not in ("revolute", "prismatic"):
            continue  # continuous/fixed/floating do not require <limit>
        limit = joint.find("limit")
        if limit is None:
            bad.append(f"{name} ({jtype}): without <limit>")
            continue
        problems = _joint_limit_problems(limit)
        if problems:
            bad.append(f"{name} ({jtype}): {', '.join(problems)}")
    if not bad:
        return []
    return [Finding(
        title=f"URDF with missing/loose joint limits ({len(bad)} joint(s))",
        description=(
            "The URDF model exposes revolute/prismatic joints without valid position/effort/velocity limits. "
            "An out-of-range control command (e.g. via ros2_inject against the controller) "
            "can move the joint beyond its safe range and damage the robot (self-damage). This threat "
            "included in the official ROS 2 Threat Model."
        ),
        evidence="; ".join(bad[:15]),
        severity=Severity.MEDIUM,
    )]


def _rollup(findings: list[Finding]) -> Severity:
    """Report severity = the highest severity among its findings (INFO if none)."""
    worst = Severity.INFO
    for f in findings:
        if _SEV_ORDER.index(f.severity) > _SEV_ORDER.index(worst):
            worst = f.severity
    return worst


def _flatten(params: dict, prefix: str = "") -> list[tuple[str, object]]:
    out: list[tuple[str, object]] = []
    for k, v in params.items():
        path = f"{prefix}/{k}" if prefix else f"/{k}"
        if isinstance(v, dict):
            out.extend(_flatten(v, path))
        else:
            out.append((path, v))
    return out


class RosConfigAuditModule(AttackModule):
    MODULE_NAME = "ros_config_audit"
    ROS_VERSION = "any"
    PHASE = "recon"
    DEFAULT_DURATION = 10
    DESCRIPTION = "Audit ROS environment misconfigurations (auth, domain, sim_time, secrets, URDF limits, OT bridges) without attacking."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = []

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        if params.ros_version == "1":
            return self._run_ros1(params)
        return self._run_ros2(params)

    # ── ROS 1 · rosmaster XML-RPC ────────────────────────────────────────────
    def _run_ros1(self, params: TargetParams) -> AuditReportSchema:
        from .xmlrpc_utils import xmlrpc_proxy

        master_uri = params.master_uri or f"http://{params.target_ip}:11311"
        self.log.info(f"Auditing ROS 1 configuration at {master_uri}")
        master = xmlrpc_proxy(master_uri)
        try:
            code, msg, tree = master.getParam("/rosario_config_audit", "/")
        except Exception as e:
            raise ConnectionError(f"Could not connect to rosmaster: {e}")
        if code != 1 or not isinstance(tree, dict):
            tree = {}

        flat = _flatten(tree)
        findings: list[Finding] = []

        # Reaching the master from the auditor means it listens on a
        # reachable over the network (not localhost-only) and unauthenticated.
        findings.append(Finding(
            title="rosmaster accessible over the network without authentication",
            description=(
                "The rosmaster accepts XML-RPC requests from any network host without credentials. "
                "Anyone can register/remove nodes, read and write parameters, and orchestrate the graph."
            ),
            evidence=f"master_uri={master_uri} · readable_parameters={len(flat)}",
            severity=Severity.HIGH,
        ))

        # use_sim_time enabled → clock can be manipulated.
        sim = dict(flat).get("/use_sim_time")
        if isinstance(sim, bool) and sim:
            findings.append(Finding(
                title="use_sim_time = true",
                description=(
                    "The system uses simulated time: the clock comes from the /clock topic and can be manipulated by "
                    "any participant (ros_clock_attack). This is a production misconfiguration."
                ),
                evidence="/use_sim_time = True",
                severity=Severity.MEDIUM,
            ))

        # Secrets / IPs / paths in parameters (shared heuristic).
        for path, value in flat:
            hit = match_sensitive(path, str(value))
            if hit:
                severity, label = hit
                findings.append(Finding(
                    title=f"{label} in parameter: {path}",
                    description=f"Parameter '{path}' exposes sensitive configuration in plaintext.",
                    evidence=f"Value: {str(value)[:200]}",
                    severity=severity,
                ))

        # Joint limits in the URDF (/robot_description is a ROS 1 parameter).
        rd = dict(flat).get("/robot_description")
        if isinstance(rd, str):
            findings.extend(_audit_urdf(rd))
        # OT bridges by parameter name (OT nodes often expose namespaced parameters).
        findings.extend(_detect_ot_bridges([p for p, _ in flat]))

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=_rollup(findings),
            summary=f"ROS 1 configuration audit: {len(findings)} finding(s) across {len(flat)} parameters.",
            findings=findings,
            success=True,
        )

    # ── ROS 2 · DDS discovery ───────────────────────────────────────────
    def _run_ros2(self, params: TargetParams) -> AuditReportSchema:
        domain = int(params.ros_domain_id) if params.ros_domain_id is not None else 0
        env = {**os.environ, "ROS_DOMAIN_ID": str(domain)}

        def _ros2(args: list[str], timeout: int = 12) -> str:
            r = subprocess.run(
                ["bash", "-c", f"source /opt/ros/humble/setup.bash && ros2 {' '.join(args)}"],
                capture_output=True, text=True, timeout=timeout, env=env,
            )
            return r.stdout.strip()

        self.log.info(f"Auditing ROS 2 configuration (DOMAIN_ID={domain})")
        nodes_out = _ros2(["node", "list"])
        nodes = [
            n.strip() for n in nodes_out.splitlines()
            if n.strip() and not n.startswith("WARNING") and not is_audit_tool_node(n.strip())
        ]
        findings: list[Finding] = []

        if nodes:
            # Enumerating nodes without credentials = DDS-Security is not enabled in the domain.
            findings.append(Finding(
                title="DDS domain accessible without authentication (SROS2 inactive)",
                description=(
                    "The domain node graph was enumerated without credentials: DDS-Security (SROS2) is not "
                    "enabled. Any network participant can discover, read, and write in the domain."
                ),
                evidence=f"domain={domain} · discovered_nodes={len(nodes)}",
                severity=Severity.HIGH,
            ))
        else:
            findings.append(Finding(
                title="No nodes enumerated in the domain",
                description="The domain exposed no nodes: it may be protected by SROS2 or have no traffic.",
                evidence=f"domain={domain}",
                severity=Severity.INFO, confidence="potential",
            ))

        if domain == 0:
            findings.append(Finding(
                title="ROS_DOMAIN_ID = 0 (no domain isolation)",
                description=(
                    "The robot uses the default domain (0). This does not segment DDS discovery, so "
                    "shares the space with any other participant that does not set its own domain."
                ),
                evidence="ROS_DOMAIN_ID=0",
                severity=Severity.MEDIUM,
            ))

        # Sample use_sim_time per node, with a limit to keep the audit short.
        sim_nodes: list[str] = []
        for node in nodes[:15]:
            # node comes from DDS discovery, not client input — but a
            # a hostile participant could advertise a name with
            # shell metacharacters. _ros2 interpolates args into bash -c, so
            # which is discarded BEFORE use in any subprocess.
            if not ROS_NAME_RE.match(node):
                continue
            try:
                val = _ros2(["param", "get", node, "use_sim_time"], timeout=6)
                if "true" in val.lower():
                    sim_nodes.append(node)
            except Exception:
                continue
        if sim_nodes:
            findings.append(Finding(
                title="Nodes with use_sim_time = true",
                description=(
                    "One or more nodes use simulated time (/clock). Any domain participant can manipulate "
                    "the clock (ros_clock_attack); this is a production misconfiguration."
                ),
                evidence=f"nodes: {', '.join(sim_nodes[:10])}",
                severity=Severity.MEDIUM,
            ))

        # Detect OT/fieldbus bridges through nodes and topics.
        try:
            topics = [t.strip() for t in _ros2(["topic", "list"]).splitlines() if t.strip()]
        except Exception:
            topics = []
        findings.extend(_detect_ot_bridges(nodes + topics))

        # Check URDF joint limits (robot_description in robot_state_publisher).
        try:
            rd = _ros2(["param", "get", "/robot_state_publisher", "robot_description"], timeout=10)
            i = rd.find("<robot")
            if i != -1:
                findings.extend(_audit_urdf(rd[i:]))
        except Exception:
            pass

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=_rollup(findings),
            summary=f"ROS 2 configuration audit: {len(findings)} finding(s) across {len(nodes)} nodes (domain {domain}).",
            findings=findings,
            success=True,
        )
