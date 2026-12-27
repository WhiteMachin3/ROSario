"""
ros2_dark_domain: enumerates all 233 valid DDS domain IDs (0–232), searching for
ROS 2 nodes that evade standard discovery by publishing on a different domain_id
different from the target-configured domain. The operator's `ros2 node/topic list`
only sees the active domain — a node deliberately placed on another domain_id
is invisible to that standard audit surface while remaining reachable on
the same LAN.

For each domain_id, open an isolated rclpy context and wait for a 500 ms
SPDP discovery window (spin_once) — without invoking the `ros2` CLI (much slower
due to sourcing and process startup overhead), directly through rclpy so all
233 domains can be checked in a reasonable amount of time.
"""
from __future__ import annotations

import json

from rosario_contracts import AttackModule, AuditReportSchema, Finding, Severity, TargetParams
from rosario_contracts.module_helpers import is_audit_tool_node

_MAX_DOMAIN_ID = 232  # maximum valid DDS value (OMG spec)
_PROBE_TIMEOUT_SEC = 0.5
_PROBE_NODE_NAME = "rosario_dark_domain_probe"


class ROS2DarkDomainModule(AttackModule):
    MODULE_NAME = "ros2_dark_domain"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 180
    DESCRIPTION = (
        "Enumerate all 233 DDS domain IDs (0-232), searching for ROS 2 nodes that "
        "evade standard discovery by publishing on a different domain_id "
        "from the target-configured domain."
    )
    REQUIRED_PARAMS: list[str] = []
    OPTIONAL_PARAMS: list[str] = []

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        import rclpy
        from rclpy.context import Context
        from rclpy.executors import SingleThreadedExecutor

        configured_domain = int(params.ros_domain_id)

        self.log.info(
            f"Enumerating {_MAX_DOMAIN_ID + 1} DDS domain IDs "
            f"(configured: {configured_domain})..."
        )

        responsive: dict[int, list[str]] = {}
        last_pct = -5

        for domain_id in range(0, _MAX_DOMAIN_ID + 1):
            ctx = Context()
            try:
                rclpy.init(context=ctx, domain_id=domain_id)
                node = rclpy.create_node(_PROBE_NODE_NAME, context=ctx)
                # rclpy.spin_once() without an explicit executor uses the GLOBAL executor
                # (bound to rclpy's default context, not ours) — with a
                # own Context() per domain, this raises AttributeError in
                # guard_condition. Each domain needs its own executor bound to
                # its own context.
                executor = SingleThreadedExecutor(context=ctx)
                executor.add_node(node)
                executor.spin_once(timeout_sec=_PROBE_TIMEOUT_SEC)
                names = [
                    f"{ns.rstrip('/')}/{name}"
                    for name, ns in node.get_node_names_and_namespaces()
                    if name != _PROBE_NODE_NAME
                    and not is_audit_tool_node(f"{ns.rstrip('/')}/{name}")
                ]
                if names:
                    responsive[domain_id] = names
                executor.remove_node(node)
                node.destroy_node()
            except Exception as e:
                self.log.warning(f"Domain {domain_id}: probe failed ({e})")
            finally:
                try:
                    rclpy.shutdown(context=ctx)
                except Exception:
                    pass

            pct = int(100 * (domain_id + 1) / (_MAX_DOMAIN_ID + 1))
            if pct - last_pct >= 5:
                self.log.progress((domain_id + 1) / (_MAX_DOMAIN_ID + 1), f"domain {domain_id}/{_MAX_DOMAIN_ID}")
                last_pct = pct

        undocumented = {d: n for d, n in responsive.items() if d != configured_domain}

        findings: list[Finding] = []
        evidence = {
            "configured_domain_id": configured_domain,
            "responsive_domains": {str(d): n for d, n in responsive.items()},
            "undocumented_domains": {str(d): n for d, n in undocumented.items()},
        }

        if undocumented:
            domain_list = sorted(undocumented)
            self.log.warning(f"Nodes in undocumented domain(s): {domain_list}")
            findings.append(
                Finding(
                    title=f"ROS 2 nodes in undocumented DDS domain(s): {domain_list}",
                    description=(
                        f"Nodes responding to SPDP discovery were detected on "
                        f"{len(undocumented)} domain_id(s) different from the configured "
                        f"({configured_domain}). The operator's `ros2 node/topic list` only "
                        f"sees the active domain — these nodes are invisible to the audit "
                        f"despite being on the same LAN."
                    ),
                    evidence="; ".join(f"domain {d}: {', '.join(n)}" for d, n in sorted(undocumented.items())),
                    severity=Severity.HIGH,
                    confidence="confirmed",
                )
            )
            severity = Severity.HIGH
            summary = f"{len(undocumented)} undocumented DDS domain(s) with active nodes: {domain_list}"
        elif responsive:
            findings.append(
                Finding(
                    title="Only the configured domain has nodes",
                    description=(
                        f"Only the configured domain_id ({configured_domain}) responded "
                        f"with nodes. No evidence of hidden domains."
                    ),
                    evidence=f"responsive_domains={sorted(responsive)}",
                    severity=Severity.INFO,
                )
            )
            severity = Severity.INFO
            summary = f"Only configured domain ({configured_domain}) has nodes — no hidden domains."
        else:
            findings.append(
                Finding(
                    title="No nodes detected in any domain",
                    description="No ROS 2 nodes were detected in any of the 233 probed domain_ids.",
                    evidence="",
                    severity=Severity.INFO,
                )
            )
            severity = Severity.INFO
            summary = "No nodes detected in any domain_id probed."

        self.log.success(f"Enumeration complete: {len(responsive)}/{_MAX_DOMAIN_ID + 1} domains with nodes.")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=summary,
            findings=findings,
            raw_output=json.dumps(evidence, indent=2),
            success=True,
        )
