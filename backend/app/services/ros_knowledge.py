"""ROS knowledge base: entities → techniques (single declarative source).

Centralizes the mapping of ROS entities to relevant attack techniques, which
was previously duplicated in `attack_suggester` (audit chaining). This single
source contains:

  - patterns that classify a topic/service/action into a category (motion,
    camera, e-stop, navigation, TF, clock, lifecycle, service);
  - noise filters for infrastructure and introspection that are not useful targets;
  - a technique table mapping categories to modules, params, severity, and priority.

The consumer (suggester) supplies its own presentation logic (deduplication and
caps); domain knowledge lives here.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional

# ── Entity categories ─────────────────────────────────────────────────────
MOVEMENT = "movement"
IMAGE = "image"
ESTOP = "estop"
NAVIGATION = "navigation"
TF = "tf"
CLOCK = "clock"
LIFECYCLE = "lifecycle"
SERVICE = "service"

# ── Classification patterns ─────────────────────────────────────────────────
_MOVE_RE = re.compile(r"(cmd_vel|/cmd/|commands/velocity|/twist\b)", re.I)
_ESTOP_RE = re.compile(r"(e_?stop|emergency|halt|kill[_-]?switch|safety_stop)", re.I)
_NAV_RE = re.compile(r"(navigate_to_pose|move_base|nav2|/goal\b|follow_waypoints)", re.I)
_TF_RE = re.compile(r"^/tf(_static)?$", re.I)
_CLOCK_RE = re.compile(r"^/clock$", re.I)
_LIFECYCLE_RE = re.compile(r"(change_state|/transition_event|get_state|lifecycle)", re.I)
_IMAGE_TYPE_RE = re.compile(r"sensor_msgs/(msg/)?Image", re.I)
_CAMERA_NAME_RE = re.compile(r"(image_raw|/camera/|/image\b)", re.I)

# Infrastructure topics that are not useful attack targets.
NOISE_TOPICS = {"/rosout", "/rosout_agg", "/parameter_events", "/diagnostics"}
# Introspection/infrastructure services exposed by ROS 2 on every node.
SERVICE_NOISE_RE = re.compile(
    r"(/_action/|/describe_parameters|/get_parameter|/list_parameters|/set_parameters"
    r"|/get_available_|/get_transition_graph|^/rosapi/)", re.I)

def classify_topic(name: str, mtype: str = "") -> Optional[str]:
    """Category for a topic by name/type, or None if it is not a known target."""
    if name in NOISE_TOPICS:
        return None
    if _MOVE_RE.search(name):
        return MOVEMENT
    if _IMAGE_TYPE_RE.search(mtype or "") or _CAMERA_NAME_RE.search(name):
        return IMAGE
    if _TF_RE.search(name):
        return TF
    if _CLOCK_RE.search(name):
        return CLOCK
    if _NAV_RE.search(name):
        return NAVIGATION
    return None


def classify_service(name: str) -> Optional[str]:
    """Category for a service by name, or None if it is infrastructure/noise."""
    if is_estop(name):
        return ESTOP
    if _NAV_RE.search(name):
        return NAVIGATION
    if _LIFECYCLE_RE.search(name):
        return LIFECYCLE
    if SERVICE_NOISE_RE.search(name):
        return None
    return SERVICE


def is_estop(name: str) -> bool:
    return bool(_ESTOP_RE.search(name))


def is_nav(name: str) -> bool:
    return bool(_NAV_RE.search(name))


def lifecycle_node_of(service_name: str) -> str:
    """`/controller_server/change_state` → `/controller_server`."""
    return "/" + service_name.lstrip("/").split("/")[0]


# ── Technique table: category → how to exploit it ────────────────────────────

@dataclass(frozen=True)
class Technique:
    """How an entity category maps to a concrete attack."""
    module_base: str            # module base name (without a version prefix when version_specific)
    version_specific: bool      # True → ros{1,2}_<base>; False → the `any` module name is used as-is
    inject: str                 # "topic" | "service" | "none": which entity data to use
    reason: str                 # template with {entity}
    severity: str
    priority: int
    extra_params: Dict[str, str] = field(default_factory=dict)
    default_type: str = ""      # default message_type if the graph provides no type
    reason_key: str = ""


# Techniques ordered by relevance per category. Presentation (version,
# deduplication and caps) is handled by the consumer.
TECHNIQUES: Dict[str, List[Technique]] = {
    MOVEMENT: [
        Technique("inject", True, "topic",
                  "Exposed motion topic ({entity}): commands can be injected to hijack the base.",
                  "critical", 95, default_type="geometry_msgs/Twist", reason_key="suggestionMotionInject"),
        Technique("ros_replay_attack", False, "topic",
                  "Replay legitimate traffic on {entity} to reproduce captured maneuvers.",
                  "high", 70, default_type="geometry_msgs/Twist", reason_key="suggestionMotionReplay"),
    ],
    IMAGE: [
        Technique("ros_camera_spoof", False, "topic",
                  "Camera stream on {entity}: it can be replaced with fake images (perception spoofing).",
                  "high", 80, reason_key="suggestionCamera"),
    ],
    ESTOP: [
        Technique("ros_estop_inject", False, "none",
                  "Detected emergency-stop interface ({entity}): an attacker could trigger it and stop the robot.",
                  "critical", 90, reason_key="suggestionEstop"),
    ],
    NAVIGATION: [
        Technique("ros_nav_attack", False, "none",
                  "Accessible navigation stack ({entity}): destinations can be injected to hijack or deny navigation.",
                  "high", 78, extra_params={"attack_mode": "goal_flood"}, reason_key="suggestionNavigation"),
    ],
    LIFECYCLE: [
        Technique("ros2_lifecycle_kill", False, "none",
                  "Manageable lifecycle nodes (e.g. {entity}): they can be forced into the inactive state (DoS).",
                  "high", 75, reason_key="suggestionLifecycle"),
    ],
    TF: [
        Technique("tf_poison", True, "none",
                  "Exposed TF tree on {entity}: fake transforms can be injected to corrupt localization.",
                  "high", 65, reason_key="suggestionTf"),
    ],
    CLOCK: [
        Technique("ros_clock_attack", False, "none",
                  "Topic {entity} is present: time can be frozen/accelerated, disrupting timers and watchdogs.",
                  "medium", 55, extra_params={"attack_mode": "freeze"}, reason_key="suggestionClock"),
    ],
    SERVICE: [
        Technique("service_call", True, "service",
                  "Service callable without authentication ({entity}): it can be invoked with arbitrary arguments.",
                  "medium", 45, reason_key="suggestionService"),
    ],
}


def module_for(tech: Technique, ros_version: str) -> str:
    """Resolve a technique’s module name for the given ROS version."""
    v = ros_version if ros_version in ("1", "2") else "2"
    return f"ros{v}_{tech.module_base}" if tech.version_specific else tech.module_base
