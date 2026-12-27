"""Real-time ROS 1 subscriber.

Run rospy logic in an independent subprocess (ros1_subscribe_runner.py)
to avoid the error "daemonic processes are not allowed to have children"
that occurs when using multiprocessing.Process inside a
Celery ForkPoolWorker (which is a daemon process).
"""
from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import time

import redis as redis_lib


def run_topic_subscribe(
    subscription_id: str,
    topic: str,
    message_type: str,
    master_uri: str,
    duration_seconds: int,
    rate_hz: float,
    force_host_mapping,
    redis_client: redis_lib.Redis,
) -> dict:
    # db 1: same logs/streaming namespace as _redis_client, separate from the
    # Celery broker (db 0) so a log flood cannot evict
    # task queue keys.
    channel = f"rosario:topic:{subscription_id}"
    ready_key = f"rosario:topic:ready:{subscription_id}"
    deadline = time.monotonic() + 30
    while not redis_client.get(ready_key) and time.monotonic() < deadline:
        time.sleep(0.05)
    if not redis_client.get(ready_key):
        redis_client.publish(channel, json.dumps({"_kind": "error", "error": "WebSocket not connected"}))
        redis_client.publish(channel, json.dumps({"_kind": "end", "received": 0}))
        return {"subscription_id": subscription_id, "received": 0, "error": "WebSocket not connected"}

    redis_url = os.environ.get("REDIS_LOGS_URL", "redis://127.0.0.1:6379/1")
    runner = os.path.join(os.path.dirname(__file__), "ros1_subscribe_runner.py")

    args_json = json.dumps({
        "subscription_id": subscription_id,
        "topic": topic,
        "message_type": message_type,
        "master_uri": master_uri,
        "duration_seconds": duration_seconds,
        "rate_hz": rate_hz,
        "force_host_mapping": force_host_mapping,
        "redis_url": redis_url,
    })

    # `preexec_fn=os.setsid` puts the runner in its own process group: the
    # DELETE /topics/subscribe/{id} (closing the Inspector) revokes this Celery
    # task with SIGTERM, but that only killed THIS process (ForkPoolWorker) —
    # the rospy subprocess became orphaned (reparented to init) and continued
    # consuming the topic until duration_seconds elapsed (up to 600s). With its own
    # process group, the handler can explicitly terminate the runner
    # the SIGTERM handler below before this process exits.
    # Redis URLs may contain a password. Do not pass them in argv (visible
    # in `ps`/`docker top`) or inherit them in the runner environment: its only
    # the required copy is sent through stdin, which does not appear in the process list.
    runner_env = os.environ.copy()
    runner_env.pop("REDIS_URL", None)
    runner_env.pop("REDIS_LOGS_URL", None)
    proc = subprocess.Popen(
        [sys.executable, runner],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        stdin=subprocess.PIPE,
        env=runner_env,
        preexec_fn=os.setsid,
    )

    def _propagate_term(signum, frame):
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        except ProcessLookupError:
            pass
        raise SystemExit(0)

    old_handler = signal.signal(signal.SIGTERM, _propagate_term)
    try:
        _, stderr = proc.communicate(input=args_json.encode("utf-8"), timeout=duration_seconds + 15)
        if proc.returncode != 0 and stderr:
            # Publish the error to the channel so the frontend can display it.
            channel = f"rosario:topic:{subscription_id}"
            err_msg = stderr.decode("utf-8", errors="replace").strip()
            try:
                redis_client.publish(
                    channel,
                    json.dumps({"_kind": "error", "error": err_msg}),
                )
                redis_client.publish(channel, json.dumps({"_kind": "end", "received": 0}))
            except Exception:
                pass
    except subprocess.TimeoutExpired:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        except ProcessLookupError:
            pass
        proc.wait()
    finally:
        signal.signal(signal.SIGTERM, old_handler)

    return {"subscription_id": subscription_id, "exit_code": proc.returncode}
