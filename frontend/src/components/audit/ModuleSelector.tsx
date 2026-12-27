import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { PHYS_RISK_META, physRiskOf } from "../../data/physRisk";
import { useLanguage } from "../../i18n";
import { localizedModule } from "../../i18n/modules";

export interface ModuleMeta {
  name: string;
  label: string;
  ros: "1" | "2" | "any";
  /** `any` means cross ROS 1/2 by default. False marks a true host/network module. */
  requiresRos?: boolean;
  phase: "recon" | "exploit" | "post";
  risk: "critical" | "high" | "medium" | "low";
  description: string;
  needsTopic?: boolean;
  needsSpoof?: boolean;
  needsService?: boolean;
  needsNodeTarget?: boolean;   // target_node (obligatorio en ros2_param_set, opcional en ros1_node_kill)
  nodeTargetOptional?: boolean; // if true, the node is optional (ej. kill_all)
  needsParamSet?: boolean;     // param_name + param_value
  needsAttackMode?: boolean;   // attack_mode (freeze|accelerate|zero)
  needsTf?: boolean;           // tf_parent_frame/tf_child_frame + offset custom opcional
  needsInterface?: boolean;    // network interface for passive sniffers (default "any", all interfaces)
  needsSsrfUrl?: boolean;      // ssrf_target_url (ros1_xml_ssrf)
  needsCameraOptions?: boolean; // width/height/encoding + image_b64 (ros_camera_spoof)
  needsHostMapping?: boolean;  // force_host_mapping — override hostname→IP (ros1_recon)
  needsActionTarget?: boolean; // action_name is optional (ros2_action_hijack) — empty means all in the domain
  needsSuppressOption?: boolean; // suppress_legit_publisher — silence the real publisher before injection (only the malicious payload is visible)
}

export const MODULE_CATALOG: ModuleMeta[] = [
  // ── RECON ROS 2 ──────────────────────────────────────────────────────────
  {
    name: "ros2_discover",
    label: "Passive RTPS discovery",
    ros: "2", phase: "recon", risk: "medium",
    description: "Passively captures RTPS packets and detects ROS 2 nodes even when multicast is blocked by IGMP snooping. Infers ROS_DOMAIN_ID automatically.",
    needsInterface: true,
  },
  {
    name: "ros2_recon",
    label: "ROS graph discovery",
    ros: "2", phase: "recon", risk: "medium",
    description: "Lists nodes, topics, services and parameters in the ROS 2 domain using rclpy.",
  },
  {
    name: "ros2_param_dump",
    label: "Parameter dump",
    ros: "2", phase: "recon", risk: "high",
    description: "Reads parameters from every ROS 2 node and detects credentials, hard-coded IP addresses and private URLs.",
  },
  {
    name: "ros2_action_enum",
    label: "Action server enumeration",
    ros: "2", phase: "recon", risk: "high",
    description: "Lists active action servers and identifies navigation (Nav2), manipulation (MoveIt 2) and mission controllers.",
  },
  {
    name: "ros2_qos_probe",
    label: "QoS compatibility probe",
    ros: "2", phase: "recon", risk: "low",
    description: "Detects QoS incompatibilities between publishers and subscribers that can silently drop messages. Diagnostic only.",
  },
  {
    name: "ros2_secure_probe",
    label: "DDS security signals",
    ros: "2", phase: "recon", risk: "low",
    description: "Lists nodes and publishes to a test topic from the worker. It does not determine the remote target's configuration.",
  },
  {
    name: "ros2_sros2_bypass",
    label: "SROS2 bypass (on wire)",
    ros: "2", phase: "exploit", risk: "high",
    description: "Joins the domain without credentials and attempts to discover and receive traffic. Results describe the domain, not the selected IP; visible nodes may be on other hosts with the same ROS_DOMAIN_ID.",
  },
  {
    name: "ros2_dds_probe",
    label: "DDS vendor identification",
    ros: "2", phase: "recon", risk: "low",
    description: "Passively identifies DDS middleware (Fast DDS, Cyclone DDS, Connext, and others) from RTPS headers and builds a risk profile from known vendor CVEs.",
    needsInterface: true,
  },
  {
    name: "ros2_dds_sniffer",
    label: "Stealth RTPS sniffer with CDR decoder",
    ros: "2", phase: "recon", risk: "high",
    description: "Passively parses RTPS, decodes SEDP to map topics to types and decodes known payloads such as std_msgs/String and geometry_msgs/Twist without joining the DDS domain. Can bypass discovery allowlists.",
    needsInterface: true,
  },
  {
    name: "ros2_tf_tree",
    label: "TF tree map",
    ros: "2", phase: "recon", risk: "high",
    description: "Subscribes to /tf and /tf_static, reconstructs the frame tree, and identifies roots and depth. Recognizes common Nav2/SLAM frames (map, odom, base_link) without instrumenting the robot.",
  },
  {
    name: "ros2_dark_domain",
    label: "Hidden DDS domain enumeration",
    ros: "2", phase: "recon", risk: "high",
    description: "Probes all 233 valid DDS domain IDs (0–232) for nodes that publish outside the configured domain and avoid standard discovery. The operator's ros2 node/topic list sees only the active domain, so a node on another domain can remain invisible on the same LAN.",
  },
  // ── RECON ROS 1 ──────────────────────────────────────────────────────────
  {
    name: "ros1_recon",
    label: "ROS graph discovery",
    ros: "1", phase: "recon", risk: "medium",
    description: "Connects to the rosmaster over XML-RPC to map nodes, topics, services and parameters. Detects nodes with unreachable addresses.",
    needsHostMapping: true,
  },
  {
    name: "ros1_xmlrpc_probe",
    label: "Rosmaster XML-RPC probe",
    ros: "1", phase: "recon", risk: "high",
    description: "Fingerprints the rosmaster with getPid, getUri, getSystemState, getTopicTypes and lookupService for five services, then obtains direct TCPROS URIs that bypass the master. Detects misconfigured hostnames.",
  },
  {
    name: "ros1_param_dump",
    label: "Parameter dump",
    ros: "1", phase: "recon", risk: "high",
    description: "Reads all ROS 1 parameter server values and detects credentials, hard-coded IP addresses and sensitive paths.",
  },
  {
    name: "ros1_topic_listen",
    label: "Passive topic listener",
    ros: "1", phase: "recon", risk: "high",
    description: "Subscribes to any ROS 1 topic without authentication. Detects credentials, tokens and sensitive data sent in clear text.",
    needsTopic: true,
  },
  {
    name: "ros1_traffic_capture",
    label: "Direct TCPROS capture (without rostopic)",
    ros: "1", phase: "recon", risk: "high",
    description: "Implements TCPROS with standard Python sockets and captures messages from any publisher without installing ROS.",
    needsTopic: true,
  },
  {
    name: "ros1_credential_sniff",
    label: "Scapy TCPROS credential sniffer (no master contact)",
    ros: "1", phase: "recon", risk: "high",
    description: "Passively sniffs TCP for credentials, tokens, SSH keys and hashes. Detects TCPROS streams from ASCII markers and does not contact the rosmaster.",
    needsInterface: true,
  },
  // ── ROS 2 RECON (passive listening) ─────────────────────────────────────────
  {
    name: "ros2_topic_listen",
    label: "Passive topic listener",
    ros: "2", phase: "recon", risk: "high",
    description: "Subscribes to any ROS 2 topic without DDS authentication. Detects credentials, tokens and sensitive data.",
    needsTopic: true,
  },
  // ── UNIVERSAL RECON (red + fingerprint) ──────────────────────────────────
  {
    name: "robot_fingerprint",
    label: "Robot fingerprinting",
    ros: "any", phase: "recon", risk: "low",
    description: "Identifies robot makes and models (TurtleBot 3, UR5e, Spot, Husky and others) from topic and node patterns.",
  },
  {
    name: "ros2_rosbridge_probe",
    label: "rosbridge detection (WebSocket)",
    ros: "any", requiresRos: false, phase: "recon", risk: "high",
    description: "Performs a manual RFC 6455 WebSocket handshake on ports 9090/9091. If rosbridge responds, lists /rosapi/topics and /rosapi/services and checks for /rosauth. Supports ROS 1 and ROS 2.",
  },
  {
    name: "passive_traffic_audit",
    label: "Passive traffic audit",
    ros: "any", requiresRos: false, phase: "recon", risk: "medium",
    description: "Uses Scapy to observe target TCP/UDP traffic during a time window and map non-ROS services (MQTT, gRPC, HTTP, Modbus, mDNS, and others). Reveals connected services beyond ROS, such as cloud backends, IoT brokers and remote management.",
    needsInterface: true,
  },
  {
    name: "ros_config_audit",
    label: "Configuration audit",
    ros: "any", phase: "recon", risk: "high",
    description: "Checks the ROS environment for insecure settings without running attacks: unauthenticated rosmaster/domain access, inactive SROS2, default ROS_DOMAIN_ID, use_sim_time in production and secrets in parameters.",
  },
  // ── EXPLOIT ROS 2 ─────────────────────────────────────────────────────────
  {
    name: "ros2_inject",
    label: "Message injection",
    ros: "2", phase: "exploit", risk: "critical",
    description: "Publishes message types available in the ROS 2 worker and detects connected subscribers. It does not confirm delivery or robot movement. Use particular care with /cmd_vel and navigation topics.",
    needsTopic: true,
    needsSuppressOption: true,
  },
  {
    name: "ros2_param_set",
    label: "Parameter write",
    ros: "2", phase: "exploit", risk: "high",
    description: "Writes a parameter to a ROS 2 node through set_parameters without authentication when SROS2 is absent. The change persists and can affect nodes that read the parameter again (for example, max_vel or safety_distance).",
    needsNodeTarget: true,
    needsParamSet: true,
  },
  {
    name: "ros2_service_call",
    label: "Service call",
    ros: "2", phase: "exploit", risk: "critical",
    description: "Calls robot services that can change operational state, such as emergency stop or costmap clearing.",
    needsService: true,
  },
  {
    name: "ros2_tf_poison",
    label: "TF poisoning",
    ros: "2", phase: "exploit", risk: "critical",
    description: "Publishes false TF transforms (map→odom with a configurable offset) and detects connected readers. It does not verify effects on SLAM or navigation. Offsets can also be edited in the 3D Inspect view.",
    needsTf: true,
    needsSuppressOption: true,
  },
  {
    name: "ros2_action_hijack",
    label: "Action server interruption",
    ros: "2", phase: "exploit", risk: "critical",
    description: "Sends an action goal and cancels it while active. Can affect Nav2 navigation and MoveIt 2 manipulation.",
    needsActionTarget: true,
  },
  {
    name: "ros2_lifecycle_kill",
    label: "Lifecycle node shutdown",
    ros: "2", phase: "exploit", risk: "critical",
    description: "Sends deactivate or shutdown transitions to managed ROS 2 nodes such as map_server, amcl and bt_navigator.",
  },
  {
    name: "ros_replay_attack",
    label: "Message replay",
    ros: "2", phase: "exploit", risk: "critical",
    description: "Records a topic and replays its messages at an accelerated rate. Reports visible subscribers but does not confirm delivery or effect on the robot.",
    needsTopic: true,
  },
  {
    name: "ros2_qos_attack",
    label: "QoS incompatibility test",
    ros: "2", phase: "exploit", risk: "medium",
    description: "Publishes with QoS Reliability=BEST_EFFORT to trigger silent message drops for RELIABLE subscribers. Selective denial of service may not produce visible errors in the affected node's logs.",
    needsTopic: true,
  },
  // ── EXPLOIT UNIVERSAL ─────────────────────────────────────────────────────
  {
    name: "ros_clock_attack",
    label: "Clock manipulation (/clock)",
    ros: "any", phase: "exploit", risk: "high",
    description: "Publishes manipulated time on /clock (freeze, accelerate or zero). Only nodes with use_sim_time=true depend on that clock; the module does not verify the effect on each node. Supports ROS 1 and ROS 2.",
    needsAttackMode: true,
  },
  {
    name: "ros_nav_attack",
    label: "Navigation disruption (Nav2/move_base)",
    ros: "any", phase: "exploit", risk: "critical",
    description: "Sends navigation goals (goal_flood, unsafe_goal or cancel_goal) to Nav2 or move_base. Reports acceptance or cancellation but does not verify movement or mission completion.",
    needsTopic: true,
    needsAttackMode: true,
  },
  {
    name: "ros_camera_spoof",
    label: "Camera frame injection",
    ros: "any", phase: "exploit", risk: "critical",
    description: "Publishes frames to a camera topic and detects connected subscribers. It does not confirm that the robot processes them. Supports ROS 1 and ROS 2.",
    needsTopic: true,
    needsAttackMode: true,
    needsCameraOptions: true,
    needsSuppressOption: true,
  },
  {
    name: "ros_estop_inject",
    label: "Emergency stop message injection",
    ros: "any", phase: "exploit", risk: "critical",
    description: "Discovers e-stop, halt or safety interfaces and attempts to send a message. Reports subscribers or responses but does not verify that the robot stops.",
  },
  // ── EXPLOIT ROS 1 ─────────────────────────────────────────────────────────
  {
    name: "ros1_inject",
    label: "Message injection",
    ros: "1", phase: "exploit", risk: "critical",
    description: "Publishes message types available in the ROS 1 worker and detects connected subscribers. It does not confirm delivery or robot movement.",
    needsTopic: true,
    needsSuppressOption: true,
  },
  {
    name: "ros1_service_call",
    label: "Service call",
    ros: "1", phase: "exploit", risk: "critical",
    description: "Calls robot services through rospy to change operational state.",
    needsService: true,
  },
  {
    name: "ros1_param_set",
    label: "Parameter write",
    ros: "1", phase: "exploit", risk: "high",
    description: "Writes a value to the unauthenticated ROS 1 parameter server (rosmaster). The change persists and affects nodes that read the parameter again.",
    needsParamSet: true,
  },
  {
    name: "ros1_node_kill",
    label: "Node shutdown (XML-RPC)",
    ros: "1", phase: "exploit", risk: "critical",
    description: "Remotely shuts down ROS 1 nodes through the unauthenticated XML-RPC node API. Without a target node, kill_all mode stops every non-core node.",
    needsNodeTarget: true,
    nodeTargetOptional: true,
  },
  {
    name: "ros1_master_takeover",
    label: "Rosmaster takeover",
    ros: "1", phase: "exploit", risk: "critical",
    description: "Registers a malicious slave API with the rosmaster and receives publisher/subscriber callbacks, demonstrating possible TCPROS redirection.",
  },
  {
    name: "ros1_xml_ssrf",
    label: "SSRF through rosmaster",
    ros: "1", phase: "exploit", risk: "high",
    description: "Coerces the rosmaster into sending outbound XML-RPC requests to an arbitrary URI by registering a fake slave API. Can reach internal services such as cloud metadata, databases and management panels.",
    needsSsrfUrl: true,
  },
  {
    name: "ros1_tf_poison",
    label: "TF poisoning",
    ros: "1", phase: "exploit", risk: "critical",
    description: "Publishes false ROS 1 transforms on /tf with a configurable offset, which can corrupt SLAM and navigation. Offsets can also be edited in the 3D Inspect view.",
    needsTf: true,
    needsSuppressOption: true,
  },
  {
    name: "ros1_replay_attack",
    label: "Message replay",
    ros: "1", phase: "exploit", risk: "critical",
    description: "Records a ROS 1 topic and replays it at an accelerated rate. ROS 1 counterpart to ros_replay_attack; high risk on /cmd_vel or mission topics.",
    needsTopic: true,
  },
  // ── POST-EXPLOITATION ─────────────────────────────────────────────────────
  {
    name: "ros2_node_spoof",
    label: "Listen from a new ROS 2 node",
    ros: "2", phase: "post", risk: "critical",
    description: "Creates a node with a chosen name and listens to a topic when its message type is known. It does not replace another node or publish commands.",
    needsTopic: true,
    needsSpoof: true,
  },
  {
    name: "ros2_dos",
    label: "Structured DDS denial of service",
    ros: "2", phase: "post", risk: "critical",
    description: "Overloads DDS discovery by creating and destroying participants at high volume.",
  },
  {
    name: "ros2_discovery_storm",
    label: "DDS discovery storm",
    ros: "2", phase: "post", risk: "high",
    description: "Keeps up to 50 DDS participants alive during the run, expanding the discovery graph each legitimate node must maintain and match. This differs from ros2_dos participant churn.",
  },
  {
    name: "ros2_rtps_fuzz",
    label: "Malformed RTPS fuzzing (N3, lab only)",
    ros: "2", phase: "exploit", risk: "critical",
    description: "N3: sends deliberately malformed RTPS submessages (overflowing lengths, PID or CDR data, including CVE-2021-3844x and rmw_fastrtps #828 classes) to domain discovery. A vulnerable DDS parser could crash or execute code. The module confirms only transmission, not a crash. Authorized lab environments only.",
  },
  {
    name: "ros2_bag_steal",
    label: "ROS 2 topic rosbag collection",
    ros: "2", phase: "post", risk: "critical",
    description: "Records a ROS 2 topic to rosbag2 (.db3 plus metadata) for duration_seconds and packages it as a downloadable .bag.tar.gz. Collects telemetry without changing robot state.",
    needsTopic: true,
  },
  {
    name: "ros1_node_spoof",
    label: "Register a ROS 1 node name",
    ros: "1", phase: "post", risk: "critical",
    description: "Registers a chosen name with the master and listens to a topic. It does not verify whether an existing node was displaced.",
    needsTopic: true,
    needsSpoof: true,
  },
  {
    name: "ros1_dos",
    label: "Structured ROS 1 denial of service",
    ros: "1", phase: "post", risk: "critical",
    description: "Overloads the rosmaster with XML-RPC requests or floods a topic with large messages.",
    needsTopic: true,
  },
  {
    name: "ros1_rosout_flood",
    label: "Flood /rosout",
    ros: "1", phase: "post", risk: "high",
    description: "Floods /rosout with false FATAL messages at high frequency (~1000 Hz), hiding the robot's real log messages. This disrupts observability: the robot keeps operating, but the operator may miss real errors.",
  },
  {
    name: "ros1_bag_steal",
    label: "ROS 1 topic rosbag collection",
    ros: "1", phase: "post", risk: "critical",
    description: "Records a ROS 1 topic to a downloadable .bag for duration_seconds. Collects telemetry over unauthenticated TCPROS.",
    needsTopic: true,
  },
  {
    name: "ros_log_exfil",
    label: "ROS log collection (/rosout)",
    ros: "any", phase: "post", risk: "medium",
    description: "Passively subscribes to unauthenticated /rosout, organizes logs by node and level, and detects credentials, tokens and sensitive paths in log text. Supports ROS 1 and ROS 2.",
  },
];

const PHASES = ["recon", "exploit", "post"] as const;
type Phase = (typeof PHASES)[number];

const phaseAccent: Record<Phase, string> = {
  recon: "text-blue-400 border-blue-900/60",
  exploit: "text-yellow-400 border-yellow-900/60",
  post: "text-red-400 border-red-900/60",
};

const SEVERITY_ORDER = ["critical", "high", "medium", "low"] as const;
type Risk = (typeof SEVERITY_ORDER)[number];

const riskBadge: Record<Risk, string> = {
  critical: "bg-red-900 text-red-300",
  high: "bg-orange-900 text-orange-300",
  medium: "bg-yellow-900 text-yellow-200",
  low: "bg-surface-600 text-gray-400",
};

const riskHeader: Record<Risk, string> = {
  critical: "text-red-400",
  high: "text-orange-400",
  medium: "text-yellow-400",
  low: "text-gray-500",
};

const rosTag: Record<string, string> = {
  "1": "bg-purple-900 text-purple-300",
  "2": "bg-cyan-900 text-cyan-300",
  any: "bg-surface-600 text-gray-400",
};

interface Props {
  rosVersion: string | null;
  modules?: ModuleMeta[];
  selected: string;
  onSelect: (name: string) => void;
  /** Module names to highlight (selected robot profile). Styling only. */
  highlightModules?: string[];
}

const STORAGE_KEY = "rosario:audit-launcher:open-phases";
const DEFAULT_OPEN: Record<Phase, boolean> = { recon: true, exploit: false, post: false };

function loadOpen(): Record<Phase, boolean> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_OPEN;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_OPEN, ...parsed };
  } catch {
    return DEFAULT_OPEN;
  }
}

export default function ModuleSelector({ rosVersion, modules = MODULE_CATALOG, selected, onSelect, highlightModules }: Props) {
  const { language, text } = useLanguage();
  const phaseLabel: Record<Phase, string> = {
    recon: text.phaseRecon,
    exploit: text.phaseExploit,
    post: text.phasePost,
  };
  const severityLabel: Record<Risk, string> = {
    critical: text.critical,
    high: text.high,
    medium: text.medium,
    low: text.low,
  };
  const highlighted = new Set(highlightModules ?? []);
  // `any` is compatible with ROS 1 and 2; only modules declared as host
  // (`requiresRos: false`) appear if ROS has not yet been detected on the target.
  const effectiveRos = rosVersion === "unknown" ? null : rosVersion;
  const filtered = useMemo(
    () => modules.filter((m) => {
      if (!effectiveRos) return m.requiresRos === false;
      return m.ros === "any" || effectiveRos === m.ros ||
        (effectiveRos === "1+2" && (m.ros === "1" || m.ros === "2"));
    }),
    [effectiveRos, modules]
  );

  const [open, setOpen] = useState<Record<Phase, boolean>>(loadOpen);
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(open)); } catch { /* QuotaExceeded etc. */ }
  }, [open]);

  // If the current selection belongs to a collapsed phase, expand that phase.
  useEffect(() => {
    if (!selected) return;
    const m = modules.find((x) => x.name === selected);
    if (m && !open[m.phase]) setOpen((s) => ({ ...s, [m.phase]: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  // When a robot profile is selected, also expand the phases containing its
  // suggested phases that were collapsed — otherwise, half the profile stays
  // modules hidden under a collapsed accordion.
  useEffect(() => {
    if (!highlightModules || highlightModules.length === 0) return;
    const phases = new Set(
      highlightModules
        .map((name) => modules.find((x) => x.name === name)?.phase)
        .filter((p): p is Phase => !!p)
    );
    setOpen((s) => {
      const next = { ...s };
      let changed = false;
      for (const p of phases) if (!next[p]) { next[p] = true; changed = true; }
      return changed ? next : s;
    });
  }, [highlightModules, modules]);

  return (
    <div className="space-y-2">
      <label className="text-xs text-gray-400 block">{text.attackModule}</label>
      {PHASES.map((phase) => {
        const modulesInPhase = filtered.filter((m) => m.phase === phase);
        if (modulesInPhase.length === 0) return null;

        // Severity counts for the header (collapsed summary).
        const counts: Record<Risk, number> = { critical: 0, high: 0, medium: 0, low: 0 };
        for (const m of modulesInPhase) counts[m.risk]++;

        const isOpen = open[phase];

        return (
          <div key={phase} className={`border rounded ${phaseAccent[phase]} bg-surface-800/40`}>
            <button
              type="button"
              onClick={() => setOpen((s) => ({ ...s, [phase]: !s[phase] }))}
              className="w-full flex items-center justify-between px-2.5 py-1.5 text-left hover:bg-surface-700/40 rounded-t"
              aria-expanded={isOpen}
            >
              <span className={`text-[10px] font-bold uppercase tracking-widest ${phaseAccent[phase]}`}>
                {phaseLabel[phase]}
                <span className="text-gray-500 ml-2 font-normal normal-case tracking-normal">
                  ({modulesInPhase.length})
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                {SEVERITY_ORDER.map((s) =>
                  counts[s] > 0 ? (
                    <span
                      key={s}
                      className={`text-[9px] px-1 py-0.5 rounded font-bold ${riskBadge[s]}`}
                      title={`${counts[s]} ${severityLabel[s]}`}
                    >
                      {counts[s]}
                    </span>
                  ) : null
                )}
                <ChevronDown
                  size={14}
                  className={`text-gray-500 transition-transform ${isOpen ? "rotate-180" : ""}`}
                />
              </span>
            </button>

            {isOpen && (
              <div className="px-2 pb-2 space-y-2">
                {SEVERITY_ORDER.map((sev) => {
                  const group = modulesInPhase.filter((m) => m.risk === sev);
                  if (group.length === 0) return null;
                  return (
                    <div key={sev} className="space-y-1">
                      <p className={`text-[9px] font-bold uppercase tracking-widest mt-1 ${riskHeader[sev]}`}>
                        {sev}
                        <span className="text-gray-600 ml-1 font-normal">({group.length})</span>
                      </p>
                      {group.map((m) => {
                        const copy = localizedModule(m, language);
                        const risk = physRiskOf(m.name);
                        const riskShortKey = `riskShortN${risk}` as "riskShortN0" | "riskShortN1" | "riskShortN2" | "riskShortN3";
                        return <button
                          key={m.name}
                          type="button"
                          onClick={() => onSelect(m.name)}
                          title={copy.description}
                          className={`w-full text-left px-2.5 py-1.5 rounded text-xs border transition-colors ${
                            selected === m.name
                              ? "border-brand-500 bg-surface-700 text-white"
                              : highlighted.has(m.name)
                              ? "border-cyan-700 bg-cyan-950/20 hover:border-cyan-500 text-gray-300"
                              : "border-surface-600 bg-surface-700/60 hover:border-gray-500 text-gray-300"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${PHYS_RISK_META[risk].dot}`}
                              title={`${text[riskShortKey]} — ${text[`riskLevelN${risk}` as "riskLevelN0" | "riskLevelN1" | "riskLevelN2" | "riskLevelN3"]}`}
                            />
                            <span className="flex-1 font-medium">{copy.label}</span>
                            {highlighted.has(m.name) && selected !== m.name && (
                              <span
                                className="text-[9px] px-1 py-0.5 rounded font-bold bg-cyan-900/60 text-cyan-300"
                                title={text.profileSuggested}
                              >
                                {text.profile.toUpperCase()}
                              </span>
                            )}
                            <span className={`text-[9px] px-1 py-0.5 rounded font-bold ${rosTag[m.ros]}`}>
                              ROS{m.ros === "any" ? "1+2" : m.ros}
                            </span>
                            <span className={`text-[9px] px-1 py-0.5 rounded font-bold ${riskBadge[m.risk]}`}>
                              {m.risk.toUpperCase()}
                            </span>
                          </div>
                        </button>;
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
