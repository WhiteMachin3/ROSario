"""Pure RTPS/CDR decoding primitives.

Extracted from `ros2_dds_sniffer` to be unit-testable WITHOUT ROS or rosario_contracts
(stdlib only). This is the technical contribution's standout feature: decoding DDS payloads without
joining the domain. Keeping these functions isolated allows deterministic testing
with byte fixtures (see `tests/test_rtps_codec.py`).
"""
from __future__ import annotations

import math
import struct
import sys
from typing import Optional

# Parameter IDs (RTPS spec section 9.6.2.2)
_PID_PAD = 0x0000
_PID_SENTINEL = 0x0001
_PID_TOPIC_NAME = 0x0005
_PID_TYPE_NAME = 0x0007

# Sanity bounds for Twist decoding: a real robot linear/angular velocity
# is finite and modest in magnitude (<< 1e3 m/s or rad/s). Without these bounds, ANY
# payload of ≥48 bytes is "decoded" as a Twist with absurd floats
# (e.g. linear=[2.3e+77, ...]), creating critical false positives.
_TWIST_ABS_MAX = 1e3
_FLOAT_TINY = sys.float_info.min  # 2.2e-308: below this = subnormal (never in real data)


def _decode_cdr_string(buf: bytes, le: bool) -> Optional[str]:
    """Decode a std_msgs/String from CDR. Layout: [4B length][string][null]."""
    if len(buf) < 4:
        return None
    fmt = "<I" if le else ">I"
    (str_len,) = struct.unpack_from(fmt, buf, 0)
    if str_len == 0 or str_len > len(buf) - 4:
        return None
    return buf[4:4 + str_len].rstrip(b"\x00").decode("utf-8", errors="replace")


def _decode_cdr_twist(buf: bytes, le: bool) -> Optional[dict]:
    """Decode a geometry_msgs/Twist (6×float64: linear + angular).

    Return None if the values are not a plausible Twist. The sanity validation
    is essential: without it, the sniffer reports noise (discovery/heartbeats) as
    Twists "decoded" with CRITICAL severity.
    """
    if len(buf) < 48:
        return None
    fmt = "<6d" if le else ">6d"
    try:
        vals = struct.unpack_from(fmt, buf, 0)
    except struct.error:
        return None
    for v in vals:
        # A real component is finite and bounded; it is either exactly 0.0 or a
        # normal float (subnormals do not appear in real telemetry, only in noise).
        if not math.isfinite(v) or abs(v) > _TWIST_ABS_MAX:
            return None
        if v != 0.0 and abs(v) < _FLOAT_TINY:
            return None
    lx, ly, lz, ax, ay, az = vals
    return {"linear": [lx, ly, lz], "angular": [ax, ay, az]}


def _parse_param_list(buf: bytes, le: bool) -> dict:
    """Parse an RTPS ParameterList from the SEDP payload. Return {pid: bytes}."""
    pids: dict[int, bytes] = {}
    fmt_hh = "<HH" if le else ">HH"
    off = 0
    while off + 4 <= len(buf):
        try:
            pid, length = struct.unpack_from(fmt_hh, buf, off)
        except struct.error:
            break
        off += 4
        if pid == _PID_SENTINEL:
            break
        if length == 0:
            continue
        if off + length > len(buf):
            break
        pids[pid] = buf[off:off + length]
        # length is in bytes and is already padded to 4
        off += length
    return pids


def _extract_string_pid(raw: bytes, le: bool) -> Optional[str]:
    """Extract a CDR PID string (4B length + UTF-8 + null)."""
    if len(raw) < 4:
        return None
    fmt = "<I" if le else ">I"
    try:
        (slen,) = struct.unpack_from(fmt, raw, 0)
    except struct.error:
        return None
    if slen == 0 or slen > len(raw) - 4:
        return None
    return raw[4:4 + slen].rstrip(b"\x00").decode("utf-8", errors="replace")


# ── RTPS submessage traversal: SEDP discovery + user-topic decoding ───────
_RTPS_MAGIC = b"RTPS"
_SM_DATA = 0x15

# Builtin SEDP EntityIds. These are octet arrays → ALWAYS big-endian (not swapped
# according to submessage endianness). Reading them with the submessage endianness (a bug
# previously) caused mismatches in little-endian packets and left discovery
# empty. Verified with real CycloneDDS: big-endian writer = 0x000100C2.
_SEDP_PUB_WRITER = 0x000003C2
_SEDP_SUB_WRITER = 0x000004C2
_SEDP_BUILTIN_WRITERS = {_SEDP_PUB_WRITER, _SEDP_SUB_WRITER}

_PID_ENDPOINT_GUID = 0x005A


def _entity_id_from_guid(raw: bytes) -> Optional[int]:
    """entityId (last 4 octets, big-endian) from the 16-byte GUID of
    PID_ENDPOINT_GUID. Matches the writerEntityId of the DATA submessages that endpoint
    will emit → key for mapping user-topic DATA → (topic, type)."""
    if len(raw) < 16:
        return None
    return int.from_bytes(raw[12:16], "big")


def _cdr_type_kind(type_name: Optional[str]) -> Optional[str]:
    """Classify a type name for the available CDR decoder. Accepts both forms:
    'std_msgs/msg/String' and 'std_msgs::msg::dds_::String_'."""
    if not type_name:
        return None
    if "std_msgs" in type_name and "String" in type_name:
        return "string"
    if "geometry_msgs" in type_name and "Twist" in type_name:
        return "twist"
    return None


def _skip_param_list(buf: bytes, start: int, le: bool) -> int:
    """Return the offset after a ParameterList SENTINEL (to skip the
    inlineQos when DATA has the Q flag, reaching the actual serializedPayload)."""
    fmt = "<HH" if le else ">HH"
    off = start
    while off + 4 <= len(buf):
        try:
            pid, length = struct.unpack_from(fmt, buf, off)
        except struct.error:
            return len(buf)
        off += 4
        if pid == _PID_SENTINEL:
            return off
        off += length
    return len(buf)


def _parse_rtps(packet: bytes, entity_map: dict, captured: list, log=None) -> None:
    """Iterate over RTPS packet submessages (does not mutate `packet`).

    - DATA to a builtin SEDP writer → records entity_map[entityId] = {topic,type,kind}.
    - DATA to a user writer → decodes using the announced TYPE (entity_map[writer_eid]);
      without a prior mapping, use a bounded (sanity-checked) heuristic marked 'heuristic'.

    Offsets verified against real CycloneDDS: octetsToInlineQos=16 →
    serializedPayload at body[4+oct_iq]; EntityId is always big-endian.
    """
    if len(packet) < 20 or not packet.startswith(_RTPS_MAGIC):
        return

    off = 20  # After the RTPS header (magic + version + vendor + guidPrefix).
    while off + 4 <= len(packet):
        sm_id = packet[off]
        flags = packet[off + 1]
        le = bool(flags & 0x01)        # E: submessage endianness
        try:
            (oct_to_next,) = struct.unpack_from("<H" if le else ">H", packet, off + 2)
        except struct.error:
            return
        body_start = off + 4
        body_end = len(packet) if oct_to_next == 0 else body_start + oct_to_next
        body = packet[body_start:body_end]

        if sm_id == _SM_DATA and len(body) >= 20:
            data_flag = bool(flags & 0x04)   # D: payload present
            inline_qos = bool(flags & 0x02)  # Q: inlineQos present
            try:
                (oct_to_iq,) = struct.unpack_from("<H" if le else ">H", body, 2)
            except struct.error:
                off = body_end
                continue
            # EntityId = octet array → fixed big-endian (independent of `le`).
            writer_eid = int.from_bytes(body[8:12], "big")

            payload_off = 4 + oct_to_iq      # Start of inlineQos or serializedPayload.
            if inline_qos:
                payload_off = _skip_param_list(body, payload_off, le)
            if payload_off + 4 > len(body):
                off = body_end
                continue

            payload = body[payload_off:]
            cdr_scheme = (payload[0] << 8) | payload[1]
            cdr_le = cdr_scheme in (0x0001, 0x0003)  # CDR_LE / PL_CDR_LE
            cdr_body = payload[4:]

            if data_flag and writer_eid in _SEDP_BUILTIN_WRITERS:
                pids = _parse_param_list(cdr_body, cdr_le)
                topic = _extract_string_pid(pids.get(_PID_TOPIC_NAME, b""), cdr_le)
                tname = _extract_string_pid(pids.get(_PID_TYPE_NAME, b""), cdr_le)
                eid = _entity_id_from_guid(pids.get(_PID_ENDPOINT_GUID, b""))
                if topic and tname:
                    clean_topic = topic[3:] if topic.startswith("rt/") else topic
                    rec = {"topic": clean_topic, "type": tname, "kind": _cdr_type_kind(tname)}
                    key = eid if eid is not None else clean_topic
                    if key not in entity_map and log:
                        loc = f"eid={eid:#010x}" if eid is not None else "no GUID"
                        log(f"[SEDP] {clean_topic} ({tname}) {loc}")
                    entity_map[key] = rec

            elif data_flag and writer_eid not in _SEDP_BUILTIN_WRITERS:
                rec = entity_map.get(writer_eid)
                decoded = None
                if rec is not None:
                    # Authoritative: decode ONLY using the type announced in SEDP.
                    kind = rec.get("kind")
                    if kind == "string":
                        s = _decode_cdr_string(cdr_body, cdr_le)
                        if s is not None and s.isprintable():
                            decoded = {"as_string": s, "topic": rec["topic"], "type": rec["type"], "via": "sedp"}
                    elif kind == "twist":
                        tw = _decode_cdr_twist(cdr_body, cdr_le)
                        if tw is not None:
                            decoded = {"as_twist": tw, "topic": rec["topic"], "type": rec["type"], "via": "sedp"}
                else:
                    # Without prior SEDP: bounded best-effort decoding (with Twist sanity checks).
                    if len(cdr_body) >= 48:
                        tw = _decode_cdr_twist(cdr_body, cdr_le)
                        if tw is not None:
                            decoded = {"as_twist": tw, "via": "heuristic"}
                    if decoded is None:
                        s = _decode_cdr_string(cdr_body, cdr_le)
                        if s is not None and len(s) >= 2 and s.isprintable():
                            decoded = {"as_string": s, "via": "heuristic"}

                entry = {
                    "writer_entity_id": f"0x{writer_eid:08X}",
                    "payload_len": len(cdr_body),
                    "cdr_le": cdr_le,
                    "hex_preview": cdr_body[:32].hex(),
                }
                if decoded:
                    entry["decoded"] = decoded
                captured.append(entry)

        off = body_end
