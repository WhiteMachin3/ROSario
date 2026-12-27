"""ROS 2 Celery worker: register attack modules and dispatch their tasks.

Each AttackModule is imported and added to MODULE_REGISTRY by MODULE_NAME so
the backend can launch it by name. A task instantiates the module with a
LogEmitter (live log/progress stream through Redis) and calls `execute()`."""
from __future__ import annotations

import os
from pathlib import Path

import redis as redis_lib
from celery import Celery, Task

from rosario_contracts import AttackModule, LogEmitter, load_custom_modules
from rosario_contracts.dispatch import run_registered_module, revert_registered_module

# Each import adds a module class to the registry below (name → class).
from modules.ros2_discover import ROS2DiscoverModule
from modules.ros2_recon import ROS2ReconModule
from modules.ros2_inject import ROS2InjectModule
from modules.ros2_service_call import ROS2ServiceCallModule
from modules.ros2_node_spoof import ROS2NodeSpoofModule
from modules.ros2_dos import ROS2DosModule
from modules.ros2_param_dump import ROS2ParamDumpModule
from modules.ros2_action_enum import ROS2ActionEnumModule
from modules.ros2_qos_probe import ROS2QoSProbeModule
from modules.ros2_qos_attack import ROS2QoSAttackModule
from modules.ros2_dark_domain import ROS2DarkDomainModule
from modules.ros2_discovery_storm import ROS2DiscoveryStormModule
from modules.ros2_secure_probe import ROS2SecureProbeModule
from modules.ros2_sros2_bypass import ROS2SROS2BypassModule
from modules.robot_fingerprint import RobotFingerprintModule
from modules.ros2_tf_poison import ROS2TFPoisonModule
from modules.ros2_action_hijack import ROS2ActionHijackModule
from modules.ros2_lifecycle_kill import ROS2LifecycleKillModule
from modules.ros_replay_attack import RosReplayAttackModule
from modules.ros2_dds_probe import ROS2DDSProbeModule
from modules.ros2_topic_listen import ROS2TopicListenModule
from modules.ros2_dds_sniffer import ROS2DDSSnifferModule
from modules.ros2_bag_steal import ROS2BagStealModule
from modules.ros2_rosbridge_probe import ROS2RosbridgeProbeModule
from modules.ros2_tf_tree import ROS2TfTreeModule
from modules.ros2_param_set import ROS2ParamSetModule
from modules.ros_clock_attack import RosClockAttackModule
from modules.ros_nav_attack import RosNavAttackModule
from modules.ros_log_exfil import RosLogExfilModule
from modules.ros_config_audit import RosConfigAuditModule
from modules.ros_camera_spoof import RosCameraSpoofModule
from modules.ros_estop_inject import RosEstopInjectModule
from modules.passive_traffic_audit import PassiveTrafficAuditModule
from modules.ros2_rtps_fuzz import ROS2RtpsFuzzModule

REDIS_URL = os.environ.get("REDIS_URL", "redis://127.0.0.1:6379/0")
# db 1: logs/activity/topic streaming, separate from the broker — LogEmitter and the
# Topic Inspector streaming lives here.
REDIS_LOGS_URL = os.environ.get("REDIS_LOGS_URL", "redis://127.0.0.1:6379/1")

celery_app = Celery(
    "rosario_ros2",
    broker=REDIS_URL,
    backend=REDIS_URL,
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    task_track_started=True,
    worker_prefetch_multiplier=1,
    # Explicit: if the worker starts before Redis accepts connections
    # (startup race despite `depends_on: condition: service_healthy`),
    # retry instead of exiting. Celery 6 changes the default to False; pinning it
    # this avoids both the deprecation warning and a silent regression.
    broker_connection_retry_on_startup=True,
)

MODULE_REGISTRY: dict[str, type[AttackModule]] = {
    "ros2_discover": ROS2DiscoverModule,
    "ros2_recon": ROS2ReconModule,
    "ros2_inject": ROS2InjectModule,
    "ros2_service_call": ROS2ServiceCallModule,
    "ros2_node_spoof": ROS2NodeSpoofModule,
    "ros2_dos": ROS2DosModule,
    "ros2_param_dump": ROS2ParamDumpModule,
    "ros2_action_enum": ROS2ActionEnumModule,
    "ros2_qos_probe": ROS2QoSProbeModule,
    "ros2_qos_attack": ROS2QoSAttackModule,
    "ros2_dark_domain": ROS2DarkDomainModule,
    "ros2_discovery_storm": ROS2DiscoveryStormModule,
    "ros2_secure_probe": ROS2SecureProbeModule,
    "ros2_sros2_bypass": ROS2SROS2BypassModule,
    "robot_fingerprint": RobotFingerprintModule,
    "ros2_tf_poison": ROS2TFPoisonModule,
    "ros2_action_hijack": ROS2ActionHijackModule,
    "ros2_lifecycle_kill": ROS2LifecycleKillModule,
    "ros_replay_attack": RosReplayAttackModule,
    "ros2_dds_probe": ROS2DDSProbeModule,
    "ros2_topic_listen": ROS2TopicListenModule,
    "ros2_dds_sniffer": ROS2DDSSnifferModule,
    "ros2_bag_steal": ROS2BagStealModule,
    "ros2_rosbridge_probe": ROS2RosbridgeProbeModule,
    "ros2_tf_tree": ROS2TfTreeModule,
    "ros2_param_set": ROS2ParamSetModule,
    "ros_clock_attack": RosClockAttackModule,
    "ros_nav_attack": RosNavAttackModule,
    "ros_log_exfil": RosLogExfilModule,
    "ros_config_audit": RosConfigAuditModule,
    "ros_camera_spoof": RosCameraSpoofModule,
    "ros_estop_inject": RosEstopInjectModule,
    "passive_traffic_audit": PassiveTrafficAuditModule,
    "ros2_rtps_fuzz": ROS2RtpsFuzzModule,
}

# Custom modules from modules/custom/, without modifying the core registry.
# A broken plugin or one whose MODULE_NAME collides with core is ignored with
# a log warning; it does not prevent worker startup.
MODULE_REGISTRY.update(
    load_custom_modules(Path(__file__).resolve().parent / "modules" / "custom", MODULE_REGISTRY)
)

_redis_client = redis_lib.from_url(REDIS_LOGS_URL)


# Read-only tasks may be redelivered after a child-process failure.
@celery_app.task(name="tasks.ros2.list_modules", acks_late=True, reject_on_worker_lost=True)
def list_modules() -> list[dict]:
    """Return the static manifest of all modules registered in this worker."""
    return [cls.manifest() for cls in MODULE_REGISTRY.values()]


@celery_app.task(name="tasks.ros2.run_module", bind=True)
def run_ros2_module(self: Task, module_name: str, params_dict: dict) -> dict:
    return run_registered_module(module_name, params_dict, MODULE_REGISTRY, _redis_client)


@celery_app.task(name="tasks.ros2.revert_module", bind=True)
def revert_ros2_module(self: Task, module_name: str, params_dict: dict, snapshot: dict) -> dict:
    """Undo the effect of an offensive module using its previous snapshot."""
    return revert_registered_module(module_name, params_dict, snapshot, MODULE_REGISTRY, _redis_client)


@celery_app.task(name="tasks.ros2.analyze_bag", bind=True)
def analyze_bag_ros2(self: Task, bag_job_id: str, path: str) -> dict:
    """Offline analysis of an uploaded rosbag2 (.db3): graph + secrets + anomalies."""
    from modules.bag_ops import analyze
    return analyze(path)


@celery_app.task(name="tasks.ros2.playback_bag", bind=True)
def playback_bag_ros2(self: Task, bag_job_id: str, path: str, opts: dict) -> dict:
    """Replay a rosbag2 (.db3) on the network as a fake robot."""
    from modules.bag_ops import playback
    emitter = LogEmitter(_redis_client, bag_job_id)
    return playback(path, opts, emitter)


@celery_app.task(name="tasks.scan.run_lan_scan", bind=True)
def run_lan_scan(self: Task, scan_id: str, cidr: str, interface: str, safe_mode: bool = False) -> dict:
    """LAN scan: nmap + passive ROS 2 detection.

    `safe_mode`: safe profile for physical hardware — no -sV/-O or SPDP probe.
    Default False (aggressive) for lab compatibility.
    """
    from modules.ros2_discover import run_lan_scan_impl
    from celery.exceptions import Ignore

    try:
        results = run_lan_scan_impl(scan_id, cidr, interface, _redis_client, safe_mode=safe_mode)
    except SystemExit as exc:
        # Celery revoke(terminate=True) interrupts the blocking nmap wait with
        # SystemExit. The scan helper has already stopped the nmap process
        # group; Ignore prevents Celery from trying to JSON-serialize that
        # control-flow exception as a task result.
        raise Ignore() from exc
    return results


@celery_app.task(name="tasks.ros2.subscribe_topic", bind=True)
def subscribe_topic(
    self: Task,
    subscription_id: str,
    topic: str,
    message_type: str,
    ros_domain_id: int,
    duration_seconds: int,
    rate_hz: float,
) -> dict:
    """Subscribe to a ROS 2 topic and stream messages to Redis pub/sub."""
    from modules.ros2_topic_subscribe import run_topic_subscribe

    return run_topic_subscribe(
        subscription_id=subscription_id,
        topic=topic,
        message_type=message_type,
        ros_domain_id=ros_domain_id,
        duration_seconds=duration_seconds,
        rate_hz=rate_hz,
        redis_client=_redis_client,
    )


@celery_app.task(name="tasks.scan.list_interfaces", bind=True,
                 acks_late=True, reject_on_worker_lost=True)
def list_interfaces(self: Task) -> list[dict]:
    """Enumerate relevant host network interfaces (network_mode: host).
    Filter loopback, Docker, and virtual interfaces. Return [{name, ip, prefix, network, ipv4, cidr, is_default}]."""
    from modules.ros2_discover import list_host_interfaces

    return list_host_interfaces()


@celery_app.task(name="tasks.scan.check_liveness", bind=True)
def check_liveness(self: Task, ip: str, ports: list[int] | None = None) -> dict:
    """On-demand liveness check against an already discovered target
    (ICMP, with TCP connect fallback on its known ports)."""
    from modules.scan.net_discovery import check_liveness as check_liveness_impl

    return check_liveness_impl(ip, ports)


@celery_app.task(name="tasks.ros2.probe_service", bind=True)
def probe_service(self: Task, ros_domain_id: int, service_name: str) -> dict:
    """Check whether a service exists without invoking it (`ros2 service type`)."""
    from modules.service_probe import probe_service as probe_service_impl

    return probe_service_impl(ros_domain_id, service_name)


@celery_app.task(name="tasks.scan.system_resources", bind=True,
                 acks_late=True, reject_on_worker_lost=True)
def system_resources(self: Task) -> dict:
    """Read host CPU / memory / disk (network_mode: host).

    No external dependencies: parse /proc/stat, /proc/meminfo, and /proc/loadavg.
    Disk metrics use os.statvfs on worker '/' (the container root filesystem,
    not the host — acceptable limitation: reflects the space available to
    PCAPs/bags/app database).
    """
    from modules.system_metrics import collect_system_resources
    return collect_system_resources()
