"""Cleanly unregister rospy nodes using `disable_signals=True`.

`disable_signals=True` is needed for modules running inside a Celery ForkPoolWorker or their own subprocess (rospy may not be able to install its default SIGINT/SIGTERM handlers in those contexts). However, this leaves the process with NO SIGTERM handler. When terminated this way (session cancellation via `celery_app.control.revoke(terminate=True)` or duration timeout), the process exits immediately before rospy unregisters from the rosmaster. The node becomes a zombie, registered indefinitely with phantom `get_loggers` and `set_logger_level` services, until the rosmaster restarts. Dozens of `/rosario_insp_*` nodes can accumulate from cancelled Inspector sessions.

Install this handler immediately after `rospy.init_node(..., disable_signals=True)` in EVERY module that uses it. It calls `rospy.signal_shutdown()`; if the module checks `rospy.is_shutdown()` in its main loop (as most do), it also stops before the full duration elapses."""
from __future__ import annotations

import signal


def install_graceful_sigterm(reason: str = "session cancelled") -> None:
    import rospy

    def _handler(signum, frame):
        try:
            rospy.signal_shutdown(reason)
        except Exception:
            pass

    signal.signal(signal.SIGTERM, _handler)
