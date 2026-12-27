"""ROS 1 reconnaissance module: extract the computation graph through XML-RPC to the rosmaster.

Handles nodes that advertise unreachable addresses (127.0.0.1 or unresolved
hostnames) by probing reachability and, when `force_host_mapping` is provided,
adding host mappings to the worker container's /etc/hosts."""
from __future__ import annotations

import json
import os
import socket
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import urlparse

from rosario_contracts import (
    xmlrpc_proxy,
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
)

CALLER_ID = "/rosario_recon"


def _is_reachable(host: str, port: int, timeout: float = 2.0) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except (OSError, TimeoutError):
        return False


def _resolve_service_types(
    services: list,
    master_uri: str,
) -> dict[str, str]:
    """Resolve service types in parallel using 'rosservice type' subprocess.

    More reliable than raw TCPROS probing because it uses the same mechanism
    as the rosservice CLI tool, which handles all edge cases correctly.
    """
    env = os.environ.copy()
    env["ROS_MASTER_URI"] = master_uri

    def resolve_one(service_name: str) -> tuple[str, str]:
        try:
            r = subprocess.run(
                ["rosservice", "type", service_name],
                capture_output=True,
                text=True,
                timeout=5,
                env=env,
            )
            t = r.stdout.strip()
            return service_name, t if t else "unknown"
        except Exception:
            return service_name, "unknown"

    names = [s[0] for s in services]
    result: dict[str, str] = {}
    with ThreadPoolExecutor(max_workers=min(len(names), 8)) as pool:
        futures = {pool.submit(resolve_one, n): n for n in names}
        for f in as_completed(futures, timeout=60):
            try:
                name, stype = f.result()
                result[name] = stype
            except Exception:
                pass
    return result


import fcntl
import ipaddress
import re as _re

_HOSTNAME_RE = _re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_-]{0,62}(\.[A-Za-z0-9_][A-Za-z0-9_-]{0,62})*$")

# Marker for lines managed by ROSario in /etc/hosts. Allows rewriting
# our entries without touching the container entries.
_HOSTS_MARKER = "# rosario-host-map"


def _apply_host_mapping(mapping: dict[str, str]) -> None:
    """Inject hostname→IP mappings into the worker container /etc/hosts.

    Race-safe and isolated between audits:
      - `flock(LOCK_EX)` serializes the read-modify-write operation across
        concurrent worker child (concurrency=8).
      - Only lines marked with `_HOSTS_MARKER` are rewritten, and among them
        only those for the SAME hostname being set → replaces a
        stale IP from a previous audit instead of accumulating it, without overwriting
        mappings from another concurrent task (other hostnames).

    Strictly validates hostname (RFC 1123) and IP to prevent line injection
    (newlines, spaces) into /etc/hosts.
    """
    valid: dict[str, str] = {}
    for hostname, ip in mapping.items():
        if not isinstance(hostname, str) or not _HOSTNAME_RE.match(hostname):
            continue
        try:
            ipaddress.ip_address(ip)
        except (TypeError, ValueError):
            continue
        valid[hostname] = str(ip)
    if not valid:
        return

    try:
        with open("/etc/hosts", "r+") as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            try:
                lines = f.read().splitlines()
                # Keep everything except our marked lines for
                # the hostnames we are about to (re)write.
                kept = [
                    l for l in lines
                    if not (
                        l.rstrip().endswith(_HOSTS_MARKER)
                        and len(l.split()) >= 2
                        and l.split()[1] in valid
                    )
                ]
                for hostname, ip in valid.items():
                    kept.append(f"{ip} {hostname}  {_HOSTS_MARKER}")
                f.seek(0)
                f.truncate()
                f.write("\n".join(kept) + "\n")
            finally:
                fcntl.flock(f, fcntl.LOCK_UN)
    except PermissionError:
        pass  # Ignore in unprivileged environments


class ROS1ReconModule(AttackModule):
    MODULE_NAME = "ros1_recon"
    ROS_VERSION = "1"
    PHASE = "recon"
    DEFAULT_DURATION = 5
    DESCRIPTION = "Extracts the ROS 1 computation graph via XML-RPC from the rosmaster."
    REQUIRED_PARAMS = []  # master_uri is populated from the target in the backend
    OPTIONAL_PARAMS = ["force_host_mapping"]

    def validate_params(self, params: TargetParams) -> None:
        if not params.master_uri:
            raise ValueError("Required parameter 'master_uri' (e.g. http://192.168.1.50:11311)")

    def run(self, params: TargetParams) -> AuditReportSchema:
        self.log.info(f"Connecting to rosmaster at {params.master_uri}")

        # Apply forced mappings if provided
        if params.force_host_mapping:
            self.log.info(f"Applying /etc/hosts mappings: {params.force_host_mapping}")
            _apply_host_mapping(params.force_host_mapping)

        master = xmlrpc_proxy(params.master_uri)

        try:
            code, msg, state = master.getSystemState(CALLER_ID)
        except Exception as e:
            raise ConnectionError(f"Could not connect to rosmaster: {e}")

        if code != 1:
            raise RuntimeError(f"rosmaster returned code {code}: {msg}")

        publishers, subscribers, services = state
        self.log.info(f"Graph received: {len(publishers)} publishers, {len(subscribers)} subscribers, {len(services)} services")

        # Resolve topic types via getPublishedTopics (returns [[topic, type], ...])
        topic_type_map: dict[str, str] = {}
        try:
            _, _, published = master.getPublishedTopics(CALLER_ID, "/")
            for topic_name, topic_type in published:
                topic_type_map[topic_name] = topic_type
        except Exception as e:
            self.log.warning(f"Could not get published topic types: {e}")

        # For topics without a publisher (subscribers only), query the
        # subscriber node through its XML-RPC API: getSubscriptions() → [[topic, type], ...]
        # This handles cases like /cmd_vel, which has subscribers only.
        if subscribers:
            sub_nodes_seen: set[str] = set()
            for _topic, sub_nodes in subscribers:
                for node_name in sub_nodes:
                    if node_name in sub_nodes_seen:
                        continue
                    sub_nodes_seen.add(node_name)
                    try:
                        code2, _, node_uri = master.lookupNode(CALLER_ID, node_name)
                        if code2 != 1:
                            continue
                        node_proxy = xmlrpc_proxy(node_uri)
                        _, _, subs = node_proxy.getSubscriptions(CALLER_ID)
                        for sub_topic, sub_type in subs:
                            if sub_topic not in topic_type_map:
                                topic_type_map[sub_topic] = sub_type
                    except Exception:
                        pass

        # Extract unique node names
        node_names: set[str] = set()
        for topic_list in [publishers, subscribers, services]:
            for _topic, nodes in topic_list:
                for n in nodes:
                    node_names.add(n)

        # Get global parameters
        try:
            _, _, params_raw = master.getParam(CALLER_ID, "/")
            parameters = params_raw if isinstance(params_raw, dict) else {}
        except Exception:
            parameters = {}

        findings: list[Finding] = []
        unreachable_nodes: list[str] = []

        # Probe reachability for each node
        for node_name in node_names:
            try:
                code2, _, node_uri = master.lookupNode(CALLER_ID, node_name)
                if code2 != 1:
                    continue
                parsed = urlparse(node_uri)
                host = parsed.hostname or ""
                port = parsed.port or 0

                reachable = _is_reachable(host, port)
                if not reachable:
                    self.log.warning(f"Node '{node_name}' has an unreachable URI: {node_uri}")
                    unreachable_nodes.append(node_name)
                    findings.append(
                        Finding(
                            title=f"Zombie node (unreachable): {node_name}",
                            description=f"The rosmaster reports '{node_name}' at {node_uri}, "
                                        f"but that address does not respond from the auditor network. It is a "
                                        f"'zombie' node: registered with the master but with no live XML-RPC server. "
                                        f"Common cause: ROS_IP/ROS_HOSTNAME is misconfigured. Its namespace is also "
                                        f"available for spoofing (node_spoof) without conflicting with the real node.",
                            evidence=f"node_uri: {node_uri} | reachable: False",
                            severity=Severity.HIGH,
                        )
                    )
                else:
                    self.log.info(f"Node '{node_name}' reachable at {node_uri}")
            except Exception as e:
                self.log.warning(f"Error querying node {node_name}: {e}")

        # Build structured graph
        topic_map: dict[str, dict] = {}
        for topic, pub_nodes in publishers:
            if topic not in topic_map:
                topic_map[topic] = {
                    "name": topic,
                    "type": topic_type_map.get(topic, "unknown"),
                    "publishers": [],
                    "subscribers": [],
                }
            topic_map[topic]["publishers"].extend(pub_nodes)

        for topic, sub_nodes in subscribers:
            if topic not in topic_map:
                topic_map[topic] = {
                    "name": topic,
                    "type": topic_type_map.get(topic, "unknown"),
                    "publishers": [],
                    "subscribers": [],
                }
            topic_map[topic]["subscribers"].extend(sub_nodes)

        # Find critical topics
        critical_topics = ["/cmd_vel", "/cmd_vel_stamped", "/move_base_simple/goal"]
        for topic_name, topic_data in topic_map.items():
            if any(ct in topic_name for ct in critical_topics):
                findings.append(
                    Finding(
                        title=f"Exposed motion topic: {topic_name}",
                        description=f"Topic {topic_name} is accessible without authentication. "
                                    f"Any node on the network can publish motion commands.",
                        evidence=f"Publishers: {topic_data['publishers']}",
                        severity=Severity.CRITICAL,
                    )
                )

        # Resolve service types via rosservice type (parallel subprocesses)
        if services:
            self.log.info(f"Resolving types for {len(services)} services...")
            svc_types = _resolve_service_types(services, params.master_uri)
        else:
            svc_types = {}
        service_list = [
            {"name": s[0], "type": svc_types.get(s[0], "unknown"), "providers": s[1]}
            for s in services
        ]

        # General exposure finding
        if node_names:
            findings.append(
                Finding(
                    title=f"Exposed ROS 1 computation graph ({len(node_names)} nodes)",
                    description="The rosmaster does not require authentication. The full computation graph "
                                "is accessible to any machine on the network.",
                    evidence=f"Nodes: {sorted(node_names)}",
                    severity=Severity.HIGH,
                )
            )

        zombie_set = set(unreachable_nodes)
        graph = {
            "nodes": [
                {"name": n, "publishes": [], "subscribes": [], "is_zombie": n in zombie_set}
                for n in sorted(node_names)
            ],
            "topics": list(topic_map.values()),
            "services": service_list,
            "parameters": parameters,
        }

        # Enrich nodes with their topics
        for topic_name, topic_data in topic_map.items():
            for node in graph["nodes"]:
                if node["name"] in topic_data["publishers"]:
                    node["publishes"].append(topic_name)
                if node["name"] in topic_data["subscribers"]:
                    node["subscribes"].append(topic_name)

        severity = Severity.CRITICAL if any(f.severity == Severity.CRITICAL for f in findings) else Severity.HIGH

        if unreachable_nodes:
            self.log.warning(f"Nodes with unreachable addresses: {unreachable_nodes}")

        self.log.success(f"ROS 1 reconnaissance complete: {len(node_names)} nodes, {len(topic_map)} topics")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"Extracted ROS 1 graph: {len(node_names)} nodes, {len(topic_map)} topics. "
                    f"{len(unreachable_nodes)} node(s) with unreachable addresses.",
            findings=findings,
            raw_output=json.dumps(graph, indent=2),
            success=True,
        )
