"""Layer 2/3 discovery: ARP/OUI/MAC, reverse DNS, RTT/TTL, and local IPs.

All helpers are best effort: on failure, return None / [] silently. No
independent dependencies on other scan submodules."""
from __future__ import annotations

import ipaddress
import socket
import time

from scapy.all import Ether, ARP, IP, ICMP, srp, sr1, conf as scapy_conf


def _ip_in_scan_scope(ip: str, cidr: str) -> bool:
    """Whether a discovered participant belongs to the requested scan range."""
    try:
        return ipaddress.ip_address(ip) in ipaddress.ip_network(cidr, strict=False)
    except ValueError:
        return False


def _read_arp_cache() -> dict[str, str]:
    """Read the kernel /proc/net/arp. After an nmap scan, the kernel has
    entries for every host that responded to any packet. It is
    reliable, requires no additional packets, and works on any
    interface visible to the worker (network_mode: host)."""
    out: dict[str, str] = {}
    try:
        with open("/proc/net/arp") as f:
            next(f, None)  # header
            for line in f:
                parts = line.split()
                if len(parts) >= 4 and parts[3] not in ("00:00:00:00:00:00", "<incomplete>"):
                    out[parts[0]] = parts[3].upper()
    except OSError:
        pass
    return out


def _scapy_arp(ip: str, iface: str | None = None, timeout: float = 2.0) -> str | None:
    """Explicit ARP request (last-resort fallback if /proc/net/arp has no
    entry). Much less reliable when concurrent Scapy operations make requests
    that may block the L2 socket."""
    pkt = Ether(dst="ff:ff:ff:ff:ff:ff") / ARP(pdst=ip)
    for try_iface in [iface, None]:
        try:
            old_verb = scapy_conf.verb
            scapy_conf.verb = 0
            ans, _ = srp(pkt, iface=try_iface, timeout=timeout, verbose=False, retry=2)
            scapy_conf.verb = old_verb
            if ans:
                return str(ans[0][1].hwsrc).upper()
        except Exception:
            continue
    return None


# Common OUI prefixes in robotics + IoT/industrial. When nmap does not return
# vendor using its DB, compare the first 6 characters (without separators).
_OUI_KNOWN = {
    "30A2C2": "Universal Robots",
    "8418CE": "Universal Robots",
    "F44D30": "ABB Robotics",
    "00306A": "Yaskawa Electric",
    "001650": "KUKA Roboter",
    "00237A": "KUKA Roboter",
    "001F09": "FANUC",
    "0024D8": "Mitsubishi Electric",
    "AC1F6B": "Super Micro Computer",   # common in robot backends
    "B827EB": "Raspberry Pi (Foundation)",  # TurtleBot3 and similar devices
    "DCA632": "Raspberry Pi (Trading)",
    "E45F01": "Raspberry Pi (Trading)",
    "2CCF67": "Raspberry Pi (Trading)",
    "D83ADD": "Raspberry Pi (Trading)",
    "00045F": "AVM Audiovisuelles",
    "F8E714": "Boston Dynamics",
    "F0EF99": "DJI Technology",
    "489DAF": "Clearpath Robotics",
    "0050C2": "Innok Robotics",
    "001392": "ASUS / TurtleBot3 Waffle",
}


def _lookup_oui(mac: str) -> str | None:
    """Vendor by OUI prefix (first 3 octets)."""
    if not mac:
        return None
    prefix = mac.replace(":", "").replace("-", "").upper()[:6]
    return _OUI_KNOWN.get(prefix)


def _extract_mac(nm_host, ip: str | None = None, iface: str | None = None,
                  arp_cache: dict[str, str] | None = None) -> tuple[str | None, str | None]:
    """Target MAC + vendor. Cascading strategy:
    1) nmap (already performs ARP when possible) — `addresses.mac` + `vendor`
    2) /proc/net/arp (populated by nmap or earlier operations)
    3) Scapy ARP request (last resort)
    4) Look up OUI locally if nmap did not classify the vendor"""
    mac: str | None = None
    vendor: str | None = None
    try:
        addrs = nm_host.get("addresses", {}) if hasattr(nm_host, "get") else nm_host["addresses"]
        m = addrs.get("mac") if isinstance(addrs, dict) else None
        if m:
            mac = m.upper()
            vendor_map = nm_host["vendor"] if "vendor" in dict(nm_host) else {}
            if isinstance(vendor_map, dict):
                vendor = vendor_map.get(mac) or vendor_map.get(m)
    except Exception:
        pass
    # Fallback 1: kernel ARP cache
    if not mac and ip and arp_cache:
        mac = arp_cache.get(ip)
    # Fallback 2: direct Scapy ARP request
    if not mac and ip:
        mac = _scapy_arp(ip, iface=iface)
    if mac and not vendor:
        vendor = _lookup_oui(mac)
    return mac, vendor


def _reverse_dns(ip: str, timeout: float = 1.0) -> str | None:
    """Reverse PTR lookup. Useful when nmap does not expose a hostname but there is
    an internal DNS server on the network."""
    socket.setdefaulttimeout(timeout)
    try:
        name, _, _ = socket.gethostbyaddr(ip)
        return name
    except (OSError, socket.herror, socket.gaierror):
        return None
    finally:
        socket.setdefaulttimeout(None)


def _ping_rtt_ttl(ip: str, timeout: float = 1.5) -> tuple[float | None, int | None]:
    """A single ICMP ping with Scapy. Return (rtt_ms, ttl) from the first echo reply.
    The initial TTL indicates the OS family (64=Linux, 128=Windows, 255=BSD/router).
    Best-effort: hosts with filtered ICMP return (None, None)."""
    try:
        old_verb = scapy_conf.verb
        scapy_conf.verb = 0
        t0 = time.monotonic()
        ans = sr1(IP(dst=ip) / ICMP(), timeout=timeout, verbose=False)
        scapy_conf.verb = old_verb
        if ans is None:
            return None, None
        rtt_ms = (time.monotonic() - t0) * 1000.0
        ttl = int(ans.ttl) if hasattr(ans, "ttl") else None
        return round(rtt_ms, 2), ttl
    except Exception:
        return None, None


def check_liveness(ip: str, ports: list[int] | None = None) -> dict:
    """On-demand liveness check: is this host still responding?

    Try ICMP first (cheap, covers most hosts). Many ROS 2 robots
    are mostly UDP and some filter ICMP, so if ping fails
    try a TCP connection to ports found by the last scan
    open — this provides no ROS data (the RTPS session is domain-wide, not
    per-IP: see ros2_secure_probe); it only answers "is anything alive at this IP
    right now?" Best-effort: never raises; always returns a dict.
    """
    rtt_ms, ttl = _ping_rtt_ttl(ip, timeout=1.5)
    if rtt_ms is not None:
        return {"reachable": True, "rtt_ms": rtt_ms, "ttl": ttl, "method": "icmp"}

    import socket as _socket
    for port in (ports or [])[:5]:
        try:
            with _socket.socket(_socket.AF_INET, _socket.SOCK_STREAM) as s:
                s.settimeout(1.0)
                if s.connect_ex((ip, port)) == 0:
                    return {"reachable": True, "rtt_ms": None, "ttl": None, "method": f"tcp:{port}"}
        except OSError:
            continue

    return {"reachable": False, "rtt_ms": None, "ttl": None, "method": None}


def _ttl_family(ttl: int | None) -> str | None:
    """Infer OS family from the initial TTL. Classic fingerprinting heuristic:
    routers normalize TTL by decrementing it, but the initial value is typically a power
    of 2 close to the observed value."""
    if ttl is None:
        return None
    if ttl <= 64:    return "Linux/Unix"     # initial TTL 64
    if ttl <= 128:   return "Windows"        # initial TTL 128
    if ttl <= 255:   return "BSD/Router"     # initial TTL 255
    return None


def _local_ips() -> set[str]:
    """Enumerate local IPs on the host where the worker runs.

    When the worker (network_mode: host) launches an active SPDP probe, the host
    also emits RTPS multicast announcements — the sniffer captures them as if
    they came from a remote participant. Excluding local IPs prevents reporting
    the auditor itself as a target.
    """
    import socket
    ips: set[str] = {"127.0.0.1", "0.0.0.0"}
    try:
        from scapy.all import conf
        # Workers use network_mode: host, so Docker bridges can be created
        # after this long-lived process imported Scapy. Refresh its cached
        # route table before reading interface addresses.
        conf.route.resync()
        for net, msk, gw, iface, addr, metric in conf.route.routes:
            if addr and addr not in ("0.0.0.0",):
                ips.add(addr)
    except Exception:
        pass
    # Also perform standard resolution
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None):
            ips.add(info[4][0])
    except Exception:
        pass
    return ips
