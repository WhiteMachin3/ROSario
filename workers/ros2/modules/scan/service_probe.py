"""Probe services: WebSocket handshake, HTTP/HTTPS, TLS, and service/OS extraction
from nmap results.

Depends on net_discovery for `_collect_extra_info` (host metadata and TLS certificates)."""
from __future__ import annotations

import socket
import ssl
from datetime import datetime

from .net_discovery import _extract_mac, _reverse_dns, _ping_rtt_ttl, _ttl_family


def _ws_handshake(host: str, port: int, use_tls: bool, timeout: float = 2.0) -> bool:
    """RFC 6455 WebSocket handshake over a raw socket. Return True if the server
    returns 101 Switching Protocols (rosbridge/RobotWebTools)."""
    import base64 as _b64, os as _os
    key = _b64.b64encode(_os.urandom(16)).decode()
    req = (
        f"GET / HTTP/1.1\r\nHost: {host}:{port}\r\n"
        "Upgrade: websocket\r\nConnection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
    ).encode()
    sock = None
    try:
        sock = socket.create_connection((host, port), timeout=timeout)
        if use_tls:
            ctx = ssl._create_unverified_context()
            sock = ctx.wrap_socket(sock, server_hostname=host)
        sock.settimeout(timeout)
        sock.sendall(req)
        resp = sock.recv(256)
        return b"101 Switching Protocols" in resp.split(b"\r\n", 1)[0]
    except (OSError, ssl.SSLError):
        return False
    finally:
        if sock is not None:
            try: sock.close()
            except Exception: pass


def _probe_web(host: str, ports: list[int]) -> list[dict]:
    """HTTP/HTTPS probe on open ports — returns list of {port, url, status, server, auth, title}."""
    import urllib.request
    import urllib.error
    import re

    results = []
    # Expanded list of ports commonly found on client robots:
    #   9090/9091  rosbridge_websocket (WS y WSS)
    #   8000/8081  typical control servers (FastAPI, Flask)
    #   1883/8883  MQTT (not tested as HTTP; nmap only reports them as services)
    #   7777/7778  micro-ROS Agent + RobotWebTools
    #   5601/9200  ELK stack (common in telemetry backends)
    web_candidates = [
        p for p in ports
        if p in (80, 443, 8080, 8443, 8888, 9090, 9091, 5000, 3000,
                 8000, 8001, 8081, 7777, 7778, 5601, 9200)
    ]
    https_ports = {443, 8443, 9091}
    for port in web_candidates:
        proto = "https" if port in https_ports else "http"
        url = f"{proto}://{host}:{port}/"
        try:
            ctx = None
            if proto == "https":
                ctx = ssl.create_default_context()
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
            # Detect rosbridge through a raw-socket WS handshake (RFC 6455).
            is_rosbridge = _ws_handshake(host, port, use_tls=(proto == "https"))

            req = urllib.request.Request(url, headers={"User-Agent": "ROSario/1.0"})
            with urllib.request.urlopen(req, timeout=3, context=ctx) as resp:
                body = resp.read(2000).decode("utf-8", errors="ignore")
                title_m = re.search(r"<title[^>]*>([^<]{1,80})</title>", body, re.I)
                # Capture relevant headers (not only Server)
                hdr = resp.headers
                results.append({
                    "port": port,
                    "url": url,
                    "status": resp.status,
                    "server": hdr.get("Server", ""),
                    "x_powered_by": hdr.get("X-Powered-By", ""),
                    "content_type": hdr.get("Content-Type", "").split(";")[0],
                    "auth": False,
                    "title": title_m.group(1).strip() if title_m else "",
                    "rosbridge": is_rosbridge,
                })
        except urllib.error.HTTPError as e:
            results.append({
                "port": port,
                "url": url,
                "status": e.code,
                "server": e.headers.get("Server", ""),
                "x_powered_by": e.headers.get("X-Powered-By", ""),
                "content_type": (e.headers.get("Content-Type", "") or "").split(";")[0],
                "auth": e.code in (401, 403),
                "title": "",
                "rosbridge": False,
            })
        except Exception:
            pass
    return results


def _probe_tls(ip: str, ports: list[int], timeout: float = 2.0) -> list[dict]:
    """For each port that appears to serve HTTPS, attempt a TLS handshake and
    extract subject CN, SAN, issuer, and validity dates. Do not verify the certificate chain
    (we want to inspect self-signed, expired, etc. certificates — useful signals).

    Note: `ssock.getpeercert()` returns {} with verify_mode=CERT_NONE (a
    Python — only parses the cert if validated). Therefore request the certificate in DER
    (`binary_form=True`) and parse it ourselves with `cryptography`."""
    HTTPS_PORTS = {443, 8443, 9091, 8843, 4443}
    out: list[dict] = []
    candidates = [p for p in ports if p in HTTPS_PORTS]
    if not candidates:
        return out

    try:
        from cryptography import x509
        from cryptography.x509.oid import NameOID
    except Exception:
        return out

    ctx = ssl._create_unverified_context()  # noqa: S323 — intentional; we want invalid certificates
    for port in candidates:
        try:
            with socket.create_connection((ip, port), timeout=timeout) as sock:
                with ctx.wrap_socket(sock, server_hostname=ip) as ssock:
                    der = ssock.getpeercert(binary_form=True)
            if not der:
                continue
            cert = x509.load_der_x509_certificate(der)

            def _cn(name) -> str | None:
                try:
                    attrs = name.get_attributes_for_oid(NameOID.COMMON_NAME)
                    return attrs[0].value if attrs else None
                except Exception:
                    return None

            san: list[str] = []
            try:
                ext = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName)
                san = ext.value.get_values_for_type(x509.DNSName)
            except Exception:
                pass

            # not_valid_after is naive UTC in cryptography 3.x quirk
            try:
                not_after_dt = cert.not_valid_after
                expired = not_after_dt < datetime.utcnow()
                not_after_raw = not_after_dt.isoformat()
                not_before_raw = cert.not_valid_before.isoformat()
            except Exception:
                expired = False
                not_after_raw = not_before_raw = None

            subj_cn = _cn(cert.subject)
            iss_cn = _cn(cert.issuer)
            out.append({
                "port": port,
                "subject_cn": subj_cn,
                "issuer_cn": iss_cn,
                "san": san,
                "not_before": not_before_raw,
                "not_after": not_after_raw,
                "expired": expired,
                "self_signed": (cert.subject == cert.issuer),
            })
        except (socket.timeout, ConnectionRefusedError, ssl.SSLError, OSError, ValueError):
            continue
    return out


def _collect_extra_info(nm_host, ip: str, open_ports: list[int],
                          iface: str | None = None,
                          arp_cache: dict[str, str] | None = None) -> dict:
    """Group all additional enrichment into one optional dict."""
    mac, vendor = _extract_mac(nm_host, ip=ip, iface=iface, arp_cache=arp_cache)
    rdns = _reverse_dns(ip)
    rtt_ms, ttl = _ping_rtt_ttl(ip)
    tls_certs = _probe_tls(ip, open_ports)

    extra: dict = {}
    if mac:
        extra["mac"] = mac
        if vendor:
            extra["mac_vendor"] = vendor
    if rdns:
        extra["rdns"] = rdns
    if rtt_ms is not None:
        extra["rtt_ms"] = rtt_ms
    if ttl is not None:
        extra["ttl"] = ttl
        fam = _ttl_family(ttl)
        if fam:
            extra["ttl_family"] = fam
    if tls_certs:
        extra["tls"] = tls_certs
    return extra


def _extract_services(nm_host) -> dict:
    """Extract service/version info per port from nmap result."""
    services = {}
    for proto in nm_host.all_protocols():
        for port, info in nm_host[proto].items():
            if info.get("state") == "open":
                services[port] = {
                    "service": info.get("name", ""),
                    "product": info.get("product", ""),
                    "version": info.get("version", ""),
                    "extrainfo": info.get("extrainfo", ""),
                    "cpe": info.get("cpe", ""),
                }
    return services


def _extract_os(nm_host) -> dict | None:
    """Extract best OS guess from nmap osmatch."""
    osmatch = nm_host.get("osmatch", [])
    if not osmatch:
        return None
    best = osmatch[0]
    osclass = best.get("osclass", [{}])[0] if best.get("osclass") else {}
    return {
        "name": best.get("name", ""),
        "accuracy": int(best.get("accuracy", 0)),
        "family": osclass.get("osfamily", ""),
        "generation": osclass.get("osgen", ""),
        "type": osclass.get("type", ""),
        "cpe": osclass.get("cpe", [""])[0] if osclass.get("cpe") else "",
    }
