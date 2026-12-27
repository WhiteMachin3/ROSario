"""Pydantic schemas for the contract between workers and the backend.

Define the shared vocabulary: Severity, Finding, and AuditReportSchema (what a
module produces), plus TargetParams (what it receives). These have no ROS
dependencies, so workers and backend use the same types."""
from __future__ import annotations

from enum import Enum
from typing import Dict, List, Literal, Optional
from datetime import datetime, timezone

from pydantic import BaseModel, Field


class Severity(str, Enum):
    INFO = "info"
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


class Finding(BaseModel):
    title: str
    description: str
    evidence: Optional[str] = None
    severity: Severity
    # Confidence that a finding reflects a real EFFECT, not merely that the module ran:
    #   confirmed → observed effect (e.g. a subscriber received an injection, a consumer
    #               of /tf exists, a goal was accepted, or a transition was confirmed).
    #   likely    → direct recon/enumeration observation (the resource exists and is accessible).
    #   potential → action attempted without confirming its effect (published without a receiver, goal not
    #               accepted, impact not measured).
    # Default "likely": findings from modules that do not yet measure effects explicitly.
    confidence: Literal["confirmed", "likely", "potential"] = "likely"

    # --- Methodology mapping (injected by AttackModule.execute from the
    #     static mitre.py / cvss_vectors.py tables) ---
    # MITRE ATT&CK techniques (Enterprise Txxxx + ICS T0xxx) used by the module.
    mitre_techniques: List[str] = Field(default_factory=list)
    # CVSS 3.1 base vector and score for the demonstrated vulnerability class.
    # Only populated for findings of high or critical severity when the
    # module vector scores at least 7.0 (see AttackModule._annotate_findings).
    cvss_vector: Optional[str] = None
    cvss_score: Optional[float] = None
    # Concrete remediation: {title, steps[], references[]}. Injected from
    # remediations.py for each module.
    remediation: Optional[Dict] = None


class TargetParams(BaseModel):
    # --- Required parameters ---
    target_ip: str
    ros_version: Literal["1", "2"]
    audit_session_id: str
    # No default: each sniffing module resolves it using
    # `resolve_sniff_interface(target_ip, interface)` instead of assuming one

    interface: Optional[str] = None

    # --- ROS 1 ---
    master_uri: Optional[str] = None
    # Forced hostname→IP mapping for nodes that advertise unreachable addresses
    force_host_mapping: Optional[Dict[str, str]] = None

    # --- ROS 2 ---
    ros_domain_id: int = 0

    # --- Attack parameters (optional, depending on the module) ---
    topic: Optional[str] = None
    message_type: Optional[str] = None
    message_payload: Optional[dict] = None
    service_name: Optional[str] = None
    service_type: Optional[str] = None
    service_args: Optional[dict] = None
    spoof_node_name: Optional[str] = None
    duration_seconds: int = 30

    # --- Actions ROS 2 (ros2_action_hijack) ---
    # Without this, the module ALWAYS attacks every action in the domain; with
    # this, the operator can restrict it to a specific one (e.g. the one selected
    # in the graph).
    action_name: Optional[str] = None

    # --- Node target / param write (used by param_set and node_kill) ---
    # target_node: specific node to act on. In ROS 1, node_kill is
    # optional (without it → kill_all mode). In ROS 2, param_set is required
    # (parameters are per-node, not stored on a global server as in ROS 1).
    target_node: Optional[str] = None
    param_name: Optional[str] = None
    # Value as a string; the module infers its type (bool/int/float/str).
    param_value: Optional[str] = None

    # --- Attack mode (clock_attack: freeze | accelerate | zero) ---
    attack_mode: Optional[str] = None

    # --- TF Poison ---
    tf_parent_frame: Optional[str] = None  # defaults to "map" in modules
    tf_child_frame: Optional[str] = None   # defaults to "odom" in modules
    # Custom offset (interactive 3D editor): without values, +10m X/Y, 90° yaw (historical default).
    tf_offset_x: Optional[float] = None
    tf_offset_y: Optional[float] = None
    tf_yaw_deg: Optional[float] = None

    # --- Camera spoof (ros_camera_spoof) ---
    width: Optional[int] = None
    height: Optional[int] = None
    encoding: Optional[str] = None       # bgr8 | rgb8 | mono8…
    image_b64: Optional[str] = None      # custom frame in base64 (image_b64 mode)

    # --- SSRF through the rosmaster slave API (ros1_xml_ssrf) ---
    ssrf_target_url: Optional[str] = None

    # --- TF poisoning: silence the legitimate publisher (opt-in, more intrusive) ---
    # Without this, the real publisher (SLAM/odom) usually wins the race to
    # publishing, so the poisoned TF never takes visual precedence. With
    # this enabled, the module tries to terminate or temporarily deactivate the node
    # publishing legitimate TF before injection. The user chooses this
    # trade-off (which takes down the real node) from the attack tab.
    suppress_legit_publisher: bool = False


class AuditReportSchema(BaseModel):
    session_id: str
    module_name: str
    severity: Severity
    summary: str
    findings: List[Finding] = Field(default_factory=list)
    raw_output: Optional[str] = None
    success: bool
    error_message: Optional[str] = None
    # Graph snapshots before/after the module (exploit/post) → diff.
    pre_snapshot: Optional[Dict] = None
    post_snapshot: Optional[Dict] = None
    # Per-module state for reverting an attack; None if unsupported.
    revert_snapshot: Optional[Dict] = None


class LogEntry(BaseModel):
    session_id: str
    timestamp: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    level: Literal["info", "warning", "error", "success"] = "info"
    message: str
