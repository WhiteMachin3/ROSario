"""Capture network traffic per AuditSession with tcpdump in the background.

The worker task runner wraps `AttackModule.execute()` with a PcapRecorder:
- start() launches tcpdump as a background subprocess, filtered to target_ip.
- stop() sends SIGTERM and waits for the .pcap flush.
- The file is stored at /data/pcaps/{session_id}.pcap (shared volume with backend).

This provides per-audit forensic evidence and post-mortem debugging in Wireshark."""
from __future__ import annotations

import fcntl
import logging
import os
import shutil
import signal
import subprocess
import time
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

PCAPS_DIR = Path(os.environ.get("PCAPS_DIR", "/data/pcaps"))

# Maximum PCAP size in MB. tcpdump rotates when reached (excess is dropped).
# Generous value: most audits generate <10MB; a DoS or long sniff
# could generate several. 100MB is a reasonable cap to avoid filling the disk.
PCAP_MAX_MB = int(os.environ.get("PCAP_MAX_MB", "100"))

# Maximum warmup time after starting tcpdump. Wait for two signals:
#   1) tcpdump prints "listening on <iface>..." to stderr → libpcap attached
#   2) an additional grace period (~0.6s) so the kernel ring buffer
#      is assigned and the BPF filter is compiled. Without this, very fast modules
#      (param_dump = 1 XML-RPC call of ~5ms) finish before tcpdump
#      captures anything, leaving the PCAP with only the header (24 bytes).
PCAP_WARMUP_MAX_SECONDS = 2.0
PCAP_POST_LISTENING_GRACE = 0.6
PCAP_HEADER_SIZE = 24  # libpcap file header (magic+version+...)


def _has_tcpdump() -> bool:
    return shutil.which("tcpdump") is not None


def _safe_target_filter(target_ip: Optional[str]) -> str:
    """Build the tcpdump BPF filter. Only allow valid IPs to prevent
    command-line injection."""
    import ipaddress
    if not target_ip:
        return ""
    try:
        ipaddress.ip_address(target_ip)
    except (TypeError, ValueError):
        return ""
    return f"host {target_ip}"


class PcapRecorder:
    """Context-friendly wrapper around tcpdump.

    Usage:
        rec = PcapRecorder(session_id, target_ip="192.168.1.50", interface="eth0")
        rec.start()
        try:
            # ... run the audit ...
        finally:
            rec.stop()
        if rec.pcap_path.exists():
            ...
    """

    def __init__(
        self,
        session_id: str,
        target_ip: Optional[str],
        interface: Optional[str] = "any",
    ):
        self.session_id = session_id
        self.target_ip = target_ip
        self.interface = interface or "any"
        self.pcap_path = PCAPS_DIR / f"{session_id}.pcap"
        self._proc: Optional[subprocess.Popen] = None
        self._started = False

    def start(self) -> bool:
        """Launch tcpdump in the background. Return True if it started successfully."""
        if self._started:
            return True
        if not _has_tcpdump():
            logger.warning("PcapRecorder: tcpdump is not installed; capture is disabled")
            return False
        try:
            PCAPS_DIR.mkdir(parents=True, exist_ok=True)
        except Exception as e:
            logger.warning("PcapRecorder: could not create %s: %s", PCAPS_DIR, e)
            return False

        cmd = [
            "tcpdump",
            "-i", self.interface,
            "-w", str(self.pcap_path),
            "-Z", "root",               # Do NOT drop privileges (required to write
                                        #   to /data/pcaps, which is root-owned)
            "--immediate-mode",         # libpcap ≥1.5: disables the kernel delay
                                        #   PACKET_MMAP timer (which can drop packets
                                        #   from the first 100–200ms on bridges)
            "-s", "0",                  # capture full packets (no truncation)
            "-C", str(PCAP_MAX_MB),     # rotate when limit is reached (in MB)
            "-W", "1",                  # only 1 file (no actual FIFO rotation)
            "-U",                       # flush per packet (vs. buffered)
            "-n",                       # no resolver DNS
            # Do NOT use -q: tcpdump prints to stderr "listening on <iface>..."
            # when libpcap is already attached to the interface. Parse it as
            # initial readiness signal; then wait for a grace period
            # so the kernel ring buffer is operational.
        ]
        bpf = _safe_target_filter(self.target_ip)
        if bpf:
            cmd.append(bpf)

        try:
            self._proc = subprocess.Popen(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                start_new_session=True,  # own process group for clean SIGTERM handling
            )
            # non-blocking stderr so it can be read without blocking
            fcntl.fcntl(self._proc.stderr, fcntl.F_SETFL, os.O_NONBLOCK)

            # Wait until libpcap is ACTIVELY listening. tcpdump emits
            # the line "listening on <iface>, link-type ..." to stderr at that
            # time — before then, it writes the .pcap header but does not
            # capture yet. Without this synchronization, very fast modules
            # (param_dump = 1 XML-RPC call of ~5ms) finished before
            # tcpdump captured anything → PCAP contained only the header (24 bytes).
            deadline = time.time() + PCAP_WARMUP_MAX_SECONDS
            stderr_buf = b""
            ready = False
            while time.time() < deadline:
                if self._proc.poll() is not None:
                    # tcpdump exited: read the rest of stderr for diagnostics
                    try:
                        rest = self._proc.stderr.read() or b""
                        stderr_buf += rest
                    except Exception:
                        pass
                    msg = stderr_buf.decode(errors="replace")[:400]
                    logger.warning("PcapRecorder: tcpdump exited during startup: %s", msg)
                    self._proc = None
                    return False
                try:
                    chunk = self._proc.stderr.read(4096)
                    if chunk:
                        stderr_buf += chunk
                        if b"listening on" in stderr_buf:
                            ready = True
                            break
                except (BlockingIOError, OSError):
                    pass
                time.sleep(0.05)
            if not ready:
                logger.warning(
                    "PcapRecorder: timeout %.1fs waiting for tcpdump 'listening on', "
                    "the PCAP may be empty. stderr: %s",
                    PCAP_WARMUP_MAX_SECONDS,
                    stderr_buf.decode(errors="replace")[:200],
                )
            else:
                # Additional grace period: even after "listening on" is printed,
                # the kernel ring buffer and BPF filter may still be
                # settling. Without this sleep, modules < 100ms (param_dump)
                # produce an empty PCAP.
                time.sleep(PCAP_POST_LISTENING_GRACE)
            self._started = True
            logger.info(
                "PcapRecorder started session=%s iface=%s host=%s → %s (ready=%s)",
                self.session_id, self.interface, self.target_ip, self.pcap_path, ready,
            )
            return True
        except Exception as e:
            logger.warning("PcapRecorder: error starting tcpdump: %s", e)
            self._proc = None
            return False

    def stop(self, timeout: float = 5.0) -> bool:
        """Stop tcpdump and wait for flush. Return True if a PCAP is ready."""
        if not self._proc:
            return False
        try:
            # Send SIGTERM to the process group: tcpdump closes the file cleanly
            os.killpg(os.getpgid(self._proc.pid), signal.SIGTERM)
            self._proc.wait(timeout=timeout)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            try:
                self._proc.kill()
                self._proc.wait(timeout=timeout)
            except Exception:
                pass
        except Exception as e:
            logger.warning("PcapRecorder: error stopping tcpdump: %s", e)
        self._proc = None
        ok = self.pcap_path.exists() and self.pcap_path.stat().st_size > 0
        if ok:
            logger.info(
                "PcapRecorder stopped session=%s size=%dB",
                self.session_id, self.pcap_path.stat().st_size,
            )
        return ok

    def __enter__(self) -> "PcapRecorder":
        self.start()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.stop()
