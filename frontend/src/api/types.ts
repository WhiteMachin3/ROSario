export interface Scan {
  id: string;
  cidr: string;
  interface: string;
  status: "pending" | "running" | "done" | "failed";
  celery_task_id: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface ScanWithTargets extends Scan {
  targets: Target[];
}

export interface ServiceInfo {
  service: string;
  product: string;
  version: string;
  extrainfo: string;
  cpe: string;
}

export interface OsInfo {
  name: string;
  accuracy: number;
  family: string;
  generation: string;
  type: string;
  cpe: string;
}

export interface WebEndpoint {
  port: number;
  url: string;
  status: number;
  server: string;
  auth: boolean;
  title: string;
}

export interface Target {
  id: string;
  scan_id: string;
  ip: string;
  hostname: string | null;
  ros_version: "1" | "2" | "1+2" | "unknown" | null;
  open_ports: number[];
  ros_domain_id: number | null;
  master_uri: string | null;
  graph_json: ComputationGraph | null;
  os_info: OsInfo | null;
  services_json: Record<string, ServiceInfo> | null;
  web_info: WebEndpoint[] | null;
  extra_info: ExtraInfo | null;
  created_at: string;
  last_seen_at: string | null;
  last_reachable: boolean | null;
  watch_enabled: boolean;
}

export interface TlsCert {
  port: number;
  subject_cn: string | null;
  issuer_cn: string | null;
  san: string[];
  not_before: string | null;
  not_after: string | null;
  expired: boolean;
  self_signed: boolean;
}

export interface ExtraInfo {
  mac?: string;
  mac_vendor?: string;
  rdns?: string;
  rtt_ms?: number;
  ttl?: number;
  ttl_family?: string;
  tls?: TlsCert[];
}

export interface ComputationGraph {
  nodes: ROSNode[];
  topics: ROSTopic[];
  services: ROSService[];
  /** ROS 2 actions (listed with `ros2 action list -t`). Not present in ROS 1. */
  actions?: ROSAction[];
  parameters: Record<string, unknown>;
}

export interface ROSAction {
  name: string;
  type: string;
  servers: string[];
  clients: string[];
}

export interface ROSNode {
  name: string;
  publishes: string[];
  subscribes: string[];
}

export interface ROSTopic {
  name: string;
  type: string;
  publishers: string[];
  subscribers: string[];
}

export interface ROSService {
  name: string;
  type: string;
  providers: string[];
  last_seen_at?: string | null;
}

export interface AuditSession {
  id: string;
  target_id: string;
  module_name: string;
  status: "pending" | "running" | "done" | "failed";
  celery_task_id: string | null;
  created_at: string;
  completed_at: string | null;
  report: AuditReport | null;
}

export interface AuditReport {
  id: string;
  session_id: string;
  module_name: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  summary: string;
  findings: Finding[];
  raw_output: string | null;
  success: boolean;
  error_message: string | null;
  created_at: string;
  target_id: string;
  target_ip: string;
  pcap_available: boolean;
  bag_available: boolean;
  has_graph_diff?: boolean;
  revertable?: boolean;
  reverted?: boolean;
  suggested_attacks?: SuggestedAttack[];
}

/** Playbook: sequence of modules with conditions. */
export interface Playbook {
  id: string;
  name: string;
  ros_version: "1" | "2" | "any";
  description: string;
  steps: string[];
  is_builtin: boolean;
}

/** Step definition for creating or editing a custom playbook. */
export interface PlaybookStepDef {
  module: string;
  params: Record<string, unknown>;
  condition?: string | null;
}

export interface PlaybookWrite {
  name: string;
  ros_version: "1" | "2" | "any";
  description: string;
  steps: PlaybookStepDef[];
}

/** Full playbook definition (including params/condition for each step). */
export interface PlaybookDef {
  id: string;
  name: string;
  ros_version: "1" | "2" | "any";
  description: string;
  steps: PlaybookStepDef[];
}

export interface PlaybookRunStep {
  module: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  session_id: string | null;
  report_id: string | null;
  severity: "info" | "low" | "medium" | "high" | "critical" | null;
  summary: string | null;
}

export interface PlaybookRun {
  id: string;
  playbook_id: string;
  name: string;
  target_id: string;
  status: "running" | "done" | "failed";
  steps: PlaybookRunStep[];
  created_at: string;
  completed_at: string | null;
}

/** Next attack proposal derived from reconnaissance (kill chain). */
export interface SuggestedAttack {
  module_name: string;
  params: Record<string, unknown>;
  reason: string;
  reason_key?: string;
  reason_entity?: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
}

export interface GraphDiff {
  before: { nodes: string[]; topics: { name: string; type: string }[]; services: string[] };
  after: { nodes: string[]; topics: { name: string; type: string }[]; services: string[] };
  diff: {
    nodes_added: string[]; nodes_removed: string[];
    topics_added: string[]; topics_removed: string[]; topics_modified: string[];
    services_added: string[]; services_removed: string[];
    counts: Record<string, { before: number; after: number }>;
  };
}

export interface Finding {
  title: string;
  description: string;
  evidence: string | null;
  severity: "info" | "low" | "medium" | "high" | "critical";
  confidence?: "confirmed" | "likely" | "potential";
  mitre_techniques?: string[];
  cvss_vector?: string | null;
  cvss_score?: number | null;
  remediation?: Remediation | null;
  finding_hash?: string;
  annotation?: { status: string; note: string };
}

export interface Remediation {
  title: string;
  steps: string[];
  references: string[];
}

export interface LogEntry {
  session_id: string;
  timestamp: string;
  level: "info" | "warning" | "error" | "success";
  message: string;
}

export interface PayloadEntry {
  id: string;
  message_type: string;
  name: string;
  description: string;
  payload: Record<string, unknown>;
  is_builtin: boolean;
  created_at: string;
}

/** Progress event emitted by LogEmitter.progress(). Shares the logs WebSocket
 *  but the frontend distinguishes it by `_kind === "progress"` and does not add it to the
 *  log panel — it is used to update the session progress bar. */
export interface ProgressEvent {
  _kind: "progress";
  session_id: string;
  fraction: number;   // 0..1
  stage: string;
}

export interface ActivityEntry {
  timestamp: string;
  level: "info" | "warning" | "error" | "success";
  source: "scan" | "audit" | "worker" | "system";
  source_id: string;
  message: string;
  /** Finding severity (only for completed audit events) — purely
   *  informational for coloring; it never indicates that the tool failed. */
  severity?: "info" | "low" | "medium" | "high" | "critical" | null;
}

export interface Campaign {
  id: string;
  name: string;
  description: string | null;
  scope_cidr: string | null;
  status: "active" | "closed" | "archived";
  is_active: boolean;
  notes: string | null;
  created_at: string;
  closed_at: string | null;
  webhook_url: string | null;
  webhook_format: "slack" | "discord" | "generic" | null;
  scan_count: number;
  audit_count: number;
  max_severity: "info" | "low" | "medium" | "high" | "critical" | null;
}

export interface CampaignCreate {
  name: string;
  description?: string;
  scope_cidr?: string;
  notes?: string;
  webhook_url?: string;
  webhook_format?: "slack" | "discord" | "generic";
}

export interface CampaignPatch {
  name?: string;
  description?: string | null;
  scope_cidr?: string | null;
  notes?: string;
  status?: "active" | "closed" | "archived";
  webhook_url?: string;
  webhook_format?: "slack" | "discord" | "generic";
}

export interface AuditCreate {
  target_id: string;
  module_name: string;
  topic?: string;
  message_type?: string;
  message_payload?: Record<string, unknown>;
  service_name?: string;
  service_type?: string;
  service_args?: Record<string, unknown>;
  spoof_node_name?: string;
  duration_seconds?: number;
  interface?: string;
  force_host_mapping?: Record<string, string>;
  tf_parent_frame?: string;
  tf_child_frame?: string;
  tf_offset_x?: number;
  tf_offset_y?: number;
  tf_yaw_deg?: number;
  target_node?: string;
  param_name?: string;
  param_value?: string;
  attack_mode?: string;
  width?: number;
  height?: number;
  encoding?: string;
  image_b64?: string;
  ssrf_target_url?: string;
  suppress_legit_publisher?: boolean;
  action_name?: string;
  // Explicit physical-risk confirmation N≥2 — the backend requires it for
  // any module that interferes with the robot or could move/damage it
  // (see AuditCreate._validate_against_catalog in the backend).
  confirm_risk?: boolean;
}
