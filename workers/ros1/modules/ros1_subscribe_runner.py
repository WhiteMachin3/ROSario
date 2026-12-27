#!/usr/bin/env python3
"""Helper script for ROS 1 subscription in a separate process.

Invoked from ros1_topic_subscribe.py via subprocess.Popen to avoid
Python restriction that prevents creating child processes from daemon processes
(Celery ForkPoolWorkers are daemons).

Receives configuration as JSON through stdin to avoid exposing credentials
Redis credentials in the process argument list.
"""
import sys

# Ensure ROS packages are on sys.path before any imports.
# The subprocess inherits the Celery worker environment, which may not have
# /opt/ros/noetic/lib/python3/dist-packages on PYTHONPATH (only std_msgs
# is installed via apt; sensor_msgs, nav_msgs, etc. are only available here).
_ROS_PYTHON_PATH = "/opt/ros/noetic/lib/python3/dist-packages"
if _ROS_PYTHON_PATH not in sys.path:
    sys.path.insert(0, _ROS_PYTHON_PATH)

import array as _array_mod
import json
import math
import os
import time
import importlib
import base64

import redis as redis_lib


def _finite_or_none(x):
    """Convert NaN/±Inf to None — required because standard JSON does not allow them."""
    try:
        return float(x) if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def _serialize_image_raw(msg):
    try:
        from PIL import Image as PILImage
        import numpy as np
        import io as _io

        encoding = getattr(msg, "encoding", "rgb8")
        arr = np.frombuffer(bytes(msg.data), dtype=np.uint8)
        if encoding in ("rgb8", "bgr8"):
            arr = arr.reshape(msg.height, msg.width, 3)
            if encoding == "bgr8":
                arr = arr[..., ::-1]
            mode = "RGB"
        elif encoding == "mono8":
            arr = arr.reshape(msg.height, msg.width)
            mode = "L"
        else:
            # No decoder for this encoding — fall back to the generic decoder instead of
            # terminate the entire stream with a _kind:"error".
            return _serialize_generic(msg)
        img = PILImage.fromarray(arr, mode)
        if img.width > 800:
            ratio = 800 / img.width
            img = img.resize((800, int(img.height * ratio)))
        buf = _io.BytesIO()
        img.save(buf, format="JPEG", quality=70)
        return {
            "_kind": "image",
            "format": "jpeg",
            "width": img.width,
            "height": img.height,
            "data": base64.b64encode(buf.getvalue()).decode("ascii"),
        }
    except Exception:
        return _serialize_generic(msg)


_DTYPE_BY_CODE = {1: "i1", 2: "u1", 3: "i2", 4: "u2", 5: "i4", 6: "u4", 7: "f4", 8: "f8"}
_MAX_POINTCLOUD_POINTS = 8000


def _serialize_pointcloud2(msg):
    try:
        import numpy as np

        fields = list(getattr(msg, "fields", []))
        offsets = {}
        for f in fields:
            offsets[f.name] = (int(f.offset), _DTYPE_BY_CODE.get(int(f.datatype), "f4"))
        if not all(k in offsets for k in ("x", "y", "z")):
            return _serialize_generic(msg)

        point_step = int(msg.point_step)
        width = int(msg.width)
        height = int(msg.height)
        n_total = width * height
        raw = bytes(msg.data)
        if n_total <= 0 or point_step <= 0 or len(raw) < point_step * n_total:
            return _serialize_generic(msg)
        endian = ">" if getattr(msg, "is_bigendian", False) else "<"

        # Build the minimal structured dtype (x,y,z + optional intensity)
        names = ["x", "y", "z"]
        if "intensity" in offsets:
            names.append("intensity")
        formats = [endian + offsets[n][1] for n in names]
        offsets_list = [offsets[n][0] for n in names]
        dt = np.dtype({"names": names, "formats": formats, "offsets": offsets_list, "itemsize": point_step})

        arr = np.frombuffer(raw, dtype=dt, count=n_total)
        # Downsample
        if n_total > _MAX_POINTCLOUD_POINTS:
            stride = n_total // _MAX_POINTCLOUD_POINTS
            arr = arr[::stride][:_MAX_POINTCLOUD_POINTS]

        xyz = np.stack([arr["x"], arr["y"], arr["z"]], axis=1).astype("<f4")
        # Filtrar NaN/Inf
        mask = np.isfinite(xyz).all(axis=1)
        xyz = xyz[mask]

        out = {
            "_kind": "pointcloud",
            "count": int(xyz.shape[0]),
            "total": n_total,
            "frame_id": getattr(getattr(msg, "header", None), "frame_id", "") or "",
            "xyz": base64.b64encode(xyz.tobytes()).decode("ascii"),
        }
        if "intensity" in offsets:
            inten = arr["intensity"][mask].astype("<f4")
            out["intensity"] = base64.b64encode(inten.tobytes()).decode("ascii")
        return out
    except Exception:
        return _serialize_generic(msg)


def _serialize_laserscan(msg):
    return {
        "_kind": "laserscan",
        "angle_min": float(msg.angle_min),
        "angle_max": float(msg.angle_max),
        "angle_increment": float(msg.angle_increment),
        "range_min": float(msg.range_min),
        "range_max": float(msg.range_max),
        "ranges": [_finite_or_none(r) for r in msg.ranges],
    }


def _ros_to_dict(val):
    """Recursively serialize ROS message objects (with __slots__) to dictionaries."""
    if hasattr(val, "__slots__"):
        return {slot: _ros_to_dict(getattr(val, slot, None)) for slot in val.__slots__}
    if isinstance(val, _array_mod.array):
        return [_finite_or_none(v) if isinstance(v, float) else v for v in val]
    if isinstance(val, (bytes, bytearray)):
        return list(val)
    if isinstance(val, (list, tuple)):
        return [_ros_to_dict(v) for v in val]
    if isinstance(val, float):
        return val if math.isfinite(val) else None
    try:
        json.dumps(val)
        return val
    except TypeError:
        return str(val)


def _serialize_generic(msg):
    data = {}
    for slot in getattr(msg, "__slots__", []):
        try:
            data[slot] = _ros_to_dict(getattr(msg, slot))
        except Exception:
            pass
    return {"_kind": "generic", "data": data}


def serialize_message(msg, message_type: str):
    if "CompressedImage" in message_type:
        fmt = getattr(msg, "format", "jpeg")
        return {
            "_kind": "image",
            "format": "jpeg" if "jpeg" in fmt.lower() else fmt,
            "data": base64.b64encode(bytes(msg.data)).decode("ascii"),
        }
    if "Image" in message_type:
        return _serialize_image_raw(msg)
    if "LaserScan" in message_type:
        return _serialize_laserscan(msg)
    if "PointCloud2" in message_type:
        return _serialize_pointcloud2(msg)
    return _serialize_generic(msg)


def main():
    try:
        args = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError) as exc:
        sys.exit(f"Invalid JSON configuration on stdin: {exc}")
    subscription_id  = args["subscription_id"]
    topic            = args["topic"]
    message_type     = args["message_type"]
    master_uri       = args["master_uri"]
    duration_seconds = args["duration_seconds"]
    rate_hz          = float(args.get("rate_hz", 0))
    force_host_mapping = args.get("force_host_mapping")
    redis_url        = args["redis_url"]

    redis_client = redis_lib.from_url(redis_url)
    channel = f"rosario:topic:{subscription_id}"

    os.environ["ROS_MASTER_URI"] = master_uri
    # ROS_IP/ROS_HOSTNAME per target before rospy.init_node() — same fix as
    # AttackModule.execute() (rosario_contracts/base.py): this script runs
    # as a standalone subprocess (to work around the Celery
    # daemon restriction), so it does not go through execute() and needs the same computation for
    # separately. Without this, the rosmaster cannot complete the publisherUpdate
    # to this subscriber (advertises the container random hostname) and
    # the Inspector otherwise receives nothing even when the topic is publishing.
    try:
        from urllib.parse import urlparse
        from rosario_contracts import detect_outbound_ip
        master_host = urlparse(master_uri).hostname
        outbound_ip = detect_outbound_ip(master_host) if master_host else None
        if outbound_ip:
            os.environ["ROS_IP"] = outbound_ip
            os.environ["ROS_HOSTNAME"] = outbound_ip
    except Exception:
        pass
    if force_host_mapping:
        try:
            sys.path.insert(0, os.path.dirname(__file__))
            from ros1_recon import _apply_host_mapping
            _apply_host_mapping(force_host_mapping)
        except Exception:
            pass

    # tf/tfMessage (classic package `tf`) has the same binary layout as
    # tf2_msgs/TFMessage (both have a single `transforms` field of type
    # geometry_msgs/TransformStamped[]). Workers only install tf2 (not the
    # legacy package `tf`), so route it here without adding that dependency.
    _TF_LEGACY_ALIASES = {"tf/tfMessage": "tf2_msgs/TFMessage", "tf/Message": "tf2_msgs/TFMessage"}
    message_type = _TF_LEGACY_ALIASES.get(message_type, message_type)

    parts = message_type.split("/")
    if len(parts) != 2:
        redis_client.publish(
            channel,
            json.dumps({"_kind": "error", "error": f"Invalid message type: '{message_type}'"}),
        )
        redis_client.publish(channel, json.dumps({"_kind": "end", "received": 0}))
        return

    pkg, name = parts
    try:
        msg_mod = importlib.import_module(f"{pkg}.msg")
        msg_class = getattr(msg_mod, name)
    except Exception as e:
        redis_client.publish(
            channel,
            json.dumps({"_kind": "error", "error": f"Unresolvable type '{message_type}': {e}"}),
        )
        redis_client.publish(channel, json.dumps({"_kind": "end", "received": 0}))
        return

    import rospy

    min_interval = 1.0 / rate_hz if rate_hz > 0 else 0.0
    received = {"n": 0}
    last_publish = {"t": 0.0}

    rospy.init_node(
        f"rosario_insp_{subscription_id.replace('-', '')[:12]}",
        anonymous=True,
        disable_signals=True,
    )

    # disable_signals=True disables the SIGINT/SIGTERM handler of
    # rospy (required because this runner does not run in the main thread of
    # process that launched it) — but that means without its own handler,
    # the SIGTERM sent during cancellation (`os.killpg` en
    # ros1_topic_subscribe.py, when the Inspector is closed) kills the process
    # without allowing rospy to unregister from the rosmaster. The node remains
    # "a "zombie": registered indefinitely (with its services get_loggers/
    # set_logger_level, visible in the graph) until the worker is restarted
    # rosmaster. Same helper used by the other modules with
    # disable_signals=True (ver rosario_contracts/rospy_shutdown.py).
    from rosario_contracts import install_graceful_sigterm
    install_graceful_sigterm("cancelled by the user")

    def _callback(msg):
        now = time.time()
        if min_interval > 0 and (now - last_publish["t"]) < min_interval:
            return
        last_publish["t"] = now
        try:
            payload = serialize_message(msg, message_type)
        except Exception as exc:
            payload = {"_kind": "error", "error": f"{type(exc).__name__}: {exc}"}
        envelope = {
            "subscription_id": subscription_id,
            "topic": topic,
            "timestamp": now,
            "seq": received["n"],
            "payload": payload,
        }
        try:
            redis_client.publish(channel, json.dumps(envelope, default=str))
            received["n"] += 1
        except Exception:
            pass

    rospy.Subscriber(topic, msg_class, _callback, queue_size=10)

    end_time = time.time() + duration_seconds
    while time.time() < end_time and not rospy.is_shutdown():
        time.sleep(0.1)

    try:
        redis_client.publish(
            channel,
            json.dumps({"_kind": "end", "received": received["n"]}),
        )
    except Exception:
        pass
    finally:
        try:
            redis_client.close()
        except Exception:
            pass


if __name__ == "__main__":
    main()
