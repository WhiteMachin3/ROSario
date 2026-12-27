"""Actively discover ROS 1 hosts through the rosmaster.

ROS 1 counterpart to the RTPS/SPDP sniffer used for ROS 2: a port scan finds
only the master (port 11311), while ROS 1 nodes listen on random ephemeral
ports and register with the master, making them invisible to nmap. Query the
master's `getSystemState` and `lookupNode` to resolve each node's host and add
it as a target.

Uses only stdlib `xmlrpc.client` (no rospy required), so it runs in the ROS 2
worker that orchestrates the scan."""
from __future__ import annotations

import socket
from urllib.parse import urlparse

from rosario_contracts import xmlrpc_proxy

_CALLER_ID = "/rosario_scan"


def enumerate_ros1_hosts(master_uri: str, timeout: float = 5.0) -> dict[str, list[str]]:
    """Return {ip: [node_names]} for all nodes registered with the master.

    Best-effort: if the master does not respond or a node fails to resolve, skip it without
    abort. Resolve the URI hostname to an IP address when needed.
    """
    out: dict[str, list[str]] = {}
    old_to = socket.getdefaulttimeout()
    socket.setdefaulttimeout(timeout)
    try:
        master = xmlrpc_proxy(master_uri, timeout=timeout)
        code, _, state = master.getSystemState(_CALLER_ID)
        if code != 1:
            return out
        # state = [publishers, subscribers, services]; each is [[topic/svc, [nodes]], ...]
        nodes: set[str] = set()
        for section in state:
            for _, who in section:
                nodes.update(who)
        for node in nodes:
            try:
                c, _, uri = master.lookupNode(_CALLER_ID, node)
                if c != 1 or not uri:
                    continue
                host = urlparse(uri).hostname
                if not host:
                    continue
                try:
                    ip = socket.gethostbyname(host)
                except OSError:
                    ip = host  # already an IP or does not resolve; use as-is
                out.setdefault(ip, []).append(node)
            except Exception:
                continue
    except Exception:
        pass
    finally:
        socket.setdefaulttimeout(old_to)
    return out
