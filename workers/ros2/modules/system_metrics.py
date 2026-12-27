"""Host resource metrics exposed through /api/v1/system/info.

With `network_mode: host`, the worker's /proc and /sys reflect the real host.
For disk usage, use os.statvfs on the actual data directories (PCAPS_DIR/BAGS_DIR,
separate Docker volumes), not /data, which is the container root filesystem.
Deduplicate by device so each filesystem is listed only once."""
from __future__ import annotations

import logging
import os
import time
from typing import Optional


def _read_proc_stat() -> Optional[tuple[int, int]]:
    """Return (total_jiffies, idle_jiffies) for all CPUs."""
    try:
        with open("/proc/stat", "r") as f:
            line = f.readline()
        if not line.startswith("cpu "):
            return None
        parts = line.split()[1:]
        values = [int(p) for p in parts]
        # user, nice, system, idle, iowait, irq, softirq, steal, guest, guest_nice
        idle = values[3] + (values[4] if len(values) > 4 else 0)
        # guest and guest_nice are already included in user and nice.
        total = sum(values[:8])
        return total, idle
    except Exception:
        return None


def _cpu_percent(sample_interval: float = 0.3) -> Optional[float]:
    """CPU% from two blocking snapshots.

    Blocks for ~300ms between the two /proc/stat reads. Does not cache between
    calls because the worker runs with `--max-tasks-per-child=1` and each
    task starts in a fresh process (any in-memory cache is lost).
    Acceptable cost: the /system/info task already blocks for a few hundred ms
    for Celery inspect().
    """
    snap_a = _read_proc_stat()
    if snap_a is None:
        return None
    time.sleep(sample_interval)
    snap_b = _read_proc_stat()
    if snap_b is None:
        return None
    a_total, a_idle = snap_a
    b_total, b_idle = snap_b
    dt = b_total - a_total
    di = b_idle - a_idle
    if dt <= 0:
        return None
    return round(100.0 * (dt - di) / dt, 1)


def _read_meminfo() -> dict:
    """Parse /proc/meminfo and return byte values (not KB)."""
    info: dict[str, int] = {}
    try:
        with open("/proc/meminfo", "r") as f:
            for line in f:
                k, _, rest = line.partition(":")
                k = k.strip()
                # rest = "  12345 kB"
                parts = rest.strip().split()
                if not parts:
                    continue
                try:
                    val = int(parts[0]) * 1024  # kB → bytes
                except ValueError:
                    continue
                info[k] = val
    except Exception as exc:
        logging.getLogger(__name__).debug("Memory metrics incomplete (%s)", type(exc).__name__)
    return info


def _loadavg() -> Optional[list[float]]:
    try:
        with open("/proc/loadavg", "r") as f:
            parts = f.readline().split()
        return [float(parts[0]), float(parts[1]), float(parts[2])]
    except Exception:
        return None


def _disk_usage(path: str) -> Optional[dict]:
    try:
        s = os.statvfs(path)
        total = s.f_blocks * s.f_frsize
        free  = s.f_bavail * s.f_frsize
        used  = total - free
        return {
            "path": path,
            "total_bytes": total,
            "used_bytes":  used,
            "free_bytes":  free,
            "percent":     round(100.0 * used / total, 1) if total else 0.0,
        }
    except Exception:
        return None


def collect_system_resources() -> dict:
    """Complete system resource snapshot.

    Return a JSON-ready dict with:
      cpu:      {percent, count, load_avg: [1m, 5m, 15m]}
      memory:   {total, available, used, percent}  (bytes)
      swap:     {total, used, percent}             (bytes)
      disks:    [{path, total, used, free, percent}, ...]
                  container root + /data if mounted
    """
    cpu_pct = _cpu_percent()
    cpu_count = os.cpu_count() or 0
    load = _loadavg()

    mem = _read_meminfo()
    mem_total = mem.get("MemTotal", 0)
    mem_avail = mem.get("MemAvailable", 0) or (mem.get("MemFree", 0) + mem.get("Cached", 0))
    mem_used = max(mem_total - mem_avail, 0)
    swap_total = mem.get("SwapTotal", 0)
    swap_free = mem.get("SwapFree", 0)
    swap_used = max(swap_total - swap_free, 0)

    # Measure the rootfs (/) and actual data directories (Docker volumes).
    # Deduplicate by device AND usage signature (total/used/free): in dev, paths often
    # share a filesystem (one row); in production with separate volumes, each appears
    # share a filesystem. Deduplicating by `st_dev` is insufficient: a bind/Docker volume on
    # the SAME host disk has a different `st_dev` inside the container but
    # `statvfs` was identical → produced two identical rows (`/` and `/data/pcaps`).
    disks = []
    seen_dev: set[int] = set()
    seen_sig: set[tuple[int, int, int]] = set()
    candidate_paths = [
        "/",
        os.environ.get("PCAPS_DIR", "/data/pcaps"),
        os.environ.get("BAGS_DIR", "/data/bags"),
    ]
    for p in candidate_paths:
        if not os.path.isdir(p):
            continue
        try:
            dev = os.stat(p).st_dev
        except OSError:
            continue
        if dev in seen_dev:
            continue
        d = _disk_usage(p)
        if not d:
            continue
        sig = (d["total_bytes"], d["used_bytes"], d["free_bytes"])
        if sig in seen_sig:
            continue  # same backing store as a disk already listed (Docker volume)
        seen_dev.add(dev)
        seen_sig.add(sig)
        disks.append(d)

    return {
        "cpu": {
            "percent": cpu_pct,        # None the first time after worker boot
            "count":   cpu_count,
            "load_avg": load,          # [1m, 5m, 15m]  or None
        },
        "memory": {
            "total_bytes":     mem_total,
            "available_bytes": mem_avail,
            "used_bytes":      mem_used,
            "percent":         round(100.0 * mem_used / mem_total, 1) if mem_total else 0.0,
        },
        "swap": {
            "total_bytes": swap_total,
            "used_bytes":  swap_used,
            "percent":     round(100.0 * swap_used / swap_total, 1) if swap_total else 0.0,
        },
        "disks": disks,
        "timestamp": time.time(),
    }
