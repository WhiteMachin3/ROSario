"""ROS 1 Celery worker: register attack modules and dispatch their tasks.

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
from modules.ros1_recon import ROS1ReconModule
from modules.ros1_inject import ROS1InjectModule
from modules.ros1_service_call import ROS1ServiceCallModule
from modules.ros1_node_spoof import ROS1NodeSpoofModule
from modules.ros1_dos import ROS1DosModule
from modules.ros1_param_dump import ROS1ParamDumpModule
from modules.ros1_master_takeover import ROS1MasterTakeoverModule
from modules.ros1_tf_poison import ROS1TFPoisonModule
from modules.robot_fingerprint import RobotFingerprintModule as RobotFingerprintROS1Module
from modules.ros1_topic_listen import ROS1TopicListenModule
from modules.ros1_traffic_capture import ROS1TrafficCaptureModule
from modules.ros1_bag_steal import ROS1BagStealModule
from modules.ros1_credential_sniff import ROS1CredentialSniffModule
from modules.ros1_xmlrpc_probe import ROS1XmlRpcProbeModule
from modules.ros1_node_kill import ROS1NodeKillModule
from modules.ros1_param_set import ROS1ParamSetModule
from modules.ros1_replay_attack import ROS1ReplayAttackModule
from modules.ros1_rosout_flood import ROS1RosoutFloodModule
from modules.ros_clock_attack import RosClockAttackModule
from modules.ros_nav_attack import RosNavAttackModule
from modules.ros_log_exfil import RosLogExfilModule
from modules.ros_config_audit import RosConfigAuditModule
from modules.ros_camera_spoof import RosCameraSpoofModule
from modules.ros_estop_inject import RosEstopInjectModule
from modules.ros1_xml_ssrf import ROS1XmlSsrfModule
from modules.passive_traffic_audit import PassiveTrafficAuditModule
from modules.ros2_rosbridge_probe import ROS2RosbridgeProbeModule

REDIS_URL = os.environ.get("REDIS_URL", "redis://127.0.0.1:6379/0")
# db 1: logs/activity/topic streaming, separated from the broker — LogEmitter and the
# Topic Inspector streaming lives here, not in the same DB as the queue for
# Celery.
REDIS_LOGS_URL = os.environ.get("REDIS_LOGS_URL", "redis://127.0.0.1:6379/1")

celery_app = Celery(
    "rosario_ros1",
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
    "ros1_recon": ROS1ReconModule,
    "ros1_inject": ROS1InjectModule,
    "ros1_service_call": ROS1ServiceCallModule,
    "ros1_node_spoof": ROS1NodeSpoofModule,
    "ros1_dos": ROS1DosModule,
    "ros1_param_dump": ROS1ParamDumpModule,
    "ros1_master_takeover": ROS1MasterTakeoverModule,
    "ros1_tf_poison": ROS1TFPoisonModule,
    "robot_fingerprint": RobotFingerprintROS1Module,
    "ros1_topic_listen": ROS1TopicListenModule,
    "ros1_traffic_capture": ROS1TrafficCaptureModule,
    "ros1_bag_steal": ROS1BagStealModule,
    "ros1_credential_sniff": ROS1CredentialSniffModule,
    "ros1_xmlrpc_probe": ROS1XmlRpcProbeModule,
    "ros1_node_kill": ROS1NodeKillModule,
    "ros1_param_set": ROS1ParamSetModule,
    "ros1_replay_attack": ROS1ReplayAttackModule,
    "ros1_rosout_flood": ROS1RosoutFloodModule,
    "ros_clock_attack": RosClockAttackModule,
    "ros_nav_attack": RosNavAttackModule,
    "ros_log_exfil": RosLogExfilModule,
    "ros_config_audit": RosConfigAuditModule,
    "ros_camera_spoof": RosCameraSpoofModule,
    "ros_estop_inject": RosEstopInjectModule,
    "ros1_xml_ssrf": ROS1XmlSsrfModule,
    "passive_traffic_audit": PassiveTrafficAuditModule,
    "ros2_rosbridge_probe": ROS2RosbridgeProbeModule,
}

# Custom modules from modules/custom/, without modifying the core registry.
# A broken plugin or one whose MODULE_NAME collides with core is ignored with
# a log warning; it does not prevent the worker from starting.
MODULE_REGISTRY.update(
    load_custom_modules(Path(__file__).resolve().parent / "modules" / "custom", MODULE_REGISTRY)
)

_redis_client = redis_lib.from_url(REDIS_LOGS_URL)


@celery_app.task(name="tasks.ros1.subscribe_topic", bind=True)
def subscribe_topic(
    self: Task,
    subscription_id: str,
    topic: str,
    message_type: str,
    master_uri: str,
    duration_seconds: int,
    rate_hz: float,
    force_host_mapping=None,
) -> dict:
    from modules.ros1_topic_subscribe import run_topic_subscribe

    return run_topic_subscribe(
        subscription_id=subscription_id,
        topic=topic,
        message_type=message_type,
        master_uri=master_uri,
        duration_seconds=duration_seconds,
        rate_hz=rate_hz,
        force_host_mapping=force_host_mapping,
        redis_client=_redis_client,
    )


@celery_app.task(name="tasks.ros1.probe_service", bind=True)
def probe_service(self: Task, master_uri: str, service_name: str) -> dict:
    """Check whether a service exists without invoking it (lookupService)."""
    from modules.service_probe import probe_service as probe_service_impl

    return probe_service_impl(master_uri, service_name)


# This read-only task can be retried if its child process exits unexpectedly.
@celery_app.task(name="tasks.ros1.list_modules", acks_late=True, reject_on_worker_lost=True)
def list_modules() -> list[dict]:
    """Return the static manifest of all modules registered in this worker.

    Consumed by the backend to build the catalog and validate AuditCreate
    before dispatching to Celery (HTTP 422 if module_name or params are missing).
    """
    return [cls.manifest() for cls in MODULE_REGISTRY.values()]


@celery_app.task(name="tasks.ros1.run_module", bind=True)
def run_ros1_module(self: Task, module_name: str, params_dict: dict) -> dict:
    return run_registered_module(module_name, params_dict, MODULE_REGISTRY, _redis_client)


@celery_app.task(name="tasks.ros1.revert_module", bind=True)
def revert_ros1_module(self: Task, module_name: str, params_dict: dict, snapshot: dict) -> dict:
    """Undo the effect of an offensive module using its previous snapshot."""
    return revert_registered_module(module_name, params_dict, snapshot, MODULE_REGISTRY, _redis_client)


@celery_app.task(name="tasks.ros1.analyze_bag", bind=True)
def analyze_bag_ros1(self: Task, bag_job_id: str, path: str) -> dict:
    """Offline analysis of an uploaded ROS 1 .bag."""
    from modules.bag_ops import analyze
    return analyze(path)


@celery_app.task(name="tasks.ros1.playback_bag", bind=True)
def playback_bag_ros1(self: Task, bag_job_id: str, path: str, opts: dict) -> dict:
    """Replay a ROS 1 .bag on the network as a fake robot."""
    from modules.bag_ops import playback
    emitter = LogEmitter(_redis_client, bag_job_id)
    return playback(path, opts, emitter)
