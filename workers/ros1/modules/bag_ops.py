"""Operations on user-uploaded rosbags in the ROS 1 worker (analysis and playback).
Uses `rosbag.Bag` (the Noetic `rosbag` package, always available). A ROS 1 .bag
is a single file, so it is opened directly."""
from __future__ import annotations

import os
import time

from rosario_contracts.bag_tools import summarize
from rosario_contracts import detect_outbound_ip, install_graceful_sigterm

_MAX_MESSAGES = 100_000


def analyze(path: str) -> dict:
    """Offline analysis of a ROS 1 .bag: topic graph + secrets + anomalies."""
    import rosbag

    records = []
    bag = rosbag.Bag(path, "r")
    try:
        for topic, msg, t in bag.read_messages():
            records.append({
                "topic": topic,
                "type": getattr(msg, "_type", ""),
                "t": t.to_sec(),
                "text": str(msg)[:2000],
            })
            if len(records) >= _MAX_MESSAGES:
                break
    finally:
        bag.close()
    result = summarize(records)
    result["truncated"] = len(records) >= _MAX_MESSAGES
    return result


def playback(path: str, opts: dict, log) -> dict:
    """Replay the .bag on the network: publish each topic with its actual type,
    respecting timestamps × speed; `loop` restarts until `duration` expires."""
    import rospy
    import rosbag

    speed = float(opts.get("speed") or 1.0) or 1.0
    loop = bool(opts.get("loop"))
    duration = float(opts.get("duration_seconds") or 60.0)

    # ROS_MASTER_URI + ROS_IP/ROS_HOSTNAME per target BEFORE rospy.init_node()
    # — without this, rospy does not know which rosmaster to announce to (it hangs
    # trying to connect to the default http://localhost:11311) and, if for
    # if one happened to be local, it would advertise with an incorrect hostname
    # resolvable (same bug documented by detect_outbound_ip for the other
    # ROS 1 modules).
    master_uri = opts.get("master_uri")
    if not master_uri:
        raise RuntimeError("master_uri required for ROS 1 playback (request is missing target_id)")
    os.environ["ROS_MASTER_URI"] = master_uri
    target_ip = opts.get("target_ip")
    if target_ip:
        outbound_ip = detect_outbound_ip(target_ip)
        if outbound_ip:
            os.environ["ROS_IP"] = outbound_ip
            os.environ["ROS_HOSTNAME"] = outbound_ip

    bag = rosbag.Bag(path, "r")
    msgs = []
    try:
        for topic, msg, t in bag.read_messages():
            msgs.append((topic, msg, t.to_sec()))
            if len(msgs) >= _MAX_MESSAGES:
                break
    finally:
        bag.close()
    if not msgs:
        return {"published": 0, "topics": [], "loops": 0, "note": "empty bag"}

    rospy.init_node("rosario_bag_player", anonymous=True, disable_signals=True)
    install_graceful_sigterm("playback cancelled")
    pubs = {}
    for topic, msg, _ in msgs:
        if topic not in pubs:
            pubs[topic] = rospy.Publisher(topic, type(msg), queue_size=10)
    time.sleep(0.5)  # buffer time for the master to register publishers

    log.info(f"Playback of {len(msgs)} messages on {len(pubs)} topics (speed={speed}, loop={loop})")
    start = time.time()
    published = 0
    loops = 0
    while time.time() - start < duration:
        t0 = msgs[0][2]
        wall0 = time.time()
        for topic, msg, t in msgs:
            if time.time() - start >= duration:
                break
            delay = (t - t0) / speed - (time.time() - wall0)
            if delay > 0:
                time.sleep(min(delay, 5.0))
            pubs[topic].publish(msg)
            published += 1
        loops += 1
        if not loop:
            break
    return {"published": published, "topics": sorted(pubs), "loops": loops}
