"""robot_fingerprint: identify robot make/model from topic, node, and type patterns. Works with ROS 1 and ROS 2 using a dictionary of known signatures."""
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
    xmlrpc_proxy,
)

# Firmas: {robot_id: {"name", "vendor", "topics": [must_contain_any], "nodes": [must_contain_any], "confidence_boost"}}
ROBOT_SIGNATURES = [
    {
        "id": "turtlebot3",
        "name": "TurtleBot3",
        "vendor": "ROBOTIS",
        "topics": ["/scan", "/odom", "/cmd_vel", "/imu"],
        "nodes": ["turtlebot3", "tb3"],
        "params": [],
        "min_topic_matches": 3,
    },
    {
        "id": "turtlebot2",
        "name": "TurtleBot2 / Kobuki",
        "vendor": "ROBOTIS / iRobot",
        "topics": ["/mobile_base/commands/velocity", "/mobile_base/sensors/imu_data", "/odom"],
        "nodes": ["kobuki", "turtlebot"],
        "params": [],
        "min_topic_matches": 2,
    },
    {
        "id": "ur5e",
        "name": "Universal Robots UR5e",
        "vendor": "Universal Robots",
        "topics": ["/joint_states", "/scaled_pos_joint_traj_controller", "/ur_hardware_interface"],
        "nodes": ["ur_robot_driver", "ur5e", "ur_ros2"],
        "params": [],
        "min_topic_matches": 1,
        # Known CVEs for the arm PolyScope controller (not the ROS driver):
        # citation to verify the version, not confirmation of exploitability —
        # the fingerprint cannot read the PolyScope version through ROS.
        "cves": [
            "CVE-2026-8153 (CVSS 9.8) — PolyScope <5.25.1: OS command injection "
            "unauthenticated via the Dashboard Server (port 29999)",
        ],
    },
    {
        "id": "spot",
        "name": "Boston Dynamics Spot",
        "vendor": "Boston Dynamics",
        "topics": ["/spot/odometry", "/spot/cmd_vel", "/spot/body_pose", "/spot/status/feet"],
        "nodes": ["spot_ros", "spot_driver"],
        "params": [],
        "min_topic_matches": 2,
    },
    {
        "id": "husky",
        "name": "Clearpath Husky",
        "vendor": "Clearpath Robotics",
        "topics": ["/husky_velocity_controller", "/odometry/filtered", "/twist_mux"],
        "nodes": ["husky", "clearpath"],
        "params": [],
        "min_topic_matches": 1,
    },
    {
        "id": "jackal",
        "name": "Clearpath Jackal",
        "vendor": "Clearpath Robotics",
        "topics": ["/jackal_velocity_controller", "/navsat", "/imu/data"],
        "nodes": ["jackal"],
        "params": [],
        "min_topic_matches": 1,
    },
    {
        "id": "dji_ros",
        "name": "DJI Drone (ros-dji-sdk)",
        "vendor": "DJI",
        "topics": ["/dji_sdk/flight_status", "/dji_sdk/gps_position", "/dji_sdk/velocity"],
        "nodes": ["dji_sdk"],
        "params": [],
        "min_topic_matches": 1,
    },
    {
        "id": "generic_nav",
        "name": "Generic robot with a navigation stack",
        "vendor": "Unknown",
        "topics": ["/move_base", "/cmd_vel", "/map", "/odom", "/scan"],
        "nodes": ["move_base", "amcl", "navigation"],
        "params": [],
        "min_topic_matches": 3,
    },
]


def _fingerprint(topics: list[str], nodes: list[str]) -> list[dict]:
    matches = []
    topics_lower = [t.lower() for t in topics]
    nodes_lower = [n.lower() for n in nodes]

    for sig in ROBOT_SIGNATURES:
        topic_hits = sum(1 for t in sig["topics"] if any(t.lower() in tl for tl in topics_lower))
        node_hits = sum(1 for n in sig["nodes"] if any(n.lower() in nl for nl in nodes_lower))

        if topic_hits >= sig["min_topic_matches"] or (node_hits > 0 and topic_hits > 0):
            confidence = min(100, int((topic_hits / len(sig["topics"])) * 70 + (node_hits > 0) * 30))
            matches.append({
                "robot": sig["name"],
                "vendor": sig["vendor"],
                "id": sig["id"],
                "confidence": confidence,
                "topic_hits": topic_hits,
                "node_hits": node_hits,
                "cves": sig.get("cves", []),
            })

    return sorted(matches, key=lambda x: x["confidence"], reverse=True)


class RobotFingerprintModule(AttackModule):
    MODULE_NAME = "robot_fingerprint"
    ROS_VERSION = "any"
    PHASE = "recon"
    DEFAULT_DURATION = 10
    DESCRIPTION = "Identify the robot make/model from topic and node patterns."
    REQUIRED_PARAMS = []  # ros_version is inferred from the target in the backend
    OPTIONAL_PARAMS = []

    def validate_params(self, params: TargetParams) -> None:
        if params.ros_version not in ("1", "2"):
            raise ValueError("ros_version must be '1' o '2'")

    def run(self, params: TargetParams) -> AuditReportSchema:
        topics: list[str] = []
        nodes: list[str] = []
        scope: str

        if params.ros_version == "1":
            scope = f"ROS 1 master {params.master_uri}"
            self.log.info(f"Fingerprinting ROS 1 at {params.master_uri}...")
            if not params.master_uri:
                raise ValueError("master_uri is required for ROS 1")
            master = xmlrpc_proxy(params.master_uri)
            try:
                code, _, state = master.getSystemState("/rosario_fp")
                if code == 1:
                    publishers, subscribers, services = state
                    for topic_list in [publishers, subscribers, services]:
                        for topic, node_list in topic_list:
                            topics.append(topic)
                            nodes.extend(node_list)
                    topics = list(set(topics))
                    nodes = list(set(nodes))
            except Exception as e:
                raise ConnectionError(f"Could not connect to rosmaster: {e}")

        else:
            scope = f"ROS 2 DDS domain {params.ros_domain_id}"
            self.log.info(f"Fingerprinting ROS 2 (domain_id={params.ros_domain_id})...")
            env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}

            def _bash(cmd: str) -> str:
                r = subprocess.run(
                    ["bash", "-c", f"source /opt/ros/humble/setup.bash && {cmd}"],
                    capture_output=True, text=True, timeout=15, env=env,
                )
                return r.stdout.strip()

            nodes_out = _bash("ros2 node list")
            topics_out = _bash("ros2 topic list")
            nodes = [n.strip() for n in nodes_out.splitlines() if n.strip() and not n.startswith("WARNING")]
            topics = [t.strip() for t in topics_out.splitlines() if t.strip() and not t.startswith("WARNING")]

        self.log.info(f"Collected {len(topics)} topics, {len(nodes)} nodes")

        matches = _fingerprint(topics, nodes)
        findings: list[Finding] = []

        if matches:
            best = matches[0]
            self.log.warning(f"Robot identified: {best['robot']} ({best['vendor']}) — confidence {best['confidence']}%")
            findings.append(
                Finding(
                    title=f"Robot candidate in visible graph: {best['robot']} ({best['vendor']})",
                    description=(
                        f"The visible pattern in {scope} matches {best['robot']} with confidence "
                        f"{best['confidence']}%. Enumeration covers the entire master/domain and does not "
                        "prove that the hardware is hosted at the selected target IP. "
                        "Correlate nodes with their hosts before attributing the model or choosing exploits."
                    ),
                    evidence=(
                        f"scope={scope}; target_ip={params.target_ip}; "
                        f"topic_hits={best['topic_hits']}; node_hits={best['node_hits']}; "
                        f"confidence={best['confidence']}%"
                    ),
                    severity=Severity.MEDIUM,
                    confidence="potential" if best["node_hits"] == 0 else "likely",
                )
            )
            if len(matches) > 1:
                alt_names = ", ".join(m["robot"] for m in matches[1:3])
                findings.append(
                    Finding(
                        title=f"Alternative robots with lower confidence: {alt_names}",
                        description="The pattern could also match other robots.",
                        evidence=json.dumps(matches[1:3]),
                        severity=Severity.INFO,
                    )
                )
            if best["cves"]:
                # Vendor citation, not confirmation: the fingerprint identifies
                # the model from topics/nodes, not the firmware/software version
                # of the controller — exploitability cannot be asserted from here.
                findings.append(
                    Finding(
                        title=f"Known CVEs for {best['vendor']} — verify version",
                        description=f"The identified {best['vendor']} hardware/software has CVEs "
                                    f"published. This does NOT confirm the device is vulnerable: "
                                    f"verify the firmware/controller version against each CVE before "
                                    f"before reporting as an exploitable finding.",
                        evidence="\n".join(best["cves"]),
                        severity=Severity.HIGH,
                    )
                )
        else:
            findings.append(
                Finding(
                    title="Robot not identified in signature database",
                    description=f"No known robot matches the {len(topics)} detected topics and {len(nodes)} nodes.",
                    evidence=f"Topics: {topics[:10]}, Nodes: {nodes[:10]}",
                    severity=Severity.INFO,
                )
            )
            self.log.info("No match with known robots was found")

        severity = Severity.MEDIUM if matches else Severity.INFO

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=(
                f"{len(matches)} robot candidate(s) in {scope}. "
                f"Best candidate: {matches[0]['robot'] if matches else 'unknown'}; "
                "the evidence comes from the master/domain and does not by itself attribute the hardware to the target."
            ),
            findings=findings,
            raw_output=json.dumps({
                "scope": scope,
                "target_ip": params.target_ip,
                "ros_version": params.ros_version,
                "ros_domain_id": params.ros_domain_id if params.ros_version == "2" else None,
                "topics": topics,
                "nodes": nodes,
                "fingerprint_matches": matches,
            }, indent=2),
            success=True,
        )
