"""Shared worker dispatch for registered ROS 1 and ROS 2 modules."""
from __future__ import annotations

from typing import Mapping

import redis

from .base import AttackModule
from .log_emitter import LogEmitter
from .pcap_recorder import PcapRecorder
from .schemas import TargetParams


def _resolve_module(
    module_name: str,
    registry: Mapping[str, type[AttackModule]],
    emitter: LogEmitter,
) -> type[AttackModule]:
    module_class = registry.get(module_name)
    if not module_class:
        emitter.error(f"Unknown module: {module_name}")
        raise ValueError(f"Unknown module: {module_name}")
    return module_class


def run_registered_module(
    module_name: str,
    params_dict: dict,
    registry: Mapping[str, type[AttackModule]],
    redis_client: redis.Redis,
) -> dict:
    params = TargetParams(**params_dict)
    emitter = LogEmitter(redis_client, params.audit_session_id)
    module_class = _resolve_module(module_name, registry, emitter)

    pcap = PcapRecorder(
        session_id=params.audit_session_id,
        target_ip=params.target_ip,
        interface=params.interface,
    )
    pcap.start()
    try:
        module = module_class(emitter)
        report = module.execute(params)
    finally:
        pcap.stop()
    return report.model_dump()


def revert_registered_module(
    module_name: str,
    params_dict: dict,
    snapshot: dict,
    registry: Mapping[str, type[AttackModule]],
    redis_client: redis.Redis,
) -> dict:
    params = TargetParams(**params_dict)
    emitter = LogEmitter(redis_client, params.audit_session_id)
    module_class = _resolve_module(module_name, registry, emitter)
    emitter.info(f"[{module_name}] Reverting attack…")
    summary = module_class(emitter).revert(snapshot or {}, params)
    emitter.success(f"[{module_name}] Revert complete: {summary}")
    return {"reverted": True, "summary": summary}
