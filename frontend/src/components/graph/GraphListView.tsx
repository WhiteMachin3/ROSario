import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Network, Radio, Cog, Zap, ShieldAlert } from "lucide-react";
import type { ComputationGraph } from "../../api/types";
import type { SeverityMap } from "../../api/targets";
import { type Severity } from "../ui";

/**
 * Alternative to the visual graph: structure grouped by namespace,
 * designed to audit a robot at a glance without reading the graph.
 *
 * Layout:
 *   ┌─ Summary (counts + severities) ──────────────────┐
 *   ├─ Critical/high findings (top 5)  ───────────────┤
 *   └─ Namespace structure (accordion)  ──────────┘
 */

const SEV_NUM: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
const SEV_BG: Record<Severity, string> = {
  critical: "bg-red-900 text-red-200",
  high:     "bg-orange-900 text-orange-200",
  medium:   "bg-yellow-900 text-yellow-200",
  low:      "bg-blue-900 text-blue-200",
  info:     "bg-surface-700 text-gray-300",
};
const SEV_DOT: Record<Severity, string> = {
  critical: "bg-red-500",
  high:     "bg-orange-500",
  medium:   "bg-yellow-500",
  low:      "bg-blue-500",
  info:     "bg-gray-500",
};

function namespaceOf(name: string): string {
  const parts = name.split("/").filter(Boolean);
  if (parts.length <= 1) return "/";
  return "/" + parts[0];
}

interface Props {
  graph: ComputationGraph;
  severity: SeverityMap | null;
  /** Text filter shared with graph view: filters by name and type. */
  searchQuery?: string;
  onSelectItem?: (item: { kind: "node" | "topic" | "service" | "action"; name: string }) => void;
}

type EntityKind = "node" | "topic" | "service" | "action";

interface FlatItem {
  kind: EntityKind;
  name: string;
  ns: string;
  severity?: Severity;
  meta: string;  // short descriptive text (pub/sub counts, type, etc.)
  fullType?: string;
}

export default function GraphListView({ graph, severity, searchQuery = "", onSelectItem }: Props) {
  const { text } = useLanguage();
  // Build a flat list with resolved metadata and severity.
  const allItems: FlatItem[] = useMemo(() => {
    const out: FlatItem[] = [];

    // Nodes: also enumerate detected publishers/subscribers/providers even if they
    // are not in graph.nodes (common for a service with no known parent node).
    // For these "orphan" nodes, count their actual publishers/subscribers by traversing
    // topics (a presence Set would only give 0/1).
    const pubSet = new Set(graph.topics.flatMap((t) => t.publishers));
    const subSet = new Set(graph.topics.flatMap((t) => t.subscribers));
    const svcProviders = new Set(graph.services.flatMap((s) => s.providers ?? []));
    const allNodeNames = new Set<string>([
      ...graph.nodes.map((n) => n.name),
      ...pubSet, ...subSet, ...svcProviders,
    ]);

    // Actual per-node counts from topics (covers nodes not listed in graph.nodes).
    const pubCount = new Map<string, number>();
    const subCount = new Map<string, number>();
    for (const t of graph.topics) {
      for (const p of t.publishers) pubCount.set(p, (pubCount.get(p) ?? 0) + 1);
      for (const s of t.subscribers) subCount.set(s, (subCount.get(s) ?? 0) + 1);
    }

    for (const name of allNodeNames) {
      const node = graph.nodes.find((n) => n.name === name);
      const pubs = node?.publishes?.length ?? pubCount.get(name) ?? 0;
      const subs = node?.subscribes?.length ?? subCount.get(name) ?? 0;
      out.push({
        kind: "node",
        name,
        ns: namespaceOf(name),
        severity: severity?.nodes?.[name],
        meta: `${pubs} pub · ${subs} sub`,
      });
    }

    for (const t of graph.topics) {
      out.push({
        kind: "topic",
        name: t.name,
        ns: namespaceOf(t.name),
        severity: severity?.topics?.[t.name],
        meta: `${t.publishers.length} pub · ${t.subscribers.length} sub`,
        fullType: t.type,
      });
    }
    for (const s of graph.services) {
      out.push({
        kind: "service",
        name: s.name,
        ns: namespaceOf(s.name),
        severity: severity?.services?.[s.name],
        meta: `${(s.providers ?? []).length} provider${(s.providers?.length ?? 0) === 1 ? "" : "s"}`,
        fullType: s.type,
      });
    }
    for (const a of graph.actions ?? []) {
      out.push({
        kind: "action",
        name: a.name,
        ns: namespaceOf(a.name),
        meta: `${a.servers.length} srv · ${a.clients.length} client${a.clients.length === 1 ? "" : "s"}`,
        fullType: a.type,
      });
    }
    return out;
  }, [graph, severity]);

  // Search filter (same input as graph view): by name or type.
  const q = searchQuery.trim().toLowerCase();
  const items = useMemo(() => {
    if (!q) return allItems;
    return allItems.filter(
      (it) => it.name.toLowerCase().includes(q) || (it.fullType ?? "").toLowerCase().includes(q),
    );
  }, [allItems, q]);

  // Aggregated summary
  const counts = useMemo(() => {
    const k = { node: 0, topic: 0, service: 0, action: 0 };
    const s = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const it of items) {
      k[it.kind]++;
      if (it.severity) s[it.severity]++;
    }
    return { kind: k, sev: s };
  }, [items]);

  // Top findings (critical + high), sorted by descending severity
  const topFindings = useMemo(() => {
    return items
      .filter((it) => it.severity === "critical" || it.severity === "high")
      .sort((a, b) => SEV_NUM[b.severity!] - SEV_NUM[a.severity!])
      .slice(0, 8);
  }, [items]);

  // Group by namespace for the structural tree.
  const byNamespace = useMemo(() => {
    const map = new Map<string, FlatItem[]>();
    for (const it of items) {
      let g = map.get(it.ns);
      if (!g) { g = []; map.set(it.ns, g); }
      g.push(it);
    }
    // Order: namespace with worst severity first, then by item count
    return [...map.entries()].sort((a, b) => {
      const sevA = Math.max(0, ...a[1].map((i) => (i.severity ? SEV_NUM[i.severity] : 0)));
      const sevB = Math.max(0, ...b[1].map((i) => (i.severity ? SEV_NUM[i.severity] : 0)));
      if (sevA !== sevB) return sevB - sevA;
      return b[1].length - a[1].length;
    });
  }, [items]);

  // Expansion state per namespace (all open by default when there are ≤5).
  const [openNs, setOpenNs] = useState<Set<string>>(() => {
    const s = new Set<string>();
    byNamespace.slice(0, 5).forEach(([ns]) => s.add(ns));
    return s;
  });
  const toggleNs = (ns: string) => setOpenNs((prev) => {
    const next = new Set(prev);
    if (next.has(ns)) next.delete(ns); else next.add(ns);
    return next;
  });

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3 text-sm">
      {/* Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <StatCard icon={<Network size={14} />} label={text.graphNodes}     value={counts.kind.node}    color="text-brand-400" />
        <StatCard icon={<Radio size={14} />}   label={text.graphTopics}   value={counts.kind.topic}   color="text-yellow-400" />
        <StatCard icon={<Cog size={14} />}     label={text.graphServices} value={counts.kind.service} color="text-orange-400" />
        <StatCard icon={<Zap size={14} />}     label={text.graphActions}   value={counts.kind.action}  color="text-pink-400" />
      </div>

      {/* Severity bar */}
      {(["critical","high","medium","low","info"] as Severity[]).some((s) => counts.sev[s] > 0) && (
        <div className="bg-surface-800 border border-surface-700 rounded p-2 flex items-center gap-2 flex-wrap text-xs">
          <span className="text-gray-500 uppercase tracking-widest text-[10px]">{text.severity}</span>
          {(["critical","high","medium","low","info"] as Severity[]).map((s) =>
            counts.sev[s] > 0 ? (
              <span key={s} className={`px-1.5 py-0.5 rounded font-bold ${SEV_BG[s]}`}>
                {counts.sev[s]} {text[s]}
              </span>
            ) : null
          )}
        </div>
      )}

      {/* Critical findings */}
      {topFindings.length > 0 && (
        <div className="bg-red-950/20 border border-red-900/50 rounded p-2">
          <p className="text-xs font-bold text-red-300 uppercase tracking-widest flex items-center gap-1.5 mb-2">
            <ShieldAlert size={12} /> {text.graphPriority}
            <span className="text-red-600 font-normal">({topFindings.length})</span>
          </p>
          <ul className="space-y-0.5">
            {topFindings.map((it) => (
              <li key={`${it.kind}:${it.name}`}>
                <button
                  type="button"
                  onClick={() => onSelectItem?.({ kind: it.kind, name: it.name })}
                  className="w-full flex items-center gap-2 text-xs hover:bg-surface-700/40 rounded px-1 py-0.5 text-left"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${SEV_DOT[it.severity!]}`} />
                  <span className={`text-[9px] font-bold uppercase ${SEV_BG[it.severity!]} px-1 rounded`}>
                    {it.kind}
                  </span>
                  <span className="font-mono text-gray-200 truncate flex-1 min-w-0">{it.name}</span>
                  <span className="text-gray-500 text-[10px] shrink-0">{it.meta}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Structure by namespace */}
      <div className="space-y-1">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">
          {text.namespaceStructure}
        </p>
        {items.length === 0 && (
          <p className="text-xs text-gray-500 py-3">
            {q ? <>{interpolate(text.noGraphMatch, { query: searchQuery })}</> : text.noGraphEntities}
          </p>
        )}
        {byNamespace.map(([ns, group]) => {
          // When searching, expand all namespaces so matches are visible.
          const isOpen = q ? true : openNs.has(ns);
          const byKind: Record<EntityKind, FlatItem[]> = { node: [], topic: [], service: [], action: [] };
          for (const it of group) byKind[it.kind].push(it);
          const worstSev = (["critical","high","medium","low","info"] as Severity[]).find(
            (s) => group.some((g) => g.severity === s)
          );

          return (
            <div key={ns} className="border border-surface-700 rounded bg-surface-800/30">
              <button
                type="button"
                onClick={() => toggleNs(ns)}
                className="w-full flex items-center gap-2 px-2 py-1.5 text-left hover:bg-surface-700/40"
                aria-expanded={isOpen}
              >
                {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <span className="font-mono text-gray-200 text-xs">{ns}</span>
                <span className="text-[10px] text-gray-500">({group.length})</span>
                {worstSev && (
                  <span className={`w-1.5 h-1.5 rounded-full ${SEV_DOT[worstSev]}`} />
                )}
                <span className="flex-1" />
                <span className="text-[10px] text-gray-600 flex gap-2">
                  {byKind.node.length    > 0 && <span>N:{byKind.node.length}</span>}
                  {byKind.topic.length   > 0 && <span>T:{byKind.topic.length}</span>}
                  {byKind.service.length > 0 && <span>S:{byKind.service.length}</span>}
                  {byKind.action.length  > 0 && <span>A:{byKind.action.length}</span>}
                </span>
              </button>
              {isOpen && (
                <div className="border-t border-surface-700 px-2 py-1.5 space-y-2">
                  {(["node","topic","service","action"] as EntityKind[]).map((k) => {
                    const list = byKind[k];
                    if (list.length === 0) return null;
                    list.sort((a, b) =>
                      (b.severity ? SEV_NUM[b.severity] : -1) - (a.severity ? SEV_NUM[a.severity] : -1)
                      || a.name.localeCompare(b.name)
                    );
                    return (
                      <div key={k}>
                        <p className="text-[10px] uppercase tracking-widest text-gray-500 mb-0.5">
                          {{ node: text.graphNodes, topic: text.graphTopics, service: text.graphServices, action: text.graphActions }[k]} ({list.length})
                        </p>
                        <ul className="space-y-0.5 pl-1">
                          {list.map((it) => (
                            <li key={it.name}>
                              <button
                                type="button"
                                onClick={() => onSelectItem?.({ kind: it.kind, name: it.name })}
                                className="w-full flex items-center gap-2 text-xs hover:bg-surface-700/40 rounded px-1 py-0.5 text-left"
                              >
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${it.severity ? SEV_DOT[it.severity] : "bg-surface-600"}`} />
                                <span className="font-mono text-gray-200 truncate flex-1 min-w-0" title={it.name}>
                                  {shortName(it.name)}
                                </span>
                                {it.fullType && it.fullType !== "unknown" && (
                                  // shrink-0 here (mistakenly added in the previous fix) prevented this
                                  // this span gives space to `meta` (real shrink-0, without
                                  // element from shrinking and truncating as intended; it still overflowed
                                  // on mobile. This element MUST be allowed to shrink and truncate.
                                  <span className="text-[10px] text-gray-500 truncate max-w-[100px] sm:max-w-[180px] min-w-0" title={it.fullType}>
                                    {it.fullType}
                                  </span>
                                )}
                                <span className="text-[10px] text-gray-600 whitespace-nowrap shrink-0">{it.meta}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, color }: { icon: React.ReactNode; label: string; value: number; color: string }) {
  return (
    <div className="bg-surface-800 border border-surface-700 rounded px-3 py-2">
      <div className={`flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-gray-500 ${color}`}>
        {icon} {label}
      </div>
      <p className={`text-xl font-mono font-bold ${color}`}>{value}</p>
    </div>
  );
}


function shortName(full: string): string {
  const parts = full.split("/").filter(Boolean);
  if (parts.length <= 1) return full;
  return "/" + parts.slice(1).join("/");  // omit the first namespace (already shown in the header)
}
