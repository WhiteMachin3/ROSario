"""
Real-time subscriber to a ROS 2 topic.

Each received message is serialized into a JSON envelope and published to the
Redis pub/sub `rosario:topic:{subscription_id}`, which the backend forwards to
the frontend over WebSocket. Special types (Image, LaserScan) use optimized
serializers; other types use the generic serializer.
"""
from __future__ import annotations

import base64
import io
import json
import math
import os
import time
from typing import Any

import redis as redis_lib


def _finite_or_none(x):
    """Convert NaN/±Inf to None (standard JSON does not support Infinity/NaN)."""
    try:
        return float(x) if math.isfinite(x) else None
    except (TypeError, ValueError):
        return None


def _normalize_type(message_type: str) -> str:
    """Accept 'std_msgs/String' or 'std_msgs/msg/String'; return the /msg/ form."""
    parts = message_type.split("/")
    if len(parts) == 2:
        return f"{parts[0]}/msg/{parts[1]}"
    return message_type


def _serialize_image_raw(msg) -> dict[str, Any]:
    """sensor_msgs/Image → JPEG base64 (max 800px wide)."""
    try:
        from PIL import Image as PILImage
        import numpy as np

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
        elif encoding == "rgba8":
            arr = arr.reshape(msg.height, msg.width, 4)
            mode = "RGBA"
        else:
            # Encoding without an image decoder (mono16, 16UC1 depth,
            # Bayer, etc.) — use the generic path (header + raw metadata instead of
            # nothing) instead of terminating the entire stream with _kind:"error".
            return _serialize_generic(msg)

        img = PILImage.fromarray(arr, mode)
        if img.width > 800:
            ratio = 800 / img.width
            img = img.resize((800, int(img.height * ratio)))
        buf = io.BytesIO()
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


def _serialize_compressed_image(msg) -> dict[str, Any]:
    fmt = getattr(msg, "format", "jpeg")
    return {
        "_kind": "image",
        "format": "jpeg" if "jpeg" in fmt.lower() else fmt,
        "data": base64.b64encode(bytes(msg.data)).decode("ascii"),
    }


_DTYPE_BY_CODE = {1: "i1", 2: "u1", 3: "i2", 4: "u2", 5: "i4", 6: "u4", 7: "f4", 8: "f8"}
_MAX_POINTCLOUD_POINTS = 8000


def _serialize_pointcloud2(msg) -> dict[str, Any]:
    try:
        import numpy as np

        fields = list(getattr(msg, "fields", []))
        offsets: dict[str, tuple[int, str]] = {}
        for f in fields:
            offsets[f.name] = (int(f.offset), _DTYPE_BY_CODE.get(int(f.datatype), "f4"))
        if not all(k in offsets for k in ("x", "y", "z")):
            # Without x/y/z there is no 3D cloud to draw, but the message remains
            # remains inspectable — do not discard it; show it through the generic path.
            return _serialize_generic(msg)

        point_step = int(msg.point_step)
        n_total = int(msg.width) * int(msg.height)
        raw = bytes(msg.data)
        if n_total <= 0 or point_step <= 0 or len(raw) < point_step * n_total:
            return _serialize_generic(msg)
        endian = ">" if getattr(msg, "is_bigendian", False) else "<"

        names = ["x", "y", "z"]
        if "intensity" in offsets:
            names.append("intensity")
        formats = [endian + offsets[n][1] for n in names]
        offsets_list = [offsets[n][0] for n in names]
        dt = np.dtype({"names": names, "formats": formats, "offsets": offsets_list, "itemsize": point_step})

        arr = np.frombuffer(raw, dtype=dt, count=n_total)
        if n_total > _MAX_POINTCLOUD_POINTS:
            stride = n_total // _MAX_POINTCLOUD_POINTS
            arr = arr[::stride][:_MAX_POINTCLOUD_POINTS]

        xyz = np.stack([arr["x"], arr["y"], arr["z"]], axis=1).astype("<f4")
        mask = np.isfinite(xyz).all(axis=1)
        xyz = xyz[mask]

        out: dict[str, Any] = {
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


def _serialize_laserscan(msg) -> dict[str, Any]:
    return {
        "_kind": "laserscan",
        "angle_min": float(msg.angle_min),
        "angle_max": float(msg.angle_max),
        "angle_increment": float(msg.angle_increment),
        "range_min": float(msg.range_min),
        "range_max": float(msg.range_max),
        "ranges": [_finite_or_none(r) for r in msg.ranges],
    }


def _serialize_generic(msg) -> dict[str, Any]:
    """Fallback: use message_to_ordereddict from rosidl_runtime_py."""
    try:
        from rosidl_runtime_py import message_to_ordereddict
        return {"_kind": "generic", "data": dict(message_to_ordereddict(msg))}
    except Exception:
        data: dict[str, Any] = {}
        if hasattr(msg, "get_fields_and_field_types"):
            for field in msg.get_fields_and_field_types():
                try:
                    data[field] = str(getattr(msg, field))
                except Exception:
                    pass
        return {"_kind": "generic", "data": data}


def serialize_message(msg, message_type: str) -> dict[str, Any]:
    norm = _normalize_type(message_type)
    if norm.endswith("/CompressedImage"):
        return _serialize_compressed_image(msg)
    if norm.endswith("/Image"):
        return _serialize_image_raw(msg)
    if norm.endswith("/LaserScan"):
        return _serialize_laserscan(msg)
    if norm.endswith("/PointCloud2"):
        return _serialize_pointcloud2(msg)
    return _serialize_generic(msg)


def run_topic_subscribe(
    subscription_id: str,
    topic: str,
    message_type: str,
    ros_domain_id: int,
    duration_seconds: int,
    rate_hz: float,
    redis_client: redis_lib.Redis,
) -> dict:
    """Subscribe to the topic and publish each serialized message to Redis pub/sub."""
    import rclpy
    from rosidl_runtime_py.utilities import get_message

    os.environ["ROS_DOMAIN_ID"] = str(ros_domain_id)
    channel = f"rosario:topic:{subscription_id}"
    ready_key = f"rosario:topic:ready:{subscription_id}"
    deadline = time.monotonic() + 30
    while not redis_client.get(ready_key) and time.monotonic() < deadline:
        time.sleep(0.05)
    if not redis_client.get(ready_key):
        redis_client.publish(channel, json.dumps({"_kind": "error", "error": "WebSocket is not connected"}))
        redis_client.publish(channel, json.dumps({"_kind": "end", "received": 0}))
        return {"subscription_id": subscription_id, "received": 0, "error": "WebSocket is not connected"}

    min_interval = 1.0 / rate_hz if rate_hz and rate_hz > 0 else 0.0

    norm_type = _normalize_type(message_type)
    try:
        msg_class = get_message(norm_type)
    except Exception as e:
        redis_client.publish(
            channel,
            json.dumps({"_kind": "error", "error": f"unresolvable type '{norm_type}': {e}"}),
        )
        redis_client.publish(
            channel,
            json.dumps({"_kind": "end", "received": 0}),
        )
        return {"subscription_id": subscription_id, "received": 0, "error": str(e)}

    received = {"n": 0}
    last_publish = {"t": 0.0}

    rclpy.init()
    node = rclpy.create_node(f"rosario_insp_{subscription_id.replace('-', '')[:12]}")

    def _callback(msg):
        now = time.time()
        if min_interval > 0 and (now - last_publish["t"]) < min_interval:
            return
        last_publish["t"] = now
        try:
            payload = serialize_message(msg, message_type)
        except Exception as e:
            payload = {"_kind": "error", "error": f"{type(e).__name__}: {e}"}
        envelope = {
            "subscription_id": subscription_id,
            "topic": topic,
            "timestamp": now,
            "seq": received["n"],
            "payload": payload,
        }
        try:
            # allow_nan=False forces an error instead of emitting invalid JSON;
            # fallback with default=str handles non-serializable types.
            try:
                text = json.dumps(envelope, default=str, allow_nan=False)
            except ValueError:
                # Sanitize NaN/Inf in the generic payload before retrying
                envelope["payload"] = json.loads(
                    json.dumps(envelope["payload"], default=str)
                    .replace("NaN", "null").replace("Infinity", "null").replace("-Infinity", "null")
                )
                text = json.dumps(envelope, default=str, allow_nan=False)
            redis_client.publish(channel, text)
            received["n"] += 1
        except Exception:
            pass

    node.create_subscription(msg_class, topic, _callback, 10)

    end_time = time.time() + duration_seconds
    try:
        while time.time() < end_time:
            rclpy.spin_once(node, timeout_sec=0.1)
    finally:
        node.destroy_node()
        # Cancel (DELETE /topics/subscribe/{id}) revokes this task with
        # SIGTERM; billiard interrupts rclpy.spin_once() with SystemExit, which
        # falls through here. In this path the rcl context has ALREADY been shut down
        # before this `finally` block (unlike the normal path when duration_seconds
        # expires) — calling rclpy.shutdown() again raised RCLError('rcl_shutdown already called')
        # in the worker log for every cancellation, even though the effect (node destroyed, stream
        # closed) had already been achieved. `rclpy.ok()` avoids the duplicate call
        # without changing normal-path behavior.
        if rclpy.ok():
            rclpy.shutdown()
        # Sentinel so the frontend knows the stream has ended
        try:
            redis_client.publish(
                channel,
                json.dumps({"_kind": "end", "received": received["n"]}),
            )
        except Exception:
            pass

    return {"subscription_id": subscription_id, "received": received["n"]}
