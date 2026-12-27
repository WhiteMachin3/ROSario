"""Helper for modules with blocking work (scapy.sniff, subprocesses, or high-rate loops) that should not be instrumented line by line.

Starts a daemon thread that emits `emitter.progress(fraction, stage)` every `interval` seconds. The caller only needs to wrap the blocking section in the context manager:

    with ProgressTicker(self.log, params.duration_seconds, stage="sniffing"):
        scapy.sniff(iface=..., timeout=duration, ...)

On exit, mark progress as 1.0. If the section finishes before the deadline (timeout = duration_seconds), the final tick will be below 1.0; the context manager corrects this by emitting 1.0 when it closes."""
from __future__ import annotations

import threading
import time
from typing import Optional


class ProgressTicker:
    def __init__(self, emitter, duration_seconds: float, *, stage: str = "", interval: float = 1.0):
        self._emitter = emitter
        self._duration = max(0.5, float(duration_seconds))
        self._stage = stage
        # 1s is a good balance: a 30s sniff produces 30 publishes (does not flood
        # Redis) while keeping the UI responsive.
        self._interval = max(0.25, float(interval))
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._start_ts: float = 0.0

    def _run(self) -> None:
        while not self._stop.wait(self._interval):
            elapsed = time.time() - self._start_ts
            f = min(0.99, elapsed / self._duration)  # never emit 1.0 from the thread
            try:
                self._emitter.progress(f, self._stage)
            except Exception:
                # A Redis failure should not bring down the module
                pass

    def __enter__(self) -> "ProgressTicker":
        self._start_ts = time.time()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
        try:
            self._emitter.progress(1.0, self._stage)
        except Exception:
            pass
