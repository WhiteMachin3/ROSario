"""Capture robot state before and after a module runs.

`SnapshotCapture.take()` collects a lightweight snapshot of the network-visible computation graph: nodes, topics (with types), and services. `AttackModule.execute()` uses it for exploit/post-phase modules, capturing state BEFORE and AFTER `run()` to provide:

  - the visual before/after graph diff; and
  - context for reverting attacks (alongside the per-module snapshot).

Best effort: any failure returns an empty snapshot without breaking the module. ROS imports are lazy; the contracts package has no ROS dependency."""
from __future__ import annotations

import os
import subprocess
import time
from typing import Optional


class SnapshotCapture:
    @staticmethod
    def take_safe(params) -> Optional[dict]:
        """Like take(), but never raises: returns None if capture fails."""
        try:
            return SnapshotCapture.take(params)
        except Exception:
            return None

    @staticmethod
    def take(params) -> dict:
        if getattr(params, "ros_version", "2") == "1":
            return SnapshotCapture._take_ros1(params)
        return SnapshotCapture._take_ros2(params)

    # ── ROS 1 (XML-RPC to rosmaster) ─────────────────────────────────────────
    @staticmethod
    def _take_ros1(params) -> dict:
        from .xmlrpc_utils import xmlrpc_proxy

        master_uri = getattr(params, "master_uri", None) or f"http://{params.target_ip}:11311"
        master = xmlrpc_proxy(master_uri)
        _, _, state = master.getSystemState("/rosario_snapshot")
        _, _, ttypes = master.getTopicTypes("/rosario_snapshot")
        pubs, subs, srvs = state
        type_by_topic = {t: ty for t, ty in ttypes}
        nodes = sorted({n for _, ns in (pubs + subs + srvs) for n in ns})
        topics = sorted({t for t, _ in (pubs + subs)})
        return {
            "nodes": nodes,
            "topics": [{"name": t, "type": type_by_topic.get(t, "")} for t in topics],
            "services": sorted({s for s, _ in srvs}),
            "timestamp": time.time(),
        }

    # ── ROS 2 (CLI over the DDS domain) ─────────────────────────────────────
    @staticmethod
    def _take_ros2(params) -> dict:
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(getattr(params, "ros_domain_id", 0) or 0))}

        def _ros2(args: str, timeout: int = 8) -> str:
            r = subprocess.run(
                ["bash", "-c", f"source /opt/ros/humble/setup.bash && ros2 {args}"],
                capture_output=True, text=True, timeout=timeout, env=env,
            )
            return r.stdout.strip()

        def _clean(out: str) -> list[str]:
            return [x.strip() for x in out.splitlines() if x.strip() and not x.startswith("WARNING")]

        nodes = _clean(_ros2("node list"))
        services = _clean(_ros2("service list"))
        topics = []
        for line in _clean(_ros2("topic list -t")):
            if " [" in line:
                name, _, t = line.partition(" [")
                topics.append({"name": name.strip(), "type": t.rstrip("]").strip()})
            else:
                topics.append({"name": line, "type": ""})
        return {
            "nodes": sorted(nodes),
            "topics": sorted(topics, key=lambda x: x["name"]),
            "services": sorted(services),
            "timestamp": time.time(),
        }
