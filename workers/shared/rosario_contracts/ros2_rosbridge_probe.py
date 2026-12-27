"""ros2_rosbridge_probe: detect rosbridge on the target and enumerate topics/services/params over HTTP/WS — WITHOUT rclpy or a rosmaster.

rosbridge is a WebSocket bridge that exposes the entire ROS 1 or ROS 2 network to JavaScript clients. It is common in web HMIs and remotely teleoperated robots. If active without `rosauth`, it is a TOTAL BYPASS: any network attacker can list topics, read params, and publish messages.

Strategy:
  1. Check banners on common candidate ports (9090/9091).
  2. Connect by WebSocket, send `{"op":"call_service","service":"/rosapi/topics"}`, and await a JSON response. A response confirms rosbridge.
  3. Enumerate /rosapi/topics, /rosapi/services, /rosapi/get_param_names, and /rosapi/get_param (for /rosdistro if available).
  4. Detect rosauth by calling get_token and checking for an error-free response.

Despite the `ros2_` prefix, this runs in the ROS 2 worker and uses only WebSockets; it is agnostic to the ROS stack installed on the target."""
from __future__ import annotations

import json
import socket
import ssl
import struct
import time
from typing import Optional

from rosario_contracts import AttackModule, AuditReportSchema, Finding, Severity, TargetParams

# Ports where rosbridge_websocket typically listens
_CANDIDATE_PORTS = [9090, 9091]


def _vals(resp) -> dict:
    """Safely extract the `values` dict from a service_response.
    rosbridge sometimes sets `values` to null or a string (errors); in those cases
    return {} so downstream chained `.get` calls do not break."""
    v = resp.get("values") if isinstance(resp, dict) else None
    return v if isinstance(v, dict) else {}


def _port_open(host: str, port: int, timeout: float = 1.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except (OSError, ConnectionError):
        return False


def _recv_exact(sock, n: int) -> bytes:
    """Read exactly n bytes; raise if the connection closes (empty recv)."""
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("WS connection closed by peer")
        buf += chunk
    return buf


def _read_ws_frame(sock) -> tuple[int, bytes]:
    """Read a WebSocket frame from the server (server→client frames are NOT masked).
    Return (opcode, payload). Limit the payload to 1 MiB for safety."""
    head = _recv_exact(sock, 2)
    op = head[0] & 0x0F
    plen = head[1] & 0x7F
    if plen == 126:
        plen = struct.unpack(">H", _recv_exact(sock, 2))[0]
    elif plen == 127:
        plen = struct.unpack(">Q", _recv_exact(sock, 8))[0]
    plen = min(plen, 1024 * 1024)
    payload = _recv_exact(sock, plen) if plen else b""
    return op, payload


def _ws_call(host: str, port: int, message: dict, *, tls: bool = False, timeout: float = 4.0) -> Optional[dict]:
    """Minimal WebSocket connection (RFC 6455) with no external dependencies.

    Send a JSON message and return the first TEXT frame with an `op` other than
    `status` (rosbridge emits one or more `{op:"status"}` before `service_response`).
    Any network error/timeout returns None instead of propagating: this way a
    a service that does NOT respond (e.g. `/rosauth/authenticate` when rosbridge runs
    without rosauth) is treated as "absent" and does NOT abort the rest of the probe.
    """
    import base64
    import os

    try:
        raw = socket.create_connection((host, port), timeout=timeout)
        if tls:
            # rosbridge_websocket_ssl with a self-signed certificate is common on robots.
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            sock = ctx.wrap_socket(raw, server_hostname=host)
        else:
            sock = raw
    except (OSError, ssl.SSLError):
        return None

    try:
        sock.settimeout(timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        handshake = (
            f"GET / HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        sock.sendall(handshake.encode())
        resp = b""
        while b"\r\n\r\n" not in resp:
            chunk = sock.recv(4096)
            if not chunk:
                return None
            resp += chunk
            if len(resp) > 8192:
                break
        if b"101 Switching Protocols" not in resp.split(b"\r\n", 1)[0]:
            return None

        # Send a masked TEXT frame (client MUST mask, RFC 6455 §5.1).
        payload = json.dumps(message).encode()
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        length = len(payload)
        if length < 126:
            header = bytes([0x81, 0x80 | length])
        elif length < 65536:
            header = bytes([0x81, 0x80 | 126]) + struct.pack(">H", length)
        else:
            header = bytes([0x81, 0x80 | 127]) + struct.pack(">Q", length)
        sock.sendall(header + mask + masked)

        # Read up to 8 frames while looking for the useful response. Skip frames of
        # control (ping/pong) and `{op:"status"}` messages that rosbridge emits
        # before/alongside service_response.
        for _ in range(8):
            op, data = _read_ws_frame(sock)
            if op == 0x8:           # CLOSE
                return None
            if op in (0x9, 0xA):    # PING / PONG → ignore
                continue
            if op != 0x1:           # only TEXT is relevant
                continue
            try:
                obj = json.loads(data.decode("utf-8", errors="replace"))
            except Exception:
                continue
            if not isinstance(obj, dict):
                continue  # partial/non-JSON-object frame: ignore
            if obj.get("op") == "status":
                continue  # rosbridge emits status before service_response
            return obj
        return None
    except (socket.timeout, TimeoutError, OSError):
        return None
    finally:
        try:
            sock.close()
        except Exception:
            pass


def _call_service(host: str, port: int, service: str, args: dict | None = None,
                  tls: bool = False, timeout: float = 4.0) -> Optional[dict]:
    msg = {"op": "call_service", "service": service}
    if args is not None:
        msg["args"] = args
    return _ws_call(host, port, msg, tls=tls, timeout=timeout)


class ROS2RosbridgeProbeModule(AttackModule):
    MODULE_NAME = "ros2_rosbridge_probe"
    ROS_VERSION = "any"
    REQUIRES_ROS = False
    PHASE = "recon"
    DEFAULT_DURATION = 10
    DESCRIPTION = (
        "Detect rosbridge_websocket (ports 9090/9091) and enumerate topics/"
        "services/params over HTTP+WS without needing a ROS client. Common bypass "
        "on robots with a web HMI. Detect rosauth and unencrypted transport (ws:// vs "
        "wss://). If it responds without auth → critical vector."
    )
    REQUIRED_PARAMS: list[str] = []
    OPTIONAL_PARAMS = ["duration_seconds"]

    def validate_params(self, params: TargetParams) -> None:
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        host = params.target_ip
        self.log.info(f"Probing rosbridge_websocket at {host} (ports {_CANDIDATE_PORTS})...")

        findings: list[Finding] = []
        raw: dict = {"host": host, "candidates": []}
        any_open = False

        for port in _CANDIDATE_PORTS:
            entry: dict = {"port": port, "open": False, "rosbridge": False}
            if not _port_open(host, port):
                raw["candidates"].append(entry)
                continue
            entry["open"] = True
            any_open = True
            self.log.info(f"Port {port}/tcp OPEN — testing WebSocket handshake...")

            for tls in (False, True):
                if tls and port not in (9091, 443):
                    continue
                proto = "wss" if tls else "ws"
                # /rosapi/topics: returns {topics: [...], types: [...]}. This is the call
                # which confirms rosbridge; retry because a rosbridge with
                # call_services_in_new_thread=false may be temporarily
                # blocked by a previous call.
                topics_resp = None
                for _attempt in range(4):
                    topics_resp = _call_service(host, port, "/rosapi/topics", args={}, tls=tls, timeout=6.0)
                    if topics_resp and topics_resp.get("op") == "service_response":
                        break
                    time.sleep(0.5)  # rosbridge may be temporarily ocupado
                if not topics_resp or topics_resp.get("op") != "service_response":
                    continue

                entry["rosbridge"] = True
                entry["proto"] = proto
                topics_list = _vals(topics_resp).get("topics", []) or []
                types_list = _vals(topics_resp).get("types", []) or []
                entry["topics_count"] = len(topics_list)
                entry["topics_sample"] = topics_list[:15]
                entry["types_sample"] = types_list[:15]
                self.log.warning(
                    f"rosbridge at {proto}://{host}:{port} confirmed — {len(topics_list)} exposed topics"
                )

                # /rosapi/services
                svcs_resp = _call_service(host, port, "/rosapi/services", args={}, tls=tls)
                if svcs_resp and svcs_resp.get("op") == "service_response":
                    svcs = _vals(svcs_resp).get("services", []) or []
                    entry["services_count"] = len(svcs)
                    entry["services_sample"] = svcs[:15]

                # /rosapi/get_param_names
                params_resp = _call_service(host, port, "/rosapi/get_param_names", args={}, tls=tls)
                if params_resp and params_resp.get("op") == "service_response":
                    names = _vals(params_resp).get("names", []) or []
                    entry["params_count"] = len(names)
                    entry["params_sample"] = names[:10]

                    # /rosapi/get_param for /rosdistro if available (ROS 1)
                    if "/rosdistro" in names:
                        gp = _call_service(host, port, "/rosapi/get_param",
                                           args={"name": "/rosdistro"}, tls=tls)
                        if gp and gp.get("op") == "service_response":
                            val = _vals(gp).get("value", "")
                            entry["rosdistro"] = val.strip() if isinstance(val, str) else str(val)

                # /rosapi_securityserver/get_token → if it responds, rosauth is present
                # If rosauth is NOT present, `/rosauth/authenticate` has no provider and
                # rosbridge (with default_call_service_timeout=0.0) does NOT respond → the
                # the call times out and _call_service returns None. If rosauth IS
                # present, service_response arrives with result=true (the call
                # was executed, even if authentication with false args is denied).
                # Require a truthy result to avoid marking it present based on a spurious frame.
                token_resp = _call_service(host, port, "/rosauth/authenticate",
                                           args={"mac": "?", "client": "?", "dest": "?",
                                                 "rand": "?", "t": 0, "level": "user", "end": 0},
                                           tls=tls)
                entry["rosauth_present"] = bool(
                    token_resp
                    and token_resp.get("op") == "service_response"
                    and token_resp.get("result")
                )

                break  # handshake already completed; do not retry TLS

            raw["candidates"].append(entry)

            # Findings for this entry
            if entry["rosbridge"]:
                findings.append(Finding(
                    title=f"rosbridge_websocket exposed at {entry['proto']}://{host}:{port}",
                    description=(
                        "rosbridge exposes the entire ROS network over WebSocket without requiring an "
                        "rclpy/rospy. An attacker can read topics, call services, and "
                        "publish messages without joining the rosmaster / DDS domain. "
                        "A common vector on robots with a web HMI."
                    ),
                    evidence=f"{entry.get('topics_count', 0)} topics, "
                             f"{entry.get('services_count', 0)} services, "
                             f"{entry.get('params_count', 0)} exposed parameters.",
                    severity=Severity.CRITICAL,
                ))
                if not entry.get("rosauth_present", False):
                    findings.append(Finding(
                        title=f"rosbridge without rosauth on port {port}",
                        description=(
                            "The `/rosauth/authenticate` endpoint does not respond — rosbridge "
                            "is configured WITHOUT authentication. Any client can "
                            "operate on the ROS network without presenting credentials."
                        ),
                        evidence=f"Service `/rosauth/authenticate` not exposed on {host}:{port}",
                        severity=Severity.CRITICAL,
                    ))

                # Unencrypted transport (ws:// instead of wss://): even if rosauth is enabled,
                # the token and all commands travel in plaintext → sniffing/MitM.
                if entry.get("proto") == "ws":
                    auth = entry.get("rosauth_present", False)
                    findings.append(Finding(
                        title=f"rosbridge using unencrypted transport (ws://) on port {port}",
                        description=(
                            "rosbridge uses plaintext WebSocket (ws://), not wss://. All "
                            "traffic — topics, published commands, and, if rosauth is present, the auth token — "
                            "travels unencrypted and can be intercepted by anyone on the "
                            "network (sniffing/MitM). " + (
                                "Since rosauth is also enabled, a captured token allows session replay: "
                                "transport encryption (wss://) is necessary for "
                                "authentication to provide any protection."
                                if auth else
                                "Combined with missing rosauth, controlling the ROS network is trivial."
                            )
                        ),
                        evidence=f"proto=ws (no TLS) · rosauth_present={auth} · {host}:{port}",
                        severity=Severity.HIGH if auth else Severity.MEDIUM,
                    ))

        if not any_open:
            findings.append(Finding(
                title="rosbridge not detected on typical ports",
                description=(
                    "Neither port 9090 nor 9091 is open. The robot does not expose "
                    "rosbridge (or it uses a non-standard port). To rule this out definitively, "
                    "run nmap across the full range."
                ),
                evidence=f"host={host}, ports probed={_CANDIDATE_PORTS}",
                severity=Severity.INFO,
            ))

        severity = max(
            (f.severity for f in findings),
            key=lambda s: [Severity.INFO, Severity.LOW, Severity.MEDIUM, Severity.HIGH, Severity.CRITICAL].index(s),
            default=Severity.INFO,
        )

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=(
                f"rosbridge_probe at {host}: "
                + (f"{sum(1 for c in raw['candidates'] if c['rosbridge'])} endpoint(s) confirmed"
                   if any_open else "no rosbridge detected")
            ),
            findings=findings,
            raw_output=json.dumps(raw, indent=2, ensure_ascii=False),
            success=True,
        )
