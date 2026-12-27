"""Operations on user-uploaded rosbags in the ROS 2 worker (analysis and playback).
Reads a rosbag2 `.db3` file directly through SQLite (`topics`/`messages` schema),
so it does not depend on `metadata.yaml` (a standalone uploaded .db3 has none).
Deserializes with `rosidl_runtime_py`."""
from __future__ import annotations

import os
import sqlite3
import time
import heapq
from pathlib import Path

from rosario_contracts.bag_tools import summarize

_MAX_MESSAGES = 100_000  # cap to avoid exhausting memory with huge bags
_MAX_DB3_SEGMENTS = 128


def _db3_paths(path: str) -> list[str]:
    """Accept a standalone .db3 or the internal directory of a split rosbag2."""
    if not os.path.isdir(path):
        return [path]
    paths = sorted(str(p) for p in Path(path).glob("*.db3"))
    if not paths:
        raise ValueError("The rosbag2 directory contains no .db3 segments")
    if len(paths) > _MAX_DB3_SEGMENTS:
        raise ValueError(f"The rosbag2 exceeds the limit of {_MAX_DB3_SEGMENTS} segments")
    return paths


def _read_db3_ns(path: str, with_data: bool = False):
    """Iterate (name, type, t_nanoseconds, data|None) with an integer timestamp."""
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        topics = {tid: (name, typ) for tid, name, typ in
                  conn.execute("SELECT id, name, type FROM topics")}
        cols = "topic_id, timestamp, data" if with_data else "topic_id, timestamp"
        for row in conn.execute(f"SELECT {cols} FROM messages ORDER BY timestamp"):
            tid, ts = row[0], row[1]
            name, typ = topics.get(tid, ("?", ""))
            yield name, typ, ts, (row[2] if with_data else None)
    finally:
        conn.close()


def _read_db3(path: str, with_data: bool = False):
    """Iterate (name, type, t_seconds, data|None) from the .db3."""
    for name, typ, timestamp_ns, data in _read_db3_ns(path, with_data=with_data):
        yield name, typ, timestamp_ns / 1e9, data


def _read_bag(path: str, with_data: bool = False):
    """Iterate .db3 segments in global timestamp order with bounded memory."""
    paths = _db3_paths(path)
    if len(paths) == 1:
        yield from _read_db3(paths[0], with_data=with_data)
        return
    readers = [_read_db3_ns(segment, with_data=with_data) for segment in paths]
    try:
        for name, typ, timestamp_ns, data in heapq.merge(*readers, key=lambda row: row[2]):
            yield name, typ, timestamp_ns / 1e9, data
    finally:
        for reader in readers:
            reader.close()


def analyze(path: str) -> dict:
    """Offline analysis of a .db3: topic graph + secrets + anomalies."""
    from rclpy.serialization import deserialize_message
    from rosidl_runtime_py.utilities import get_message

    cache: dict = {}
    records = []
    for name, typ, t, data in _read_bag(path, with_data=True):
        text = None
        if typ:
            try:
                cls = cache.get(typ)
                if cls is None:
                    cls = cache[typ] = get_message(typ)
                text = str(deserialize_message(bytes(data), cls))[:2000]
            except Exception:
                text = None
        records.append({"topic": name, "type": typ, "t": t, "text": text})
        if len(records) >= _MAX_MESSAGES:
            break
    result = summarize(records)
    result["truncated"] = len(records) >= _MAX_MESSAGES
    return result


def playback(path: str, opts: dict, log) -> dict:
    """Replay the .db3 on the network: publish each topic with its actual type,
    respecting timestamps × speed. `loop` restarts until `duration` expires."""
    import rclpy
    from rclpy.node import Node
    from rclpy.serialization import deserialize_message
    from rosidl_runtime_py.utilities import get_message

    speed = float(opts.get("speed") or 1.0) or 1.0
    loop = bool(opts.get("loop"))
    duration = float(opts.get("duration_seconds") or 60.0)
    os.environ["ROS_DOMAIN_ID"] = str(int(opts.get("ros_domain_id") or 0))

    # Preload messages (topic, type, t, deserialized message).
    cache: dict = {}
    msgs = []
    for name, typ, t, data in _read_bag(path, with_data=True):
        try:
            cls = cache.get(typ)
            if cls is None:
                cls = cache[typ] = get_message(typ)
            msgs.append((name, typ, t, deserialize_message(bytes(data), cls)))
        except Exception:
            continue
        if len(msgs) >= _MAX_MESSAGES:
            break
    if not msgs:
        return {"published": 0, "topics": [], "loops": 0, "note": "empty bag or no resolvable types"}

    rclpy.init(args=None)
    node = Node("rosario_bag_player")
    pubs = {}
    for name, typ, _, _ in msgs:
        if name not in pubs:
            pubs[name] = node.create_publisher(cache[typ], name, 10)

    log.info(f"Playback of {len(msgs)} messages on {len(pubs)} topics (speed={speed}, loop={loop})")
    start = time.time()
    published = 0
    loops = 0
    try:
        while time.time() - start < duration:
            t0 = msgs[0][2]
            wall0 = time.time()
            for name, _typ, t, msg in msgs:
                if time.time() - start >= duration:
                    break
                delay = (t - t0) / speed - (time.time() - wall0)
                if delay > 0:
                    time.sleep(min(delay, 5.0))
                pubs[name].publish(msg)
                published += 1
            loops += 1
            if not loop:
                break
    finally:
        node.destroy_node()
        rclpy.shutdown()
    return {"published": published, "topics": sorted(pubs), "loops": loops}
