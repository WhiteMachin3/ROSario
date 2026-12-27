import { useLanguage } from "../../i18n";
import { graphControls, interpolate } from "../../i18n/catalog";
import { useCallback, useMemo, useState } from "react";
import {
  ReactFlow, Background, Controls,
  Handle, Position, MarkerType,
  type Node, type Edge, type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";
import {
  Server, Network as NetworkIcon, Globe, Lock, Unlock,
  ShieldAlert, X, Swords,
} from "lucide-react";
import type { Target, AuditReport } from "../../api/types";
import { SeverityBadge, SEVERITY_RANK, type Severity } from "../ui";

/**
 * Topology view — graph of hosts grouped by /24 with a details drawer.
 * Extracted from the old `/network` page to be embedded as another lens
 * in Targets. Receives already-loaded `targets` + `reports` and delegates
 * navigation (profile / attack) to the container.
 */

interface HostNodeData {
  target: Target;
  severity: Severity | null;
  reportCount: number;
}
interface SubnetNodeData {
  cidr: string;
  hostCount: number;
}

/** Infer an IPv4 /24. Visual grouping only, not real topology (no hops). */
function subnetOf(ip: string): string {
  const parts = ip.split(".");
  if (parts.length !== 4) return "unknown";
  return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
}

const OS_LABEL = (os: Target["os_info"], unknownLabel: string) => (os ? `${os.name || os.family || "Linux"}`.slice(0, 28) : unknownLabel);

// ── Node card: host ──────────────────────────────────────────────────────────

function HostNodeCard({ data, selected }: NodeProps) {
  const { text } = useLanguage();
  const { target, severity, reportCount } = data as unknown as HostNodeData;
  const portCount = (target.open_ports ?? []).length;
  const svcCount = target.services_json ? Object.keys(target.services_json).length : 0;
  const webCount = (target.web_info ?? []).length;
  const hasAuth = (target.web_info ?? []).some((e) => e.auth);

  const sevBorder = severity
    ? {
        critical: "border-red-500 shadow-red-500/40",
        high:     "border-orange-500 shadow-orange-500/30",
        medium:   "border-yellow-500 shadow-yellow-500/25",
        low:      "border-blue-500 shadow-blue-500/20",
        info:     "border-gray-500 shadow-gray-500/10",
      }[severity]
    : "border-surface-600";

  const rosTag =
    target.ros_version === "1+2" ? { c: "bg-pink-900 text-pink-300", l: "ROS 1+2" } :
    target.ros_version === "2"   ? { c: "bg-cyan-900 text-cyan-300", l: "ROS 2" } :
    target.ros_version === "1"   ? { c: "bg-purple-900 text-purple-300", l: "ROS 1" } :
    null;

  return (
    <div
      className={`border-2 ${sevBorder} bg-surface-800 rounded-lg p-3 min-w-[200px] max-w-[260px] transition-all
        ${selected ? "ring-2 ring-brand-500 shadow-lg shadow-brand-500/30" : severity ? "shadow-md" : ""}`}
    >
      <Handle type="target" position={Position.Top} className="!w-2 !h-2 !bg-gray-500 !border-0" />
      <div className="flex items-start gap-2 mb-2">
        <Server size={16} className="text-brand-400 shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="font-mono text-sm text-green-400 truncate">{target.ip}</p>
          {target.hostname && <p className="text-[10px] text-gray-500 truncate">{target.hostname}</p>}
        </div>
        {rosTag && <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${rosTag.c}`}>{rosTag.l}</span>}
      </div>
      <p className="text-[10px] text-gray-500 truncate">{OS_LABEL(target.os_info, text.unknownOs)}</p>
      <div className="flex items-center gap-2 mt-2 flex-wrap text-[10px]">
        {portCount > 0 && <span className="text-yellow-400 font-mono">{portCount} {text.ports}</span>}
        {svcCount > 0 && <span className="text-blue-400 font-mono">{svcCount} {text.graphServices}</span>}
        {webCount > 0 && <span className="text-purple-400 flex items-center gap-0.5"><Globe size={9} /> {webCount}</span>}
        {webCount > 0 && (hasAuth
          ? <Lock size={9} className="text-yellow-500" aria-label={text.authenticatedWeb} />
          : <Unlock size={9} className="text-red-400" aria-label={text.unauthenticatedWeb} />)}
      </div>
      {severity && (
        <div className="mt-2 pt-2 border-t border-surface-700 flex items-center justify-between">
          <SeverityBadge severity={severity} />
          <span className="text-[9px] text-gray-500">{interpolate(reportCount === 1 ? text.reportOne : text.reportMany, { count: String(reportCount) })}</span>
        </div>
      )}
    </div>
  );
}

function SubnetNodeCard({ data, selected }: NodeProps) {
  const d = data as unknown as SubnetNodeData;
  return (
    <div className={`border border-dashed border-brand-700 bg-brand-900/20 rounded px-3 py-2 text-center min-w-[140px] ${selected ? "ring-2 ring-brand-500" : ""}`}>
      <Handle type="source" position={Position.Bottom} className="!w-2 !h-2 !bg-brand-500 !border-0" />
      <div className="flex items-center justify-center gap-1.5">
        <NetworkIcon size={12} className="text-brand-400" />
        <span className="text-xs font-mono text-brand-300">{d.cidr}</span>
      </div>
      <p className="text-[10px] text-gray-500 mt-0.5">{d.hostCount} hosts</p>
    </div>
  );
}

const NODE_TYPES = { "host-node": HostNodeCard, "subnet-node": SubnetNodeCard };

function layoutTopology(nodes: Node[], edges: Edge[]): Node[] {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "TB", nodesep: 30, ranksep: 80, marginx: 30, marginy: 30, ranker: "tight-tree" });
  for (const n of nodes) {
    const sub = n.type === "subnet-node";
    g.setNode(n.id, { width: sub ? 160 : 240, height: sub ? 48 : 130 });
  }
  for (const e of edges) g.setEdge(e.source, e.target);
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    const sub = n.type === "subnet-node";
    const w = sub ? 160 : 240, h = sub ? 48 : 130;
    return { ...n, position: { x: p.x - w / 2, y: p.y - h / 2 }, sourcePosition: Position.Bottom, targetPosition: Position.Top };
  });
}

// ── Detail drawer ────────────────────────────────────────────────────────────

function HostDetailDrawer({
  target, severity, reports, onClose, onAttack, onProfile,
}: {
  target: Target;
  severity: Severity | null;
  reports: AuditReport[];
  onClose: () => void;
  onAttack: () => void;
  onProfile: () => void;
}) {
  const { text } = useLanguage();
  const services = target.services_json ?? {};
  const sortedPorts = Object.entries(services).sort(([a], [b]) => Number(a) - Number(b));
  const webEndpoints = target.web_info ?? [];

  return (
    <div className="w-80 border-l border-surface-600 bg-surface-800 flex flex-col h-full shrink-0 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-surface-700">
        <div className="flex items-center gap-2 min-w-0">
          <Server size={14} className="text-brand-400 shrink-0" />
          <span className="font-mono text-sm text-green-400 truncate">{target.ip}</span>
        </div>
        <button onClick={onClose} aria-label={text.close} className="text-gray-500 hover:text-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded p-0.5">
          <X size={14} />
        </button>
      </div>
      <div className="flex-1 overflow-auto p-3 space-y-3 text-xs">
        <div>
          {target.hostname && <p className="text-gray-300 mb-1">{target.hostname}</p>}
          <div className="flex flex-wrap gap-1.5">
            {target.ros_version && target.ros_version !== "unknown" && (
              <span className="text-[10px] px-1.5 py-0.5 rounded font-bold bg-brand-900 text-brand-300">ROS {target.ros_version}</span>
            )}
            {target.master_uri && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-900 text-purple-300 font-mono">{target.master_uri}</span>
            )}
            {target.ros_domain_id !== null && target.ros_domain_id !== undefined && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-900 text-cyan-300 font-mono">domain {target.ros_domain_id}</span>
            )}
            {severity && <SeverityBadge severity={severity} />}
          </div>
        </div>

        {target.os_info && (
          <div>
            <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">{text.operatingSystem}</p>
            <p className="text-gray-300">{target.os_info.name}</p>
            <p className="text-[10px] text-gray-500">{target.os_info.family} · {target.os_info.generation} · acc {target.os_info.accuracy}%</p>
            {target.os_info.cpe && <p className="text-[10px] font-mono text-gray-600 truncate" title={target.os_info.cpe}>{target.os_info.cpe}</p>}
          </div>
        )}

        {sortedPorts.length > 0 && (
          <div>
            <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">{text.ports} ({sortedPorts.length})</p>
            <table className="w-full">
              <tbody>
                {sortedPorts.map(([port, svc]) => (
                  <tr key={port} className="border-t border-surface-700 first:border-t-0">
                    <td className="py-0.5 pr-3 font-mono text-yellow-400">{port}</td>
                    <td className="py-0.5 pr-3 text-gray-300">{svc.service || "—"}</td>
                    <td className="py-0.5 text-gray-500 text-[10px] truncate">{[svc.product, svc.version].filter(Boolean).join(" ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {sortedPorts.length === 0 && (target.open_ports?.length ?? 0) > 0 && (
          <div>
            <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">{text.openPorts}</p>
            <div className="flex flex-wrap gap-1">
              {target.open_ports!.map((p) => (
                <span key={p} className="font-mono text-[10px] bg-surface-700 text-yellow-400 px-1.5 py-0.5 rounded">{p}</span>
              ))}
            </div>
          </div>
        )}

        {webEndpoints.length > 0 && (
          <div>
            <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">{text.webServices} ({webEndpoints.length})</p>
            <div className="space-y-1">
              {webEndpoints.map((e) => (
                <div key={`${e.port}-${e.url}`} className="text-[10px]">
                  <div className="flex items-center gap-1.5">
                    <span className={`font-mono font-bold ${e.status === 200 ? "text-green-400" : e.status === 401 || e.status === 403 ? "text-yellow-400" : "text-gray-400"}`}>{e.status}</span>
                    <span className="font-mono text-purple-300 break-all">{e.url}</span>
                    {e.auth
                      ? <Lock size={9} className="text-yellow-500" aria-label={text.authenticationRequired} />
                      : <span title={text.openWithoutAuth}><ShieldAlert size={9} className="text-red-400" /></span>}
                  </div>
                  {(e.server || e.title) && <p className="pl-3 text-gray-600">{[e.server, e.title].filter(Boolean).join(" · ")}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

        {reports.length > 0 && (
          <div>
            <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1">{text.reports} ({reports.length})</p>
            <div className="space-y-0.5">
              {reports.slice(0, 6).map((r) => (
                <div key={r.id} className="flex items-center gap-1.5">
                  <SeverityBadge severity={r.severity as Severity} />
                  <span className="font-mono text-brand-400 text-[10px] truncate">{r.module_name}</span>
                </div>
              ))}
              {reports.length > 6 && <p className="text-[10px] text-gray-500">{interpolate(text.moreReports, { count: String(reports.length - 6) })}</p>}
            </div>
          </div>
        )}
      </div>
      <div className="border-t border-surface-700 px-3 py-2 flex gap-2">
        <button onClick={onProfile} className="flex-1 bg-emerald-900 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 rounded transition-colors flex items-center justify-center gap-1.5 focus:outline-none focus:ring-2 focus:ring-brand-500/60" title={text.targetProfileHint}>
          <Server size={12} /> {text.targetProfile}
        </button>
        <button onClick={onAttack} className="flex-1 bg-red-900 hover:bg-red-700 text-white text-xs px-3 py-1.5 rounded transition-colors flex items-center justify-center gap-1.5 focus:outline-none focus:ring-2 focus:ring-brand-500/60">
          <Swords size={12} /> Atacar
        </button>
      </div>
    </div>
  );
}

// ── View ────────────────────────────────────────────────────────────────────

export default function TopologyView({
  targets, reports, onAttack, onProfile,
}: {
  targets: Target[];
  reports: AuditReport[];
  onAttack: (t: Target) => void;
  onProfile: (t: Target) => void;
}) {
  const { language } = useLanguage();
  const [selected, setSelected] = useState<Target | null>(null);

  // Severity per target = max severity of its reports (consistent with the drawer).
  const severityByTarget = useMemo(() => {
    const m = new Map<string, { sev: Severity; count: number }>();
    for (const r of reports) {
      if (!r.target_id) continue;
      const cur = m.get(r.target_id);
      const rsev = r.severity as Severity;
      if (!cur || SEVERITY_RANK[rsev] > SEVERITY_RANK[cur.sev]) {
        m.set(r.target_id, { sev: rsev, count: (cur?.count ?? 0) + 1 });
      } else {
        cur.count++;
      }
    }
    return m;
  }, [reports]);

  const flow = useMemo(() => {
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const bySubnet = new Map<string, Target[]>();
    for (const t of targets) {
      const cidr = subnetOf(t.ip);
      const arr = bySubnet.get(cidr) ?? [];
      arr.push(t);
      bySubnet.set(cidr, arr);
    }
    for (const [cidr, hosts] of bySubnet.entries()) {
      const subnetId = `subnet:${cidr}`;
      nodes.push({ id: subnetId, type: "subnet-node", position: { x: 0, y: 0 }, data: { cidr, hostCount: hosts.length } as unknown as Record<string, unknown> });
      for (const t of hosts) {
        const sevEntry = severityByTarget.get(t.id);
        nodes.push({
          id: t.id, type: "host-node", position: { x: 0, y: 0 },
          data: { target: t, severity: sevEntry?.sev ?? null, reportCount: sevEntry?.count ?? 0 } as unknown as Record<string, unknown>,
        });
        edges.push({
          id: `${subnetId}→${t.id}`, source: subnetId, target: t.id, type: "smoothstep",
          style: { stroke: "#475569", strokeWidth: 1, strokeDasharray: "3,3" },
          markerEnd: { type: MarkerType.ArrowClosed, color: "#475569", width: 10, height: 10 },
        });
      }
    }
    return { nodes: layoutTopology(nodes, edges), edges };
  }, [targets, severityByTarget]);

  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    if (node.type !== "host-node") return;
    setSelected((node.data as unknown as HostNodeData).target);
  }, []);

  const reportsForSelected = useMemo(
    () => (selected ? reports.filter((r) => r.target_id === selected.id) : []),
    [selected, reports],
  );

  return (
    <div className="flex h-[600px] border border-surface-600 rounded-lg overflow-hidden bg-surface-800">
      <div className="relative flex-1">
        <ReactFlow
          ariaLabelConfig={graphControls(language)}
          nodes={flow.nodes}
          edges={flow.edges}
          nodeTypes={NODE_TYPES}
          onNodeClick={onNodeClick}
          onPaneClick={() => setSelected(null)}
          fitView
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.2}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#30363d" gap={20} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      {selected && (
        <HostDetailDrawer
          target={selected}
          severity={severityByTarget.get(selected.id)?.sev ?? null}
          reports={reportsForSelected}
          onClose={() => setSelected(null)}
          onAttack={() => onAttack(selected)}
          onProfile={() => onProfile(selected)}
        />
      )}
    </div>
  );
}
