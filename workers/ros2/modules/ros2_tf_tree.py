"""
ros2_tf_tree: listens to /tf and /tf_static and builds the structured tree
parent→children. Identifies critical frames (`map`, `odom`, `base_link`) y
root nodes.

Adds to ros2_recon: the computation graph does not represent the TF tree, which
is CRITICAL for designing precise `tf_poison` (knowing which frame is parent of
the one to move and which nodes publish the TF).
"""
from __future__ import annotations

import json
import time
from collections import defaultdict

from rosario_contracts import AttackModule, AuditReportSchema, Finding, Severity, TargetParams

# Frames whose presence indicates a standard Nav2 / SLAM setup
_NAV2_FRAMES = {"map", "odom", "base_link", "base_footprint", "laser", "laser_frame", "camera_frame"}


class ROS2TfTreeModule(AttackModule):
    MODULE_NAME = "ros2_tf_tree"
    ROS_VERSION = "2"
    PHASE = "recon"
    DEFAULT_DURATION = 8
    DESCRIPTION = (
        "Build the ROS 2 TF tree by listening to /tf and /tf_static. Identify "
        "root frames, tree depth, frames critical to Nav2/SLAM, and "
        "which publishers provide each transform."
    )
    REQUIRED_PARAMS: list[str] = []
    OPTIONAL_PARAMS = ["duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        import os
        os.environ["ROS_DOMAIN_ID"] = str(int(params.ros_domain_id))
        try:
            import rclpy
            from rclpy.node import Node
            from rclpy.qos import QoSProfile, QoSReliabilityPolicy, QoSHistoryPolicy, QoSDurabilityPolicy
            from tf2_msgs.msg import TFMessage
        except Exception as e:
            return AuditReportSchema(
                session_id=params.audit_session_id, module_name=self.MODULE_NAME,
                severity=Severity.INFO, summary="tf2_msgs is unavailable on the worker",
                findings=[], success=False, error_message=str(e),
            )

        duration = max(2, min(params.duration_seconds, 60))
        self.log.info(f"Construyendo TF tree (domain={params.ros_domain_id}, {duration}s)...")

        # parent → set(child), edges with message counts
        edges: dict[str, set[str]] = defaultdict(set)
        edge_count: dict[tuple[str, str], int] = defaultdict(int)
        static_edges: set[tuple[str, str]] = set()
        all_frames: set[str] = set()
        msg_total = {"dynamic": 0, "static": 0}

        rclpy.init(args=None)
        try:
            node = Node("rosario_tf_observer")

            def on_dynamic(msg):
                msg_total["dynamic"] += 1
                for t in msg.transforms:
                    p, c = t.header.frame_id, t.child_frame_id
                    edges[p].add(c)
                    edge_count[(p, c)] += 1
                    all_frames.add(p); all_frames.add(c)

            def on_static(msg):
                msg_total["static"] += 1
                for t in msg.transforms:
                    p, c = t.header.frame_id, t.child_frame_id
                    edges[p].add(c)
                    edge_count[(p, c)] += 1
                    static_edges.add((p, c))
                    all_frames.add(p); all_frames.add(c)

            # /tf is BEST_EFFORT by convention; /tf_static is TRANSIENT_LOCAL
            qos_dyn = QoSProfile(
                reliability=QoSReliabilityPolicy.BEST_EFFORT,
                history=QoSHistoryPolicy.KEEP_LAST, depth=100,
            )
            qos_static = QoSProfile(
                reliability=QoSReliabilityPolicy.RELIABLE,
                durability=QoSDurabilityPolicy.TRANSIENT_LOCAL,
                history=QoSHistoryPolicy.KEEP_LAST, depth=100,
            )
            node.create_subscription(TFMessage, "/tf", on_dynamic, qos_dyn)
            node.create_subscription(TFMessage, "/tf_static", on_static, qos_static)

            deadline = time.time() + duration
            while time.time() < deadline and rclpy.ok():
                rclpy.spin_once(node, timeout_sec=0.2)

            node.destroy_node()
        finally:
            try: rclpy.shutdown()
            except Exception: pass

        # Roots = frames that do not appear as anyone's child.
        children_set = {c for cs in edges.values() for c in cs}
        roots = sorted(all_frames - children_set)

        # Tree depth (DFS from each root)
        def depth_of(frame: str, seen: set[str]) -> int:
            if frame in seen:
                return 0  # cycle (should not happen, but check defensively)
            seen = seen | {frame}
            kids = edges.get(frame, set())
            if not kids:
                return 1
            return 1 + max(depth_of(k, seen) for k in kids)

        max_depth = max((depth_of(r, set()) for r in roots), default=0) if roots else 0

        # Critical Nav2 frames that are present
        critical_present = sorted(_NAV2_FRAMES & all_frames)

        # Structure the tree as a serializable dict (parent → list[children])
        tree = {p: sorted(list(c)) for p, c in edges.items()}

        # Findings
        findings: list[Finding] = []
        if not all_frames:
            findings.append(Finding(
                title="No TF messages observed",
                description="Neither /tf nor /tf_static produced data during the capture window.",
                evidence=f"duration={duration}s, domain_id={params.ros_domain_id}",
                severity=Severity.INFO,
            ))
        else:
            findings.append(Finding(
                title=f"TF tree exposed without authentication — {len(all_frames)} frames",
                description=(
                    "The /tf and /tf_static topics are accessible without DDS credentials. "
                    "Any participant can publish false TF transforms (ros2_tf_poison) "
                    "and disorient the navigation system. Knowing the exact tree "
                    "makes it possible to target critical frames such as map→odom or odom→base_link."
                ),
                evidence=(
                    f"Roots: {roots} | Profundidad max: {max_depth} | "
                    f"Dynamic edges: {len(edge_count) - len(static_edges)} | Static: {len(static_edges)}"
                ),
                severity=Severity.HIGH,
            ))
            if critical_present:
                findings.append(Finding(
                    title=f"Nav2/SLAM frames detected: {critical_present}",
                    description=(
                        "The system uses the standard Nav2/SLAM convention. Attacking 'map' or "
                        "'odom' breaks localization; attacking 'base_link' breaks perception "
                        "(sensors are reported at false locations)."
                    ),
                    evidence=f"critical frames: {critical_present}",
                    severity=Severity.CRITICAL,
                ))

        order = [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL]
        severity = max(findings, key=lambda f: order.index(f.severity)).severity if findings else Severity.INFO

        return AuditReportSchema(
            session_id=params.audit_session_id, module_name=self.MODULE_NAME,
            severity=severity,
            summary=(
                f"TF tree: {len(all_frames)} frames, {len(edge_count)} aristas "
                f"({len(static_edges)} static), {len(roots)} root(s), depth={max_depth}."
            ),
            findings=findings,
            raw_output=json.dumps({
                "frames": sorted(all_frames),
                "roots": roots,
                "tree": tree,
                "static_edges": sorted([list(e) for e in static_edges]),
                "edge_count": {f"{p}->{c}": n for (p, c), n in edge_count.items()},
                "max_depth": max_depth,
                "critical_frames_present": critical_present,
                "messages_seen": msg_total,
                "duration_seconds": duration,
            }, indent=2, ensure_ascii=False),
            success=True,
        )
