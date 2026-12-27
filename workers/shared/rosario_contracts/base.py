from __future__ import annotations

import os
import socket
from abc import ABC, abstractmethod
from typing import Optional

from .schemas import AuditReportSchema, Severity, TargetParams
from .log_emitter import LogEmitter
from .mitre import techniques_for
from .cvss_vectors import cvss_for
from .remediations import remediation_for


def detect_outbound_ip(target_ip: str) -> Optional[str]:
    """Local IP address the OS would use to reach `target_ip` (standard heuristic:
    a UDP "connect" sends no packet; it only resolves the route and lets us read
    which local IP the OS would use)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect((target_ip, 1))
            return s.getsockname()[0]
    except OSError:
        return None


class AttackModule(ABC):
    """Base contract for all attack/assessment modules.

    Subclasses MUST define these class attributes:
        MODULE_NAME  — unique identifier (e.g. "ros2_inject")
        ROS_VERSION  — "1" | "2" | "any"
        PHASE        — "recon" | "exploit" | "post"
        DESCRIPTION  — short description for the UI

    Optional attributes:
        REQUIRED_PARAMS — TargetParams fields required by this module. The
                          backend validates them BEFORE dispatching to Celery
                          (HTTP 422 if missing). If omitted, the module may run
                          without module-specific params (e.g. recon).
        OPTIONAL_PARAMS — TargetParams fields the module uses when present, but
                          does not require. Used as a hint for the UI."""

    MODULE_NAME: str
    ROS_VERSION: str
    # `ROS_VERSION="any"` means ROS 1 or ROS 2, not an arbitrary non-ROS host.
    # Only network-only modules may opt out of this requirement.
    REQUIRES_ROS: bool = True
    PHASE: str
    DESCRIPTION: str
    REQUIRED_PARAMS: list[str] = []
    OPTIONAL_PARAMS: list[str] = []
    # Celery queue where the module should run. By default, derived from
    # ROS_VERSION; a module can override it (rare). The backend reads this from
    # manifest to route, instead of inferring from the name prefix:
    #   "ros1" / "ros2" → fixed queue.
    #   "any"           → the backend chooses based on target.ros_version.
    QUEUE: str = ""
    # Capture the graph before/after run() for a visual diff. Only
    # useful for modules that observably change graph topology
    # (add/remove persistent nodes/topics/services). Opt-in
    # because each snapshot requires two full graph enumerations: do not
    # to avoid overhead in sniffers, DoS, or exfiltration modules, where a diff adds nothing.
    SUPPORTS_SNAPSHOT: bool = False
    # Default duration in seconds (s) prefilled by the frontend in the
    # launch form. Each module declares a value appropriate to its behavior.
    # XML-RPC/subprocess recon (~5s), passive sniffers (15-30s), captures
    # long (60s). The user can always override up to the 500s cap.
    DEFAULT_DURATION: int = 30

    @classmethod
    def queue(cls) -> str:
        """Celery queue for this module: the forced QUEUE or one derived from ROS_VERSION."""
        if cls.QUEUE:
            return cls.QUEUE
        return {"1": "ros1", "2": "ros2", "any": "any"}.get(cls.ROS_VERSION, "any")

    @classmethod
    def manifest(cls) -> dict:
        """Return static module metadata for the backend catalog."""
        model_schema = TargetParams.model_json_schema().get("properties", {})
        declared_params = set(cls.REQUIRED_PARAMS) | set(cls.OPTIONAL_PARAMS)
        param_schema: dict[str, dict] = {}
        for name in declared_params:
            prop = model_schema.get(name)
            if not isinstance(prop, dict):
                continue
            schema = dict(prop)
            variants = schema.pop("anyOf", None)
            if variants:
                schema.update(next((v for v in variants if v.get("type") != "null"), {}))
            param_schema[name] = {
                "type": schema.get("type", "string"),
                "default": schema.get("default"),
                "description": schema.get("description", ""),
            }
        return {
            "name": cls.MODULE_NAME,
            "ros_version": cls.ROS_VERSION,
            "requires_ros": bool(cls.REQUIRES_ROS),
            "phase": cls.PHASE,
            "description": cls.DESCRIPTION,
            "required_params": list(cls.REQUIRED_PARAMS),
            "optional_params": list(cls.OPTIONAL_PARAMS),
            "param_schema": param_schema,
            "default_duration": int(cls.DEFAULT_DURATION),
            "queue": cls.queue(),
        }

    def __init__(self, emitter: LogEmitter):
        self.log = emitter

    @abstractmethod
    def validate_params(self, params: TargetParams) -> None:
        """Raise ValueError if required parameters are missing for this module."""
        ...

    @abstractmethod
    def run(self, params: TargetParams) -> AuditReportSchema:
        """        Run the attack/assessment logic.
        - Must be synchronous (Celery handles async at the task level).
        - Must emit logs through self.log for the live stream.
        - Must always return AuditReportSchema, even after a partial failure."""
        ...

    # ── Revert ─────────────────────────────────────────────────────────────────
    # Modules that can revert their effects override these two methods.
    # `snapshot` is called BEFORE run() and captures what is needed to undo;
    # `revert` applies it later (POST /audits/{id}/revert endpoint). By
    # default, modules are not reversible (snapshot=None).
    def snapshot(self, params: TargetParams) -> "Optional[dict]":
        """Capture state to restore later (e.g. a parameter’s previous value)."""
        return None

    def revert(self, snapshot: dict, params: TargetParams) -> str:
        """Restore the state captured by `snapshot`. Return a text summary."""
        raise NotImplementedError(f"{self.MODULE_NAME} no soporta revert")

    # Only high/critical findings receive CVSS, and only if the
    # module vector is high band (score >= 7.0). This avoids giving
    # inconsistencies: (1) a low CVSS (e.g. 5.3 for discovery recon)
    # attached to a finding marked CRITICAL by offensive context; (2) an
    # informative findings a numeric score. CVSS is reserved for
    # demonstrated vulnerabilities; MITRE techniques label every finding.
    _CVSS_SEVERITIES = (Severity.HIGH, Severity.CRITICAL)
    _CVSS_MIN_SCORE = 7.0

    def _annotate_findings(self, result: AuditReportSchema) -> None:
        """Inject MITRE techniques and CVSS vector/score into report findings.

        Idempotent and non-destructive: preserve any per-finding values already
        set by the module (explicit override > module default)."""
        techniques = techniques_for(self.MODULE_NAME)
        cvss = cvss_for(self.MODULE_NAME)
        remediation = remediation_for(self.MODULE_NAME)
        for f in result.findings:
            if techniques and not f.mitre_techniques:
                f.mitre_techniques = list(techniques)
            if (
                cvss
                and f.cvss_vector is None
                and f.severity in self._CVSS_SEVERITIES
                and cvss[1] >= self._CVSS_MIN_SCORE
            ):
                f.cvss_vector, f.cvss_score = cvss
            if remediation and f.remediation is None:
                f.remediation = remediation

    def execute(self, params: TargetParams) -> AuditReportSchema:
        """Template method called by the worker task runner."""
        try:
            self.log.info(f"[{self.MODULE_NAME}] Starting execution against {params.target_ip}")
            self.validate_params(params)

            # set per-target ROS_IP/ROS_HOSTNAME before the module calls
            # rospy.init_node() (ver detect_outbound_ip) — applies to ROS 1 only,
            # rclpy/DDS does not use this XML-RPC announcement mechanism.
            if params.ros_version == "1" and params.target_ip:
                outbound_ip = detect_outbound_ip(params.target_ip)
                if outbound_ip:
                    os.environ["ROS_IP"] = outbound_ip
                    os.environ["ROS_HOSTNAME"] = outbound_ip

            # State capture, separated along two independent axes:
            #  - Before/after graph diff: only if declared by the module through
            #    SUPPORTS_SNAPSHOT (requires two graph enumerations).
            #  - Revert state: only if the module IMPLEMENTS snapshot()
            #    (i.e. overrides the base method). This ensures a param_set
            #    reversible captures its previous value without paying the cost of a graph diff.
            wants_graph = self.SUPPORTS_SNAPSHOT
            is_revertable = type(self).snapshot is not AttackModule.snapshot
            pre_snapshot = revert_snapshot = None
            if wants_graph:
                from .snapshot import SnapshotCapture
                pre_snapshot = SnapshotCapture.take_safe(params)
            if is_revertable:
                try:
                    revert_snapshot = self.snapshot(params)
                except Exception as exc:
                    self.log.warning(f"[{self.MODULE_NAME}] undo snapshot failed: {exc}")

            result = self.run(params)
            self._annotate_findings(result)

            if wants_graph:
                from .snapshot import SnapshotCapture
                result.pre_snapshot = pre_snapshot
                result.post_snapshot = SnapshotCapture.take_safe(params)
            if is_revertable:
                result.revert_snapshot = revert_snapshot

            self.log.success(f"[{self.MODULE_NAME}] Complete. Severity: {result.severity.value}")
            return result
        except Exception as exc:
            self.log.error(f"[{self.MODULE_NAME}] Error fatal: {type(exc).__name__}: {exc}")
            return AuditReportSchema(
                session_id=params.audit_session_id,
                module_name=self.MODULE_NAME,
                severity=Severity.INFO,
                summary=f"Execution failed: {type(exc).__name__}",
                findings=[],
                success=False,
                error_message=str(exc),
            )
