"""
ROS 2 reconnaissance module: extracts the complete computation graph
using native rclpy APIs (without subprocesses or parsing the `ros2` CLI).
"""
from __future__ import annotations

import json
import os
from typing import Any

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
)


def extract_graph(domain_id: int, log, settle: float = 4.0) -> dict[str, Any]:
    """Extract the ROS 2 computation graph using native rclpy APIs (without subprocess
    or CLI parsing). This is faster and more robust: parsing stdout from `ros2 ...` era
    was fragile across distros and caused TimeoutExpired under load (debilidad T-3)."""
    import time

    import rclpy
    from rclpy.action import (
        get_action_names_and_types,
        get_action_client_names_and_types_by_node,
        get_action_server_names_and_types_by_node,
    )

    os.environ["ROS_DOMAIN_ID"] = str(domain_id)
    log.info(f"Extracting graph (native rclpy) with ROS_DOMAIN_ID={domain_id}")

    rclpy.init()
    node = rclpy.create_node("rosario_recon")
    try:
        # Allow DDS discovery to populate the graph before querying it.
        deadline = time.time() + settle
        while time.time() < deadline:
            rclpy.spin_once(node, timeout_sec=0.2)

        def _full(name: str, ns: str) -> str:
            ns = (ns or "/").rstrip("/")
            return f"{ns}/{name}" if ns else f"/{name}"

        specs = [(n, ns) for n, ns in node.get_node_names_and_namespaces() if n != "rosario_recon"]
        log.info(f"Nodes discovered: {len(specs)}")

        # Just as per-node pubs/subs (below) resolve publishers/
        # subscribers for each topic; here, cross-reference services/actions
        # per-node calls resolve `providers`/`servers`/`clients` — previously,
        # these were always empty ([]) because rclpy has no global equivalent
        # to ROS 1 `getSystemState()`; it exposes only per-node calls.
        nodes = []
        node_services: dict[str, list[str]] = {}
        node_action_servers: dict[str, list[str]] = {}
        node_action_clients: dict[str, list[str]] = {}
        for name, ns in specs:
            full = _full(name, ns)
            try:
                pubs = [t for t, _ in node.get_publisher_names_and_types_by_node(name, ns)]
                subs = [t for t, _ in node.get_subscriber_names_and_types_by_node(name, ns)]
            except Exception:
                pubs, subs = [], []
            nodes.append({"name": full, "publishes": pubs, "subscribes": subs})
            try:
                node_services[full] = [s for s, _ in node.get_service_names_and_types_by_node(name, ns)]
            except Exception:
                node_services[full] = []
            try:
                node_action_servers[full] = [
                    a for a, _ in get_action_server_names_and_types_by_node(node, name, ns)
                ]
            except Exception:
                node_action_servers[full] = []
            try:
                node_action_clients[full] = [
                    a for a, _ in get_action_client_names_and_types_by_node(node, name, ns)
                ]
            except Exception:
                node_action_clients[full] = []

        topics = []
        for tname, ttypes in node.get_topic_names_and_types():
            topics.append({
                "name": tname,
                "type": ttypes[0] if ttypes else "",
                "publishers": [n["name"] for n in nodes if tname in n["publishes"]],
                "subscribers": [n["name"] for n in nodes if tname in n["subscribes"]],
            })

        services = [
            {
                "name": sname,
                "type": stypes[0] if stypes else "",
                "providers": [n for n, svcs in node_services.items() if sname in svcs],
            }
            for sname, stypes in node.get_service_names_and_types()
        ]

        actions: list[dict] = []
        try:
            for aname, atypes in get_action_names_and_types(node):
                actions.append({
                    "name": aname,
                    "type": atypes[0] if atypes else "",
                    "servers": [n for n, acts in node_action_servers.items() if aname in acts],
                    "clients": [n for n, acts in node_action_clients.items() if aname in acts],
                })
        except Exception as e:
            log.warning(f"Could not enumerate actions: {e}")

        # Per-node parameter names via the ListParameters service (best-effort, bounded).
        parameters: dict[str, list[str]] = {}
        try:
            from rcl_interfaces.srv import ListParameters
            for name, ns in specs[:30]:
                full = _full(name, ns)
                cli = node.create_client(ListParameters, f"{full}/list_parameters")
                try:
                    if cli.wait_for_service(timeout_sec=0.5):
                        fut = cli.call_async(ListParameters.Request())
                        rclpy.spin_until_future_complete(node, fut, timeout_sec=1.5)
                        res = fut.result()
                        if res is not None:
                            parameters[full] = list(res.result.names)
                finally:
                    node.destroy_client(cli)
        except Exception as e:
            log.warning(f"Could not enumerate parameters: {e}")

        return {
            "nodes": nodes,
            "topics": topics,
            "services": services,
            "actions": actions,
            "parameters": parameters,
        }
    finally:
        node.destroy_node()
        rclpy.shutdown()


class ROS2ReconModule(AttackModule):
    MODULE_NAME = "ros2_recon"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 5
    DESCRIPTION = "Extract the complete ROS 2 computation graph (nodes, topics, services, parameters)."
    REQUIRED_PARAMS = []
    OPTIONAL_PARAMS = []

    def validate_params(self, params: TargetParams) -> None:
        pass  # Only needs ros_domain_id, which has a default value

    def run(self, params: TargetParams) -> AuditReportSchema:
        self.log.info(f"Starting ROS 2 reconnaissance against {params.target_ip} (domain_id={params.ros_domain_id})")

        graph = extract_graph(params.ros_domain_id, self.log, settle=min(max(params.duration_seconds, 3), 8))

        findings: list[Finding] = []

        # Finding: motion topics advertised in the DDS graph. Their
        # visibility does not prove DDS policies allow writes.
        critical_topics = ["/cmd_vel", "/cmd_vel_stamped", "/move_base_simple/goal"]
        for t in graph["topics"]:
            if any(ct in t["name"] for ct in critical_topics):
                findings.append(
                    Finding(
                        title=f"Advertised motion topic: {t['name']}",
                        description=f"Topic {t['name']} (type: {t['type']}) is visible in the DDS graph. "
                                    "Visibility does not confirm write permission or that the robot accepts "
                                    "an injected message; DDS/SROS2 policies may restrict publishing.",
                        evidence=f"Publishers: {t['publishers']}\nSubscribers: {t['subscribers']}",
                        severity=Severity.HIGH,
                        confidence="likely",
                    )
                )

        # Finding: exposed control nodes
        if graph["nodes"]:
            findings.append(
                Finding(
                    title=f"Exposed computation graph ({len(graph['nodes'])} nodes)",
                    description="The ROS 2 system does not require authentication to query its internal topology. "
                                "An attacker can fully map the robot architecture.",
                    evidence=f"Nodes: {[n['name'] for n in graph['nodes']]}",
                    severity=Severity.HIGH,
                )
            )

        self.log.success(
            f"Graph extracted: {len(graph['nodes'])} nodes, "
            f"{len(graph['topics'])} topics, {len(graph['services'])} services"
        )

        severity = (
            Severity.CRITICAL if any(f.severity == Severity.CRITICAL for f in findings)
            else Severity.HIGH if findings
            else Severity.INFO
        )

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"ROS 2 graph extracted: {len(graph['nodes'])} nodes, {len(graph['topics'])} topics. "
                    f"{'Critical topics exposed.' if any(f.severity == Severity.CRITICAL for f in findings) else ''}",
            findings=findings,
            raw_output=json.dumps(graph, indent=2),
            success=True,
        )
