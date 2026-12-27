from __future__ import annotations

import json
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, field_validator

from app.config import settings
from app.utils import sanitize_json_value


class ScanCreate(BaseModel):
    # Accept a single IP (`192.168.1.5`) or CIDR (`192.168.1.0/24`).
    # nmap/scapy accept both formats; validate here that the value is
    # syntactically valid before dispatching to Celery.
    cidr: str
    interface: str = "eth0"
    # "Safe for physical hardware" profile: non-intrusive scan (no -sV/-O or SPDP probe,
    # uses -T2 timing) to reduce risk to fragile PLCs/embedded devices. Default = aggressive
    # (False) to avoid breaking the lab workflow.
    safe_mode: bool = False

    @field_validator("cidr", mode="before")
    @classmethod
    def _validate_cidr(cls, v):
        if not isinstance(v, str) or not v.strip():
            raise ValueError("cidr requerido (IP única o CIDR)")
        s = v.strip()
        import ipaddress
        try:
            if "/" in s:
                # CIDR — `strict=False` allows host bits to be set (e.g. 192.168.1.5/24)
                net = ipaddress.ip_network(s, strict=False)
                # Same host-bit budget as IPv4 (32 - min_bits),
                # shifted to 128 bits for IPv6.
                min_bits = (
                    settings.scan_min_prefix_bits if net.version == 4
                    else 128 - (32 - settings.scan_min_prefix_bits)
                )
                if net.prefixlen < min_bits:
                    raise ValueError(
                        f"red demasiado grande (/{net.prefixlen}, mínimo /{min_bits}) "
                        "— la herramienta está pensada para LAN/lab, no para escanear "
                        "segmentos completos"
                    )
            else:
                ipaddress.ip_address(s)
        except (ValueError, TypeError) as e:
            raise ValueError(f"cidr inválido: {e}") from e
        return s


class TargetOut(BaseModel):
    id: str
    scan_id: str
    ip: str
    hostname: Optional[str]
    ros_version: Optional[str]
    open_ports: List[int]
    ros_domain_id: Optional[int]
    master_uri: Optional[str]
    graph_json: Optional[dict]
    os_info: Optional[dict]
    services_json: Optional[dict]
    web_info: Optional[List[dict]]
    extra_info: Optional[dict]
    created_at: datetime
    last_seen_at: Optional[datetime] = None
    last_reachable: Optional[bool] = None
    watch_enabled: bool = False

    @field_validator("open_ports", mode="before")
    @classmethod
    def parse_ports(cls, v):
        if isinstance(v, str):
            return json.loads(v)
        return v

    @field_validator("graph_json", "os_info", "services_json", "extra_info", mode="before")
    @classmethod
    def parse_json_dict(cls, v):
        if isinstance(v, str) and v:
            v = json.loads(v)
        # graph_json may contain values serialized with ROS str(msg)
        # that may include binary bytes — sanitize before returning to the client.
        return sanitize_json_value(v)

    @field_validator("web_info", mode="before")
    @classmethod
    def parse_web_info(cls, v):
        if isinstance(v, str) and v:
            v = json.loads(v)
        return sanitize_json_value(v)

    model_config = ConfigDict(from_attributes=True)


class ScanOut(BaseModel):
    id: str
    cidr: str
    interface: str
    status: str
    celery_task_id: Optional[str]
    created_at: datetime
    completed_at: Optional[datetime]

    model_config = ConfigDict(from_attributes=True)


class ScanWithTargets(ScanOut):
    targets: List[TargetOut] = []
