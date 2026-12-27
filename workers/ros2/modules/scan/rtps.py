"""DDS/RTPS logic: port constants, domain_id inference, and SPDP probe.

Self-contained scan submodule with no dependencies on other scan modules."""
from __future__ import annotations

RTPS_MAGIC = b"\x52\x54\x50\x53"
# DDS base port: 7400 + 250 * domain_id
DDS_PORT_BASE = 7400
DDS_PORT_STEP = 250

# Domain IDs actively probed with SPDP to force responses from
# silent participants (covers default 0 and common values in
# official documentation and common deployments).
_COMMON_DOMAIN_IDS = (0, 7, 27, 28, 30, 42)


def _deduce_domain_id(dst_port: int) -> int | None:
    """Infer domain_id from the RTPS destination port.

    Reliable only for canonical DISCOVERY ports (PB + DG*N + offset 0/1).
    For unicast participant ports (PB + DG*N + d2 + PG*ParticipantId, offsets
    large) the formula would produce false positives by assigning high domains to traffic
    on low-numbered domains. Limit this to the four discovery ports plus the small
    offsets: 7400, 7401, 7410, 7411 (mod 250).
    """
    if dst_port < DDS_PORT_BASE:
        return None
    candidate = (dst_port - DDS_PORT_BASE) // DDS_PORT_STEP
    if candidate > 232:  # maximum valid DDS domain_id
        return None
    # Only accept discovery ports (offsets 0,1,10,11 within the 250-port block)
    offset = (dst_port - DDS_PORT_BASE) % DDS_PORT_STEP
    if offset not in (0, 1, 10, 11):
        return None
    return candidate


def _active_spdp_probe(domains, duration: float = 6.0) -> list:
    """Actively trigger SPDP discovery across several domain_ids.

    Run `ros2 node list` in the background with each ROS_DOMAIN_ID — the command
    joins the DDS domain as a temporary participant and emits SPDP multicast;
    existing participants respond with their announcements. Meanwhile, the
    passive sniffer (running in parallel) captures all that traffic.

    Return the thread list so callers can join them at the end.
    """
    import subprocess
    import threading

    threads = []

    def _probe(domain_id: int):
        try:
            subprocess.run(
                ["bash", "-c",
                 f"source /opt/ros/humble/setup.bash && "
                 f"ROS_DOMAIN_ID={domain_id} timeout {duration} ros2 node list >/dev/null 2>&1"],
                timeout=duration + 2,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            pass

    for did in domains:
        t = threading.Thread(target=_probe, args=(did,), daemon=True)
        t.start()
        threads.append(t)
    return threads
