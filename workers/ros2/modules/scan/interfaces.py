"""Enumerate host network interfaces using Scapy's route table.

Self-contained scan submodule with no dependencies on other scan modules."""
from __future__ import annotations

# Interface prefixes that are NOT relevant to the auditor (loopback, docker default
# bridges, veths, tunnels). Filtered case-insensitively.
# Note: do NOT include "br-" because Docker bridges with an explicit `bridge.name`
# may be legitimate audit interfaces (e.g. the environment bridge
# of test). Auto-generated bridges are filtered by the prefix "br-"
# followed by a hex hash in _is_irrelevant_iface().
_IRRELEVANT_IFACE_PREFIXES = (
    "lo", "docker", "veth", "tun", "tap", "virbr",
    "kube", "cni", "flannel", "weave", "cali", "vxlan",
)


def _is_irrelevant_iface(name: str) -> bool:
    lname = name.lower()
    if any(lname.startswith(p) for p in _IRRELEVANT_IFACE_PREFIXES):
        return True
    # Docker auto-generated bridges use the format "br-<12-hex-chars>"
    if lname.startswith("br-") and len(name) == 15 and all(
        c in "0123456789abcdef" for c in name[3:]
    ):
        return True
    return False


def list_host_interfaces() -> list[dict]:
    """Enumerate physical/useful host interfaces with their IPv4 and subnet CIDR.

    Strategy: use Scapy `conf.route.routes` (parsed routing table) to resolve
    the network associated with each interface. Filters loopback, Docker, bridges, and virtual interfaces.
    Mark the interface serving route 0.0.0.0/0 (default gateway) as `is_default`.
    """
    import ipaddress
    from scapy.all import conf

    # Identify the default interface (the one serving 0.0.0.0/0)
    default_iface = ""
    try:
        for net, msk, gw, iface, addr, metric in conf.route.routes:
            if net == 0 and msk == 0 and gw not in ("0.0.0.0", ""):
                default_iface = iface
                break
    except Exception:
        pass

    seen: dict[str, dict] = {}
    try:
        for net, msk, gw, iface, addr, metric in conf.route.routes:
            if _is_irrelevant_iface(iface):
                continue
            if not addr or addr == "0.0.0.0":
                continue
            # Filters: host routes (/32), default (/0), multicast (224.0.0.0/4),
            # broadcast (255.255.255.255), link-local (169.254.0.0/16)
            if msk in (0, 0xFFFFFFFF):
                continue
            try:
                net_str = str(ipaddress.IPv4Address(net))
                msk_str = str(ipaddress.IPv4Address(msk))
                network = ipaddress.IPv4Network(f"{net_str}/{msk_str}", strict=False)
            except Exception:
                continue
            if network.is_multicast or network.is_link_local or network.is_loopback:
                continue
            # Prefer the most specific network that CONTAINS the source IP
            host_ip = ipaddress.IPv4Address(addr)
            if host_ip not in network:
                continue
            prev = seen.get(iface)
            if prev is None or network.prefixlen > prev["_prefixlen"]:
                seen[iface] = {
                    "name": iface,
                    "ip": addr,
                    "ipv4": addr,
                    "prefix": network.prefixlen,
                    "network": str(network),
                    "cidr": str(network),
                    "is_default": iface == default_iface,
                    "_prefixlen": network.prefixlen,
                }
    except Exception:
        pass

    interfaces = [
        {k: v for k, v in i.items() if k != "_prefixlen"} for i in seen.values()
    ]
    interfaces.sort(key=lambda i: (not i["is_default"], i["name"]))
    return interfaces
