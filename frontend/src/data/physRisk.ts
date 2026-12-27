/**
 * Physical risk level for each module when assessing a real robot:
 *
 *   0 — Fully passive: no traffic is sent (sniffing only). Safe for production.
 *   1 — Active without changing target state; may send test traffic.
 *   2 — Sensitive interaction with potential to interfere.
 *   3 — May move or damage the robot, or disrupt its service (injection, shutdown, DoS, navigation, clock…).
 *
 * Used for UI badges and to require confirmation (level ≥ 2).
 */
export type PhysRisk = 0 | 1 | 2 | 3;

export const PHYS_RISK: Record<string, PhysRisk> = {
  // 0 — Fully passive
  ros2_discover: 0, ros2_dds_sniffer: 0, ros2_dds_probe: 0,
  passive_traffic_audit: 0, ros1_credential_sniff: 0,
  // 1 — Active without changing target state
  ros1_recon: 1, ros1_xmlrpc_probe: 1, ros1_param_dump: 1,
  ros2_recon: 1, ros2_param_dump: 1, ros2_action_enum: 1, ros2_qos_probe: 1,
  ros2_secure_probe: 1, ros2_tf_tree: 1,
  ros1_topic_listen: 1, ros2_topic_listen: 1, ros_log_exfil: 1,
  ros1_bag_steal: 1, ros2_bag_steal: 1, ros1_traffic_capture: 1,
  ros2_rosbridge_probe: 1, ros2_sros2_bypass: 1, robot_fingerprint: 1, ros_config_audit: 1,
  custom_example_recon: 1,
  ros2_dark_domain: 1,
  // 2 — Sensitive interaction
  ros1_node_spoof: 2, ros2_node_spoof: 2, ros1_xml_ssrf: 2,
  ros1_rosout_flood: 2,
  // 3 — May damage the robot
  ros1_inject: 3, ros2_inject: 3, ros_replay_attack: 3, ros_nav_attack: 3,
  ros1_tf_poison: 3, ros2_tf_poison: 3, ros1_service_call: 3, ros2_service_call: 3,
  ros1_param_set: 3, ros2_param_set: 3, ros1_node_kill: 3, ros2_lifecycle_kill: 3,
  ros1_master_takeover: 3, ros_clock_attack: 3, ros1_dos: 3, ros2_dos: 3,
  ros2_action_hijack: 3, ros_camera_spoof: 3, ros_estop_inject: 3,
  ros2_rtps_fuzz: 3, ros1_replay_attack: 3, ros2_qos_attack: 3, ros2_discovery_storm: 3,
};

export const PHYS_RISK_META: Record<PhysRisk, { label: string; short: string; badge: string; dot: string }> = {
  0: { label: "Passive — no traffic sent",        short: "N0 Passive",     badge: "bg-green-900/50 text-green-300 border-green-800",   dot: "bg-green-500" },
  1: { label: "Active — target state unchanged", short: "N1 Active",     badge: "bg-blue-900/40 text-blue-300 border-blue-800",      dot: "bg-blue-500" },
  2: { label: "Sensitive node or traffic interaction", short: "N2 Sensitive", badge: "bg-orange-900/40 text-orange-300 border-orange-800", dot: "bg-orange-500" },
  3: { label: "May move or damage the robot",   short: "N3 Damage",       badge: "bg-red-900/50 text-red-300 border-red-800",        dot: "bg-red-500" },
};

export function physRiskOf(moduleName: string): PhysRisk {
  return PHYS_RISK[moduleName] ?? 3; // unknown → use the highest risk level
}

/**
 * Module-specific explanation of the risk (beyond the general level):
 * a one-sentence summary of the specific action affecting the robot.
 */
export const PHYS_RISK_REASON: Record<string, string> = {
  // N0 — fully passive
  ros2_discover: "Passively sniffs RTPS; sends no traffic to the robot.",
  ros2_dds_sniffer: "Passively sniffs RTPS without creating a participant or sending traffic.",
  ros2_dds_probe: "Passively reads RTPS headers; sends no traffic.",
  passive_traffic_audit: "Only listens to TCP/UDP traffic; sends no traffic.",
  ros1_credential_sniff: "Passively sniffs TCPROS without querying the master.",
  // N1 — active without changing target state
  ros1_recon: "Read-only XML-RPC query to the rosmaster (getSystemState).",
  ros1_xmlrpc_probe: "Read-only XML-RPC queries to the master (getPid/getUri…).",
  ros1_param_dump: "Reads the parameter server (getParam); does not write.",
  ros2_recon: "Creates an rclpy participant and reads the graph; joins the DDS domain.",
  ros2_param_dump: "Reads node parameters; does not write.",
  ros2_action_enum: "Enumerates action servers for discovery only.",
  ros2_qos_probe: "Compares observed QoS profiles for diagnostics; does not write.",
  ros2_secure_probe: "Lists nodes and publishes to its own test topic; does not verify the remote target.",
  ros2_tf_tree: "Subscribes to /tf for read-only access.",
  ros1_topic_listen: "Subscribes to a topic over TCPROS for read-only access.",
  ros2_topic_listen: "Subscribes to a topic for read-only access.",
  ros_log_exfil: "Subscribes to /rosout for read-only access.",
  ros1_bag_steal: "Records a topic through a read-only subscription.",
  ros2_bag_steal: "Records a topic through a read-only subscription.",
  ros1_traffic_capture: "Opens a TCPROS connection to the node and reads; does not write.",
  ros2_rosbridge_probe: "Calls introspection services (/rosapi) in read-only mode.",
  ros2_sros2_bypass: "Attempts to join without credentials; non-destructive, though it may generate logs.",
  robot_fingerprint: "Uses the reconnaissance graph for read-only fingerprinting.",
  ros_config_audit: "Reads configuration (parameters/domain/security); read-only and sends no attack traffic.",
  ros2_dark_domain: "Briefly joins each probed domain_id (rclpy.init) to read discovery; does not write or publish to topics.",
  // N2 — sensitive interaction
  ros1_node_spoof: "Registers the selected name with the master; if it matches another node, it may replace that registration.",
  ros2_node_spoof: "Creates a node with the selected name and listens to a topic; rated N2 conservatively because it may cause identity confusion.",
  ros1_xml_ssrf: "Registers temporary nodes with the master to trigger callbacks (SSRF); does not move the robot.",
  ros1_rosout_flood: "Floods /rosout with false FATAL messages, hiding real errors from the operator; does not move the robot.",
  // N3 — may move or damage the robot
  ros1_inject: "Publishes to the topic (e.g. /cmd_vel), which can move the robot.",
  ros2_inject: "Publishes to the topic (e.g. /cmd_vel), which can move the robot.",
  ros_replay_attack: "Replays captured messages, causing the robot to repeat actions.",
  ros_nav_attack: "Sends navigation goals that can direct the robot to another destination.",
  ros1_tf_poison: "Publishes false TF data, corrupting localization and risking a collision.",
  ros2_tf_poison: "Publishes false TF data, corrupting localization and risking a collision.",
  ros1_service_call: "Calls robot services (e-stop, mode changes, costmaps).",
  ros2_service_call: "Calls robot services (e-stop, mode changes, costmaps).",
  ros1_param_set: "Writes a persistent parameter (max_vel, safety_distance).",
  ros2_param_set: "Writes a persistent parameter on a running node.",
  ros1_node_kill: "Shuts nodes down through shutdown(), which can cause the robot to lose control.",
  ros2_lifecycle_kill: "Deactivates lifecycle nodes, disrupting navigation.",
  ros1_master_takeover: "Registers a malicious slave with the master to redirect TCPROS.",
  ros_clock_attack: "Manipulates /clock, affecting system-wide watchdogs and timeouts.",
  ros1_dos: "Overloads the rosmaster or topic, potentially making the robot unresponsive.",
  ros2_dos: "Overloads DDS discovery, potentially making the robot unresponsive.",
  ros2_action_hijack: "Sends or cancels goals to hijack or abort a mission.",
  ros_camera_spoof: "Publishes false camera frames, corrupting the robot’s visual perception.",
  ros_estop_inject: "Attempts to trigger an e-stop interface; the physical outcome is not verified.",
  ros2_rtps_fuzz: "Sends malformed RTPS to DDS; a vulnerable parser may crash or execute code, taking nodes down.",
  ros1_replay_attack: "Replays captured messages, causing the robot to repeat actions.",
  ros2_qos_attack: "Publishes with incompatible QoS to the target topic, potentially dropping control messages silently (e.g. /cmd_vel).",
  ros2_discovery_storm: "Inflates the DDS discovery graph with up to 50 simultaneous participants, potentially disrupting normal robot operation.",
};

/** Module-specific risk explanation (falls back to the level label). */
export function physRiskReason(moduleName: string): string {
  return PHYS_RISK_REASON[moduleName] ?? PHYS_RISK_META[physRiskOf(moduleName)].label;
}
