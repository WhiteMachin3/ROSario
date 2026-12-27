"""Server-side physical risk ratings.

The API requires explicit confirmation for levels N2 and N3, including
requests made without the web interface. Keep the client and server maps
aligned.
"""
from __future__ import annotations

PHYS_RISK: dict[str, int] = {
    # 0 — Passive observation
    "ros2_discover": 0, "ros2_dds_sniffer": 0, "ros2_dds_probe": 0,
    "passive_traffic_audit": 0, "ros1_credential_sniff": 0,
    # 1 — Active observation without intended state changes
    "ros1_recon": 1, "ros1_xmlrpc_probe": 1, "ros1_param_dump": 1,
    "ros2_recon": 1, "ros2_param_dump": 1, "ros2_action_enum": 1, "ros2_qos_probe": 1,
    "ros2_secure_probe": 1, "ros2_tf_tree": 1,
    "ros1_topic_listen": 1, "ros2_topic_listen": 1, "ros_log_exfil": 1,
    "ros1_bag_steal": 1, "ros2_bag_steal": 1, "ros1_traffic_capture": 1,
    "ros2_rosbridge_probe": 1, "ros2_sros2_bypass": 1, "robot_fingerprint": 1, "ros_config_audit": 1,
    "custom_example_recon": 1,
    "ros2_dark_domain": 1,
    # 2 — Sensitive interaction that may cause interference
    "ros1_node_spoof": 2, "ros2_node_spoof": 2, "ros1_xml_ssrf": 2,
    "ros1_rosout_flood": 2,
    # 3 — Possible movement, damage or loss of service
    "ros1_inject": 3, "ros2_inject": 3, "ros_replay_attack": 3, "ros_nav_attack": 3,
    "ros1_tf_poison": 3, "ros2_tf_poison": 3, "ros1_service_call": 3, "ros2_service_call": 3,
    "ros1_param_set": 3, "ros2_param_set": 3, "ros1_node_kill": 3, "ros2_lifecycle_kill": 3,
    "ros1_master_takeover": 3, "ros_clock_attack": 3, "ros1_dos": 3, "ros2_dos": 3,
    "ros2_action_hijack": 3, "ros_camera_spoof": 3, "ros_estop_inject": 3,
    "ros2_rtps_fuzz": 3, "ros1_replay_attack": 3, "ros2_qos_attack": 3, "ros2_discovery_storm": 3,
}


def phys_risk_of(module_name: str) -> int:
    """Treat unknown modules as the highest physical risk."""
    return PHYS_RISK.get(module_name, 3)


def requires_risk_confirmation(module_name: str) -> bool:
    return phys_risk_of(module_name) >= 2
