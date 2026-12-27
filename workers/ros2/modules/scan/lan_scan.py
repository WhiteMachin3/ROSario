"""LAN scan orchestrator: nmap (ports/services/OS) + RTPS sniffer + HTTP/TLS probe.
This is the entry point used by the worker (`celery_worker`).

Composes the rtps / net_discovery / service_probe submodules."""
from __future__ import annotations

import json
import os
import re
import shlex
import signal
import subprocess
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

import nmap
import redis as redis_lib
from scapy.all import UDP, IP, sniff

from .rtps import RTPS_MAGIC, _COMMON_DOMAIN_IDS, _deduce_domain_id, _active_spdp_probe
from .net_discovery import (
    _read_arp_cache,
    _scapy_arp,
    _lookup_oui,
    _reverse_dns,
    _ping_rtt_ttl,
    _ttl_family,
    _local_ips,
    _ip_in_scan_scope,
)
from .service_probe import _probe_web, _extract_services, _extract_os, _collect_extra_info
from .ros1_master import enumerate_ros1_hosts


def _stop_process_group(proc: subprocess.Popen) -> None:
    """Stop nmap and any subprocesses it may have spawned after cancellation."""
    if proc.poll() is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        proc.communicate(timeout=2)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.communicate()


def _scan_nmap(cidr: str, arguments: str) -> nmap.PortScanner:
    """Run nmap in its own process group so Celery revoke can cleanly stop it.

    python-nmap's built-in ``scan`` waits in ``communicate()`` but leaves the
    nmap child behind if the Celery task is revoked (the worker process exits,
    while its child keeps scanning). Keep the same XML parser while explicitly
    owning the child process lifecycle here.
    """
    scanner = nmap.PortScanner()
    command = (
        [scanner._nmap_path, "-oX", "-"]
        + shlex.split(cidr)
        + shlex.split(arguments)
    )
    proc = subprocess.Popen(
        command,
        bufsize=100000,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
    )
    try:
        scanner._nmap_last_output, stderr = proc.communicate()
    except BaseException:
        # Celery terminate/revoke can raise SystemExit in this worker process.
        # Catch it long enough to kill the nmap process group, then propagate.
        _stop_process_group(proc)
        raise

    nmap_err = stderr.decode(errors="replace")
    nmap_err_keep_trace: list[str] = []
    nmap_warn_keep_trace: list[str] = []
    warning = re.compile(r"^Warning: .*", re.IGNORECASE)
    for line in nmap_err.split(os.linesep):
        if not line:
            continue
        if warning.match(line):
            nmap_warn_keep_trace.append(line + os.linesep)
        else:
            nmap_err_keep_trace.append(line + os.linesep)

    scanner.analyse_nmap_xml_scan(
        nmap_xml_output=scanner._nmap_last_output,
        nmap_err=nmap_err,
        nmap_err_keep_trace=nmap_err_keep_trace,
        nmap_warn_keep_trace=nmap_warn_keep_trace,
    )
    return scanner


def _pub_activity(redis_client: redis_lib.Redis, message: str, level: str = "info", source_id: str = "") -> None:
    """Publish an event to the global activity channel."""
    event = json.dumps({
        "_event_id": uuid.uuid4().hex,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "level": level,
        "source": "scan",
        "source_id": source_id,
        "message": message,
    })
    try:
        pipe = redis_client.pipeline()
        pipe.publish("rosario:activity", event)
        pipe.lpush("rosario:activity:history", event)
        pipe.ltrim("rosario:activity:history", 0, 199)
        pipe.execute()
    except Exception:
        pass


def run_lan_scan_impl(
    scan_id: str, cidr: str, interface: str, redis_client: redis_lib.Redis,
    safe_mode: bool = False,
) -> dict[str, Any]:
    """Combined scan: nmap (ports + services + OS) + RTPS sniffer + HTTP probe.

    `safe_mode` (safe profile for physical hardware): skip probes that
    could disrupt fragile PLCs/embedded devices — no `-sV` (version
    probes), no `-O --osscan-guess` (malformed OS-detection packets), use
    `-T2` instead of `-T4`, and **no** active SPDP probe (do not inject SPDP multicast
    into the robot DDS domain; the RTPS sniffer remains 100% passive).
    """
    log = lambda msg, level="info": _pub_activity(redis_client, msg, level, scan_id)
    if safe_mode:
        log("SAFE profile for physical hardware: no -sV/-O, -T2, no active SPDP probe")

    local_ips = _local_ips()
    log(f"Scanner local IPs (excluded from target list): {sorted(local_ips)}")

    results: dict[str, Any] = {
        "scan_id": scan_id,
        "hosts": [],
        "ros2_hosts": [],
    }

    # Phase 1: nmap — ROS + web ports, service versions, OS detection
    # Expanded set: ROS, web, common robotics services (rosbridge_ws, MQTT, Modbus,
    # gRPC, MongoDB, SSH, mDNS) — covers the typical audit attack surface.
    ros_ports = (
        "21,22,23,25,53,80,123,135,139,161,389,443,445,502,1521,1883,2049,"
        "2888,3000,3306,5000,5060,5432,5601,5683,6379,7400-7500,7777,7778,"
        "8000,8001,8080,8081,8443,8843,8883,8888,9090,9091,9200,9418,11211,"
        "11311,27017,50051,50052"
    )
    # Aggressive profile: -sV (version) + -O (OS, malformed packets) + -T4. The safe
    # profile performs only open-port discovery with gentle timing and no probes
    # that could risk fragile devices.
    nmap_args = (
        f"-p {ros_ports} --open -T2"
        if safe_mode
        else f"-p {ros_ports} --open -T4 -sV --version-intensity 3 -O --osscan-guess"
    )
    log(f"nmap: scanning {cidr} — {'ports (safe profile)' if safe_mode else 'ports + services + OS'}")
    nm = _scan_nmap(cidr, nmap_args)

    # Read the kernel ARP cache: nmap has already sent packets to all hosts,
    # so the kernel has fresh entries for hosts that responded at L2.
    arp_cache = _read_arp_cache()
    log(f"ARP cache: {len(arp_cache)} entries read from /proc/net/arp")

    for host in nm.all_hosts():
        # Do not audit ourselves: if nmap detects open host ports
        # (because the entire /24 subnet is scanned and the host is .1), skip it.
        if host in local_ips:
            log(f"nmap: skipping {host} (scanner local IP)")
            continue
        open_ports = []
        for proto in nm[host].all_protocols():
            for port in nm[host][proto].keys():
                if nm[host][proto][port]["state"] == "open":
                    open_ports.append(port)

        ros_version = None
        master_uri = None
        if 11311 in open_ports:
            ros_version = "1"
            master_uri = f"http://{host}:11311"
        elif any(7400 <= p <= 7500 for p in open_ports):
            ros_version = "2"

        services = _extract_services(nm[host])
        os_info = _extract_os(nm[host])
        extra_info = _collect_extra_info(nm[host], host, open_ports, iface=interface, arp_cache=arp_cache)

        ros_tag = f" [ROS {ros_version}]" if ros_version else ""
        os_tag = f" OS={os_info['name'][:30]}" if os_info else ""
        svc_tag = f" {len(services)} services" if services else ""
        mac_tag = f" MAC={extra_info['mac']}" if extra_info.get("mac") else ""
        vendor_tag = f" ({extra_info['mac_vendor'][:20]})" if extra_info.get("mac_vendor") else ""
        rtt_tag = f" RTT={extra_info['rtt_ms']}ms" if extra_info.get("rtt_ms") is not None else ""
        log(f"nmap: {host}{ros_tag}{os_tag}{svc_tag}{mac_tag}{vendor_tag}{rtt_tag} — ports: {sorted(open_ports)}")

        results["hosts"].append(
            {
                "ip": host,
                "hostname": nm[host].hostname() or None,
                "ros_version": ros_version,
                "open_ports": sorted(open_ports),
                "master_uri": master_uri,
                "os_info": os_info,
                "services": services,
                "extra_info": extra_info,
            }
        )

    # Phase 1.5: enumerate ROS 1 via rosmaster. nmap only sees the master (11311);
    # ROS 1 nodes use ephemeral ports and are invisible to a port scan. For
    # each discovered master, query getSystemState and add the hosts
    # of its nodes as ROS 1 targets (counterpart to the ROS 2 RTPS sniffer).
    masters = [h["ip"] for h in results["hosts"] if 11311 in h["open_ports"]]
    existing_ips = {h["ip"] for h in results["hosts"]}
    for master_ip in masters:
        master_uri = f"http://{master_ip}:11311"
        node_hosts = enumerate_ros1_hosts(master_uri)
        for ip, node_names in node_hosts.items():
            if not _ip_in_scan_scope(ip, cidr):
                log(f"ROS1: skipping {ip} (outside scope {cidr})")
                continue
            if ip in local_ips:
                continue
            if ip in existing_ips:
                # Host already discovered (e.g. the master itself, or a host with
                # open ports): ensure it is counted as ROS 1.
                for h in results["hosts"]:
                    if h["ip"] == ip:
                        prev = h.get("ros_version")
                        if prev == "2":
                            h["ros_version"] = "1+2"
                        elif prev not in ("1", "1+2"):
                            h["ros_version"] = "1"
                        if not h.get("master_uri"):
                            h["master_uri"] = master_uri
                continue
            # New host, seen only by the ROS 1 master.
            extra_info: dict = {}
            mac = arp_cache.get(ip) or _scapy_arp(ip, iface=interface)
            if mac:
                extra_info["mac"] = mac
                v = _lookup_oui(mac)
                if v:
                    extra_info["mac_vendor"] = v
            rdns = _reverse_dns(ip)
            rtt_ms, ttl = _ping_rtt_ttl(ip)
            if rdns:
                extra_info["rdns"] = rdns
            if rtt_ms is not None:
                extra_info["rtt_ms"] = rtt_ms
            if ttl is not None:
                extra_info["ttl"] = ttl
                fam = _ttl_family(ttl)
                if fam:
                    extra_info["ttl_family"] = fam
            results["hosts"].append({
                "ip": ip,
                "hostname": None,
                "ros_version": "1",
                "open_ports": [],
                "master_uri": master_uri,
                "os_info": None,
                "services": {},
                "web_info": [],
                "extra_info": extra_info,
            })
            existing_ips.add(ip)
            log(f"ROS1: node(s) {node_names} at {ip} (via master {master_ip})")

    n_total = len(results["hosts"])
    n_ros = sum(1 for h in results["hosts"] if h.get("ros_version"))
    log(f"nmap+master: {n_total} hosts, {n_ros} with ROS — starting HTTP probe and RTPS sniffer")

    # Phase 2: HTTP probe on discovered web ports
    for h in results["hosts"]:
        web = _probe_web(h["ip"], h["open_ports"])
        h["web_info"] = web
        if web:
            for w in web:
                auth_tag = " [AUTH REQUIRED]" if w["auth"] else ""
                log(f"HTTP: {w['url']} → {w['status']} {w.get('server','')} {w.get('title','')[:30]}{auth_tag}")

    # Phase 3: RTPS sniffer — with active SPDP probe running in parallel.
    # The passive sniffer only sees traffic that passes during the capture window;
    # DDS participants may be silent (SPDP announcements every ~30s or only
    # after joining). The active probe launches temporary nodes in common domain_ids
    # to trigger responses from existing participants, which
    # the sniffer captures immediately.
    if safe_mode:
        log(f"RTPS sniffer: listening for DDS traffic on {interface} (passive only, no SPDP probe)...")
    else:
        log(f"RTPS sniffer: listening for DDS traffic on {interface} (active probe on domains {list(_COMMON_DOMAIN_IDS)})...")
    rtps_hosts: dict[str, set[int]] = defaultdict(set)

    def _on_packet(pkt):
        if UDP in pkt and IP in pkt:
            payload = bytes(pkt[UDP].payload)
            if payload[:4] == RTPS_MAGIC:
                domain_id = _deduce_domain_id(pkt[UDP].dport)
                if domain_id is not None:
                    rtps_hosts[pkt[IP].src].add(domain_id)

    # Start probes in the background BEFORE sniffing so their SPDP packets
    # fall within the capture window. In safe mode, no
    # probe: the sniffer remains 100% passive (no SPDP is sent to the robot domain).
    probe_threads = [] if safe_mode else _active_spdp_probe(_COMMON_DOMAIN_IDS, duration=8.0)
    sniff(iface=interface, filter="udp", prn=_on_packet, timeout=10, store=False)
    for t in probe_threads:
        t.join(timeout=1)

    log(f"RTPS sniffer: detected {len(rtps_hosts)} DDS participants")

    for ip, domain_ids in rtps_hosts.items():
        # RTPS multicast can hear participants outside the requested subnet.
        # Do not expand the target list beyond the operator's scan scope.
        if not _ip_in_scan_scope(ip, cidr):
            log(f"RTPS: skipping {ip} (outside scope {cidr})")
            continue
        # Exclude local IPs: the active probe emits SPDP from the host, and the
        # sniffer captures it as traffic from a remote participant.
        if ip in local_ips:
            log(f"RTPS: skipping {ip} (local active-probe announcement)")
            continue
        results["ros2_hosts"].append(
            {"ip": ip, "domain_ids": sorted(domain_ids)}
        )

        matched = False
        for h in results["hosts"]:
            if h["ip"] == ip:
                matched = True
                # A host can run ROS 1 AND ROS 2 simultaneously.
                # If already marked as ROS 1 (port 11311 open),
                # promote it to "1+2" instead of overwriting it.
                prev = h.get("ros_version")
                if prev == "1":
                    h["ros_version"] = "1+2"
                elif prev != "1+2":
                    h["ros_version"] = "2"
                h["ros_domain_id"] = min(domain_ids)

        if not matched:
            # Host seen only through RTPS — nmap did not include it (no ports opened
            # from the scanned set). Collect extras from the kernel ARP cache
            # + Scapy/socket without needing nmap.
            extra_info: dict = {}
            mac = arp_cache.get(ip) or _scapy_arp(ip, iface=interface)
            if mac:
                extra_info["mac"] = mac
                v = _lookup_oui(mac)
                if v:
                    extra_info["mac_vendor"] = v
            rdns = _reverse_dns(ip)
            rtt_ms, ttl = _ping_rtt_ttl(ip)
            if rdns:
                extra_info["rdns"] = rdns
            if rtt_ms is not None:
                extra_info["rtt_ms"] = rtt_ms
            if ttl is not None:
                extra_info["ttl"] = ttl
                fam = _ttl_family(ttl)
                if fam:
                    extra_info["ttl_family"] = fam
            results["hosts"].append({
                "ip": ip,
                "hostname": None,
                "ros_version": "2",
                "open_ports": [],
                "master_uri": None,
                "ros_domain_id": min(domain_ids),
                "os_info": None,
                "services": {},
                "web_info": [],
                "extra_info": extra_info,
            })
            log(f"RTPS: new host {ip} — domain_id={min(domain_ids)}")

    return results
