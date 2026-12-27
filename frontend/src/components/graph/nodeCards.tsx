import { useLanguage } from "../../i18n";
// React Flow node cards and severity, namespace and entity constants.
// Stateless pieces (all values come from props/arguments), reusable and testable
// outside the graph page.
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { AlertTriangle } from "lucide-react";

export type Severity = "info" | "low" | "medium" | "high" | "critical";

export const SEV_BORDER: Record<Severity, string> = {
  critical: "border-red-500 shadow-red-500/50",
  high: "border-orange-500 shadow-orange-500/40",
  medium: "border-yellow-500 shadow-yellow-500/30",
  low: "border-blue-500 shadow-blue-500/20",
  info: "border-gray-500 shadow-gray-500/10",
};
export const SEV_BG: Record<Severity, string> = {
  critical: "bg-red-900 text-red-300",
  high: "bg-orange-900 text-orange-300",
  medium: "bg-yellow-900 text-yellow-300",
  low: "bg-blue-900 text-blue-300",
  info: "bg-gray-700 text-gray-300",
};
export const SEV_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

// ── Namespace coloring ──────────────────────────────────────────────────
// Hash → 360° hue: each ROS namespace receives a stable color.
export function hashHue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}
export function namespaceOf(rosName: string): string {
  const parts = rosName.split("/").filter(Boolean);
  if (parts.length <= 1) return "/";
  return "/" + parts[0];
}

// ── Detect nodes created by ROSario ─────────────────────────────────────────
// ROSario attack and reconnaissance modules create rospy/rclpy nodes with the
// "rosario_" prefix (see `grep -rn 'init_node("rosario\|create_node("rosario'` in
// workers/). In ROS 1, `anonymous=True` adds a numeric suffix
// (`/rosario_injector_20394_...`), so compare only the prefix after the
// leading slash, not the full name.
export function isRosarioName(name: string): boolean {
  return /^\/?rosario_/i.test(name);
}

// ── Custom node types ─────────────────────────────────────────────────────────

export interface RosNodeData {
  label: string;
  role: "publisher" | "subscriber" | "mixed" | "isolated";
  severity?: Severity;
  dimmed?: boolean;
  namespace?: string;
  /** True when a ROSario module created the node (rospy/rclpy node "rosario_*"),
   * rather than the robot itself — see `isRosarioName`. */
  isRosario?: boolean;
}

function RosNodeCard({ data, selected }: NodeProps) {
  const { text } = useLanguage();
  const d = data as unknown as RosNodeData;
  const roleStyle: Record<string, string> = {
    publisher: "border-green-700 bg-green-950/70 text-green-300",
    subscriber: "border-blue-700 bg-blue-950/70 text-blue-300",
    mixed: "border-purple-700 bg-purple-950/70 text-purple-300",
    isolated: "border-surface-500 bg-surface-800 text-gray-400",
  };
  const roleTag: Record<string, string> = {
    publisher: "bg-green-900 text-green-300",
    subscriber: "bg-blue-900 text-blue-300",
    mixed: "bg-purple-900 text-purple-300",
    isolated: "bg-surface-700 text-gray-400",
  };
  const roleLabel: Record<string, string> = {
    publisher: "PUB", subscriber: "SUB", mixed: "PUB·SUB", isolated: "—",
  };
  const role = d.role ?? "isolated";
  const fullName = d.label;
  const shortName = fullName.split("/").filter(Boolean).pop() ?? fullName;
  const hue = d.namespace ? hashHue(d.namespace) : null;

  // Severity overlay border > default role border
  const sevBorder = d.severity ? SEV_BORDER[d.severity] : "";

  return (
    <div
      className={`border rounded-lg px-3 py-2 min-w-[130px] max-w-[210px] transition-all relative
        ${sevBorder || roleStyle[role] || roleStyle.isolated}
        ${d.isRosario ? "border-dashed border-amber-500" : ""}
        ${selected ? "ring-2 ring-brand-500 shadow-lg shadow-brand-500/30" : d.severity ? "shadow-md" : ""}
        ${d.dimmed ? "opacity-25" : ""}`}
      style={hue !== null ? { borderLeft: `4px solid hsl(${hue}, 50%, 50%)` } : undefined}
    >
      <Handle type="source" position={Position.Right} className="!w-2 !h-2 !bg-green-500 !border-0" />
      <Handle type="target" position={Position.Left}  className="!w-2 !h-2 !bg-blue-500 !border-0" />
      {d.isRosario && (
        <span
          className="absolute -top-2 -right-2 text-[8px] px-1 py-0.5 rounded font-bold bg-amber-900 text-amber-300 border border-amber-600"
          title={text.rosarioNode}
        >
          ROSARIO
        </span>
      )}
      <div className="flex items-center gap-1.5 mb-1">
        <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${roleTag[role] || roleTag.isolated}`}>
          {roleLabel[role] ?? "—"}
        </span>
        {d.severity && (
          <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${SEV_BG[d.severity]} flex items-center gap-0.5`}>
            <AlertTriangle size={9} />
            {d.severity.toUpperCase()}
          </span>
        )}
      </div>
      <p className="text-xs font-mono font-semibold truncate" title={fullName}>{shortName}</p>
      <p className="text-[9px] font-mono text-gray-500 truncate mt-0.5">{fullName}</p>
    </div>
  );
}

export interface TopicNodeData {
  label: string;
  msgType?: string;
  severity?: Severity;
  dimmed?: boolean;
  namespace?: string;
}

function TopicNodeCard({ data, selected }: NodeProps) {
  const d = data as unknown as TopicNodeData;
  const fullName = d.label;
  const shortName = fullName.split("/").filter(Boolean).pop() ?? fullName;
  const canInspect = d.msgType && d.msgType !== "unknown";
  const hue = d.namespace ? hashHue(d.namespace) : null;

  const baseBorder = d.severity ? SEV_BORDER[d.severity] : "border-yellow-800";
  return (
    <div
      className={`border ${baseBorder} bg-yellow-950/40 rounded-full px-3 py-1.5
        min-w-[100px] max-w-[170px] text-center transition-all
        ${selected ? "ring-2 ring-brand-500 shadow-lg shadow-brand-500/30" : d.severity ? "shadow-md" : ""}
        ${canInspect ? "cursor-pointer hover:border-yellow-600" : ""}
        ${d.dimmed ? "opacity-25" : ""}`}
      style={hue !== null ? { boxShadow: `inset 3px 0 0 hsl(${hue}, 50%, 50%)` } : undefined}
    >
      <Handle type="target" position={Position.Left}  className="!w-2 !h-2 !bg-yellow-600 !border-0" />
      <Handle type="source" position={Position.Right} className="!w-2 !h-2 !bg-yellow-600 !border-0" />
      <p className="text-[10px] font-mono text-yellow-300 truncate" title={fullName}>{shortName}</p>
      {d.msgType && d.msgType !== "unknown" && (
        <p className="text-[9px] text-yellow-700 truncate">{d.msgType}</p>
      )}
      {d.severity && (
        <span className={`text-[8px] px-1 py-0.5 rounded font-bold ${SEV_BG[d.severity]} mt-0.5 inline-block`}>
          {d.severity.toUpperCase()}
        </span>
      )}
    </div>
  );
}

export interface ServiceNodeData {
  label: string;
  srvType?: string;
  severity?: Severity;
  dimmed?: boolean;
  namespace?: string;
}

function ServiceNodeCard({ data, selected }: NodeProps) {
  const d = data as unknown as ServiceNodeData;
  const fullName = d.label;
  const shortName = fullName.split("/").filter(Boolean).pop() ?? fullName;
  const hue = d.namespace ? hashHue(d.namespace) : null;

  const baseBorder = d.severity ? SEV_BORDER[d.severity] : "border-orange-700";

  return (
    <div
      className={`border ${baseBorder} bg-orange-950/40 px-3 py-1.5 min-w-[100px] max-w-[180px] transition-all
        ${selected ? "ring-2 ring-brand-500 shadow-lg shadow-brand-500/30" : d.severity ? "shadow-md" : ""}
        ${d.dimmed ? "opacity-25" : ""}`}
      style={{
        clipPath: "polygon(0 0, 100% 0, 90% 100%, 0 100%)",
        ...(hue !== null ? { borderLeft: `4px solid hsl(${hue}, 50%, 50%)` } : {}),
      }}
    >
      <Handle type="target" position={Position.Left} className="!w-2 !h-2 !bg-orange-500 !border-0" />
      <p className="text-[10px] font-mono text-orange-300 truncate text-center" title={fullName}>{shortName}</p>
      {d.srvType && d.srvType !== "unknown" && (
        <p className="text-[9px] text-orange-700 truncate text-center">{d.srvType}</p>
      )}
    </div>
  );
}

export interface ActionNodeData {
  label: string;
  actionType?: string;
  severity?: Severity;
  dimmed?: boolean;
  namespace?: string;
}

function ActionNodeCard({ data, selected }: NodeProps) {
  const d = data as unknown as ActionNodeData;
  const fullName = d.label;
  const shortName = fullName.split("/").filter(Boolean).pop() ?? fullName;
  const hue = d.namespace ? hashHue(d.namespace) : null;
  const baseBorder = d.severity ? SEV_BORDER[d.severity] : "border-pink-700";

  return (
    <div
      className={`border ${baseBorder} bg-pink-950/40 px-3 py-1.5 min-w-[100px] max-w-[180px] transition-all rounded
        ${selected ? "ring-2 ring-brand-500 shadow-lg shadow-brand-500/30" : d.severity ? "shadow-md" : ""}
        ${d.dimmed ? "opacity-25" : ""}`}
      style={hue !== null ? { borderLeft: `4px solid hsl(${hue}, 50%, 50%)` } : undefined}
    >
      <Handle type="target" position={Position.Left} className="!w-2 !h-2 !bg-pink-500 !border-0" />
      <Handle type="source" position={Position.Right} className="!w-2 !h-2 !bg-pink-500 !border-0" />
      <p className="text-[10px] font-mono text-pink-300 truncate text-center" title={fullName}>▶ {shortName}</p>
      {d.actionType && d.actionType !== "unknown" && (
        <p className="text-[9px] text-pink-700 truncate text-center">{d.actionType}</p>
      )}
    </div>
  );
}

// ── Cluster node (collapsed namespace) ──────────────────────────────────────
export interface ClusterNodeData {
  label: string;       // e.g. "/move_base/*"
  count: number;       // number of grouped nodes
  kinds: string[];     // ["topic","service"]
  worstSeverity?: Severity;  // highest severity among child nodes
  dimmed?: boolean;
}

function ClusterNodeCard({ data, selected }: NodeProps) {
  const { text } = useLanguage();
  const d = data as unknown as ClusterNodeData;
  const baseBorder = d.worstSeverity ? SEV_BORDER[d.worstSeverity] : "border-purple-700";
  return (
    <div
      className={`border-2 border-dashed ${baseBorder} bg-purple-950/30 px-3 py-1.5 min-w-[160px] max-w-[210px] rounded transition-all
        ${selected ? "ring-2 ring-brand-500 shadow-lg shadow-brand-500/30" : ""}
        ${d.dimmed ? "opacity-25" : ""}`}
      title={text.expandGraphCluster}
    >
      <Handle type="target" position={Position.Left}  className="!w-2 !h-2 !bg-purple-500 !border-0" />
      <Handle type="source" position={Position.Right} className="!w-2 !h-2 !bg-purple-500 !border-0" />
      <p className="text-[10px] font-mono text-purple-200 truncate font-bold">⧉ {d.label}</p>
      <p className="text-[9px] text-purple-400 mt-0.5">
        {d.count} {text.graphClusterItems} · {d.kinds.join("/")}
      </p>
    </div>
  );
}

export const NODE_TYPES = {
  "ros-node": RosNodeCard,
  "topic-node": TopicNodeCard,
  "service-node": ServiceNodeCard,
  "action-node": ActionNodeCard,
  "cluster-node": ClusterNodeCard,
};

// Entity filters and namespace clustering
export type EntityKind = "ros" | "topic" | "service" | "action";
export const TYPE_TO_KIND: Record<string, EntityKind> = {
  "ros-node":     "ros",
  "topic-node":   "topic",
  "service-node": "service",
  "action-node":  "action",
};
export const KIND_COLOR: Record<EntityKind, string> = {
  ros: "border-brand-700 text-brand-300",
  topic: "border-yellow-700 text-yellow-300",
  service: "border-orange-700 text-orange-300",
  action: "border-pink-700 text-pink-300",
};
export const SEV_NUM: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
export const CLUSTERABLE: EntityKind[] = ["topic", "service"];  // only group topics/services (ROS nodes are few and semantically meaningful)
export const CLUSTER_THRESHOLD = 2;  // collapse namespaces with ≥N items of the same type
