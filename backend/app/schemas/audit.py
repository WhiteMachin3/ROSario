from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.utils import sanitize_json_value, sanitize_text


# Client fields that count as "provided" for validation of
# REQUIRED_PARAMS. Exclude target_id/module_name/duration_seconds (which have
# default) and interface (which also has one).
_CLIENT_PARAM_FIELDS = (
    "topic", "message_type", "message_payload",
    "service_name", "service_type", "service_args",
    "spoof_node_name", "force_host_mapping",
    "tf_parent_frame", "tf_child_frame", "tf_offset_x", "tf_offset_y", "tf_yaw_deg",
    "target_node", "param_name", "param_value", "attack_mode",
    "width", "height", "encoding", "image_b64", "ssrf_target_url",
    "suppress_legit_publisher", "action_name",
)


class AuditCreate(BaseModel):
    # Reject unknown fields (typos, parameters mistakenly nested under
    # "params") with an explicit 422 instead of silently discarding them. With
    # Pydantic’s default (`extra="ignore"`), a misspelled parameter could
    # reach a module as None and enable a more aggressive mode without any
    # warning (e.g. ros1_node_kill without target_node → kill_all).
    model_config = ConfigDict(extra="forbid")

    target_id: str
    module_name: str
    # Module-specific parameters (merged with target data in the service).
    topic: Optional[str] = None
    message_type: Optional[str] = None
    message_payload: Optional[Dict[str, Any]] = None
    service_name: Optional[str] = None
    service_type: Optional[str] = None
    service_args: Optional[Dict[str, Any]] = None
    spoof_node_name: Optional[str] = None
    # If the client omits duration_seconds, the service fills it with the
    # The module’s `default_duration` (declared in AttackModule.DEFAULT_DURATION,
    # exposed through the catalog). Maximum 500s, below the backend’s
    # stale_session_seconds=600 so long-running modules are not
    # aborted prematurely by the stale-session poller.
    duration_seconds: Optional[int] = Field(default=None, ge=1, le=500)
    # No default: in a Docker deployment with `network_mode: host`,
    # "eth0" inside the worker is the host’s actual physical interface, not the
    # of the lab/robot — a fixed default causes false negatives
    # default bridge network. Sniffing modules may be silent. Each module resolves `None` to
    # `resolve_sniff_interface(target_ip, interface)`, using the routing table
    # to the target instead of a fixed interface name.
    interface: Optional[str] = None
    force_host_mapping: Optional[Dict[str, str]] = None
    tf_parent_frame: Optional[str] = None
    tf_child_frame: Optional[str] = None
    # Custom offset for poisoned TF (interactive 3D editor). Without it,
    # tf_poison modules use their hardcoded default (+10m X/Y, 90° yaw).
    tf_offset_x: Optional[float] = None
    tf_offset_y: Optional[float] = None
    tf_yaw_deg: Optional[float] = None
    target_node: Optional[str] = None
    param_name: Optional[str] = None
    param_value: Optional[str] = None
    attack_mode: Optional[str] = None
    # Camera spoof (ros_camera_spoof). Default 640x480; generous cap at 4096
    # to allow high-resolution demos without permitting a pathological frame
    # (e.g. 20000x20000 ≈ 1.2GB per frame at 10Hz, saturating the network and causing worker OOM).
    width: Optional[int] = Field(default=None, ge=1, le=4096)
    height: Optional[int] = Field(default=None, ge=1, le=4096)
    encoding: Optional[str] = None
    image_b64: Optional[str] = None
    # SSRF through the rosmaster slave API (ros1_xml_ssrf)
    ssrf_target_url: Optional[str] = None
    # TF poisoning: silence the legitimate publisher before injection (opt-in; see schemas.py)
    suppress_legit_publisher: bool = False
    # Limit ros2_action_hijack to one action — without this, it attacks all actions in the domain.
    action_name: Optional[str] = None
    # Explicit confirmation for physical-risk N≥2 modules (they interfere with or can
    # damage the robot). A frontend modal (AuditLauncher) is not sufficient by
    # itself: a direct API call or playbook could launch an
    # N3 module without passing through a modal. See `_validate_against_catalog`.
    confirm_risk: bool = False

    @model_validator(mode="after")
    def _validate_against_catalog(self) -> "AuditCreate":
        """Reject unknown module_name values and missing REQUIRED_PARAMS before dispatching
        to Celery.

        If workers have not responded to the initial catalog fetch, reject the
        launch with a clear message (fail closed) instead of accepting it blindly.
        The catalog loads as soon as a worker responds, so the rejection window
        lasts only a few seconds after startup.
        """
        # Lazy import to avoid schemas → services → schemas cycle
        from app.services import module_catalog
        from app.services.phys_risk import phys_risk_of, requires_risk_confirmation

        provided = {
            field for field in _CLIENT_PARAM_FIELDS
            if getattr(self, field) not in (None, "", {}, [])
        }
        ok, err = module_catalog.validate(self.module_name, provided)
        if not ok:
            raise ValueError(err)

        if requires_risk_confirmation(self.module_name) and not self.confirm_risk:
            risk = phys_risk_of(self.module_name)
            raise ValueError(
                f"Module '{self.module_name}' has physical risk N{risk} "
                "(it may interfere with, move, or damage the robot) — explicit "
                "confirm_risk=true is required to launch it."
            )
        return self


class AuditReportOut(BaseModel):
    id: str
    session_id: str
    module_name: str = ""
    severity: str
    summary: str
    findings: List[Dict]
    raw_output: Optional[str]
    success: bool
    error_message: Optional[str]
    created_at: datetime
    target_id: str = ""           # model property → session.target_id
    target_ip: str = ""           # model property → session.target.ip
    pcap_available: bool = False  # populated by the model property
    bag_available: bool = False   # same for rosbag (ros{1,2}_bag_steal)
    has_graph_diff: bool = False  # before/after snapshots available → graph diff
    revertable: bool = False      # the attack can be reverted
    reverted: bool = False        # already reverted
    suggested_attacks: List[Dict] = []  # suggested next steps (kill chain)

    @field_validator("findings", mode="before")
    @classmethod
    def parse_findings(cls, v):
        if isinstance(v, str):
            v = json.loads(v)
        return sanitize_json_value(v)

    @field_validator("raw_output", "error_message", "summary", mode="before")
    @classmethod
    def _sanitize_text(cls, v):
        return sanitize_text(v) if isinstance(v, str) else v

    model_config = ConfigDict(from_attributes=True)


class AuditSessionOut(BaseModel):
    id: str
    target_id: str
    module_name: str
    status: str
    celery_task_id: Optional[str]
    created_at: datetime
    completed_at: Optional[datetime]
    report: Optional[AuditReportOut] = None

    model_config = ConfigDict(from_attributes=True)
