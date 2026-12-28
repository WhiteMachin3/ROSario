import {usePageFilter} from "../hooks/usePageFilter";
import LoadError from "../components/ui/LoadError";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Server, Search, Swords, Network as NetworkIcon, ArrowRight, Gauge, LayoutGrid, Wifi, WifiOff } from "lucide-react";
import { useStore } from "../store";
import { useTargets, useAggregateFindings, useReports } from "../hooks/queries";
import { useQuickScan } from "../hooks/useQuickScan";
import type { Target } from "../api/types";
import { Skeleton, CopyButton, SEVERITY_DOT, maxSeverity, type Severity, SegmentedControl } from "../components/ui";
import TopologyView from "../components/network/TopologyView";

/**
 * Target index page — primary entry point to each target profile
 * consolidated view for each host. Enriched with the per-target SECURITY POSTURE
 * (score + severity counts), derived in a single aggregate API call
 * in the campaign (without N+1 queries), enabling triage by risk, not just metadata.
 */

const SCORE_WEIGHTS: Record<Severity, number> = { critical: 30, high: 15, medium: 5, low: 1, info: 0 };
type SevCounts = Record<Severity, number>;

/** Security score color (0–100) by threshold. */
function scoreColor(score: number): string {
  return score >= 80 ? "text-green-400"
    : score >= 60 ? "text-yellow-400"
    : score >= 30 ? "text-orange-400"
    : "text-red-400";
}

/** Target posture: score 0–100 derived from its finding severities. */
function scoreOf(c: SevCounts): number {
  return Math.max(0, 100 - SCORE_WEIGHTS.critical * c.critical - SCORE_WEIGHTS.high * c.high
    - SCORE_WEIGHTS.medium * c.medium - SCORE_WEIGHTS.low * c.low);
}

/** Compare IPs by octet (natural order, not lexicographic). */
function ipKey(ip: string): number {
  return ip.split(".").reduce((acc, o) => acc * 256 + (parseInt(o, 10) || 0), 0);
}

type SortKey = "risk" | "ip" | "ports";

export default function TargetsListPage() {
  const { language, text } = useLanguage();
  const number = new Intl.NumberFormat(language);
  const navigate = useNavigate();
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const quickScan = useQuickScan();

  const { data: targets = [], isLoading: loading, isError, refetch } = useTargets();
  const { data: aggFindings = [] } = useAggregateFindings();
  const { data: reports = [] } = useReports();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = usePageFilter<string>("TargetsListPage.query","");
  const [filterRos, setFilterRos] = usePageFilter<"all" | "1" | "2" | "1+2" | "unknown">("targets.ros","all");
  const [sort, setSort] = usePageFilter<SortKey>("targets.sort","risk");
  const [view, setView] = useState<"list" | "topology">(
    searchParams.get("view") === "topology" ? "topology" : "list",
  );

  // Allow navigation to topology from the palette/redirect even when already on this page.
  useEffect(() => {
    if (searchParams.get("view") === "topology") setView("topology");
  }, [searchParams]);

  // Posture by IP: count distinct findings by severity for each target.
  // The aggregate is already deduplicated by title and lists affected target_ips.
  const postureByIp = useMemo(() => {
    const m = new Map<string, SevCounts>();
    for (const f of aggFindings) {
      for (const ip of f.target_ips ?? []) {
        let c = m.get(ip);
        if (!c) { c = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }; m.set(ip, c); }
        c[f.severity as Severity]++;
      }
    }
    return m;
  }, [aggFindings]);

  const postureOf = (t: Target) => {
    const c = postureByIp.get(t.ip);
    if (!c) return null;
    const present = (Object.keys(c) as Severity[]).filter((s) => c[s] > 0);
    return { counts: c, score: scoreOf(c), worst: maxSeverity(present), total: present.reduce((a, s) => a + c[s], 0) };
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = targets.filter((t) => {
      if (filterRos !== "all" && (t.ros_version ?? "unknown") !== filterRos) return false;
      if (!q) return true;
      return (
        t.ip.toLowerCase().includes(q)
        || (t.hostname ?? "").toLowerCase().includes(q)
        || (t.os_info?.name ?? "").toLowerCase().includes(q)
        || (t.master_uri ?? "").toLowerCase().includes(q)
      );
    });
    const cmp: Record<SortKey, (a: Target, b: Target) => number> = {
      // Risk: assessed targets first (ascending score = most vulnerable at top), unassessed last.
      risk: (a, b) => {
        const pa = postureOf(a), pb = postureOf(b);
        if (pa && pb) return pa.score - pb.score || ipKey(a.ip) - ipKey(b.ip);
        if (pa) return -1;
        if (pb) return 1;
        return ipKey(a.ip) - ipKey(b.ip);
      },
      ip: (a, b) => ipKey(a.ip) - ipKey(b.ip),
      ports: (a, b) => b.open_ports.length - a.open_ports.length || ipKey(a.ip) - ipKey(b.ip),
    };
    return [...out].sort(cmp[sort]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, query, filterRos, sort, postureByIp]);

  const rosCounts = useMemo(() => {
    const c = { "1": 0, "2": 0, "1+2": 0, unknown: 0 };
    for (const t of targets) c[(t.ros_version ?? "unknown") as keyof typeof c]++;
    return c;
  }, [targets]);

  // Campaign summary for the top strip.
  const summary = useMemo(() => {
    let evaluated = 0, withCrit = 0;
    for (const t of targets) {
      const p = postureOf(t);
      if (p) { evaluated++; if (p.counts.critical > 0) withCrit++; }
    }
    const withRos = targets.filter((t) => t.ros_version && t.ros_version !== "unknown").length;
    return { evaluated, withCrit, withRos };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, postureByIp]);

  if (isError) return <LoadError retry={refetch}/>;
  const open = (t: Target) => { setSelectedTarget(t); navigate(`/target/${t.id}`); };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Server size={20} className="text-brand-400" />
          <h1 className="text-lg font-semibold text-gray-100">{text.targets}</h1>
          <span className="text-xs text-gray-500">({targets.length})</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search size={11} className="absolute left-2 top-2 text-gray-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={text.targetSearch}
              placeholder={text.targetSearch}
              className="pl-6 pr-2 py-1 text-xs bg-surface-800 border border-surface-600 rounded text-gray-200 focus:border-brand-500 focus:outline-none w-56"
            />
          </div>
          <div className="flex flex-wrap items-center border border-surface-600 rounded-lg overflow-hidden text-xs">
            {(["all","1","2","1+2","unknown"] as const).map((v) => {
              const label = v === "all" ? `${text.all} (${targets.length})`
                : v === "unknown" ? `? (${rosCounts.unknown})`
                : `ROS ${v} (${rosCounts[v]})`;
              const active = filterRos === v;
              return (
                <button
                  key={v}
                  type="button"
                  aria-pressed={active} onClick={() => setFilterRos(v)}
                  className={`px-2 py-1 ${active ? "bg-brand-700 text-white" : "text-gray-400 hover:text-gray-200"}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {view === "list" && (
            <div className="flex flex-wrap items-center border border-surface-600 rounded-lg overflow-hidden text-xs">
              {([["risk",text.targetRisk],["ip","IP"],["ports",text.ports]] as [SortKey, string][]).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={sort===v} onClick={() => setSort(v)}
                  className={`px-2 py-1 ${sort === v ? "bg-brand-700 text-white" : "text-gray-400 hover:text-gray-200"}`}
                  title={interpolate(text.sortTargets, { field: label })}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <SegmentedControl
            value={view}
            onChange={setView}
            options={[
              { value: "list", label: text.targetListView, icon: <LayoutGrid size={11} /> },
              { value: "topology", label: text.topology, icon: <NetworkIcon size={11} /> },
            ]}
          />
        </div>
      </div>

      {/* Campaign summary strip */}
      {targets.length > 0 && (
        <div className="flex items-center gap-4 text-[11px] text-gray-400 px-0.5">
          <span>{interpolate(targets.length === 1 ? text.targetOne : text.targetMany, { count: number.format(targets.length) })}</span>
          <span>{interpolate(text.targetRosCount, { count: number.format(summary.withRos) })}</span>
          <span>{interpolate(text.targetAssessedCount, { count: number.format(summary.evaluated) })}</span>
          <span className={summary.withCrit > 0 ? "text-red-400" : ""}>
            {interpolate(text.targetCriticalCount, { count: number.format(summary.withCrit) })}
          </span>
          {summary.evaluated < targets.length && (
            <span className="text-gray-500">{interpolate(text.targetPendingCount, { count: number.format(targets.length - summary.evaluated) })}</span>
          )}
        </div>
      )}

      {/* Topology — host graph by subnet + detail drawer */}
      {view === "topology" && !loading && filtered.length > 0 && (
        <TopologyView
          targets={filtered}
          reports={reports}
          onProfile={open}
          onAttack={(t) => { setSelectedTarget(t); navigate("/audit"); }}
        />
      )}

      {/* List view */}
      {view === "list" && (loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="bg-surface-800 border border-surface-600 rounded-lg p-3 space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-3 w-full" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <p className="text-xs text-gray-500">
          {targets.length === 0
            ? text.noActiveTargets
            : text.noTargetMatch}
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((t) => {
            const posture = postureOf(t);
            const accent = posture?.worst
              ? { critical: "border-l-red-500", high: "border-l-orange-500", medium: "border-l-yellow-500", low: "border-l-blue-500", info: "border-l-gray-500" }[posture.worst]
              : "border-l-surface-600";
            return (
            <article key={t.id}
              className={`relative min-w-0 bg-surface-800 border border-surface-600 border-l-2 ${accent} hover:border-brand-500 hover:bg-surface-700/60 rounded-xl p-4 transition-colors group`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-mono font-bold text-green-400 text-sm inline-flex items-center gap-1.5">
                  <button type="button" onClick={()=>open(t)} title={text.targetProfileHint}
                    className="after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-brand-400">
                    {t.ip}
                  </button>
                  <CopyButton value={t.ip} label={text.copyIp} className="relative p-1" size={11} />
                  {t.last_reachable === true && (
                    <span title={text.lastReachable}><Wifi size={10} className="text-green-500" /></span>
                  )}
                  {t.last_reachable === false && (
                    <span title={text.lastUnreachable}><WifiOff size={10} className="text-red-500" /></span>
                  )}
                </span>
                <div className="flex items-center gap-1.5">
                  {posture ? (
                    <span
                      className={`font-mono font-bold text-xs ${scoreColor(posture.score)}`}
                      title={`${text.graphScore} ${posture.score}/100`}
                    >
                      {posture.score}
                    </span>
                  ) : (
                    <span className="text-[10px] text-gray-500" title={text.noAssessment}>{text.notAssessedShort}</span>
                  )}
                  <ArrowRight size={12} className="text-gray-500 group-hover:text-brand-400 transition-colors" />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[10px] mb-2">
                {t.ros_version && t.ros_version !== "unknown" ? (
                  <span className={`px-1.5 py-0.5 rounded font-bold ${
                    t.ros_version === "1" ? "bg-yellow-900 text-yellow-300"
                    : t.ros_version === "2" ? "bg-blue-900 text-blue-300"
                    : "bg-purple-900 text-purple-300"
                  }`}>
                    ROS {t.ros_version}
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded bg-surface-700 text-gray-500">{text.noRos}</span>
                )}
                {t.open_ports.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-surface-700 text-gray-400">
                    {t.open_ports.length} {text.ports}
                  </span>
                )}
                {t.web_info && t.web_info.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-purple-900 text-purple-300">
                    {t.web_info.length} web
                  </span>
                )}
                {t.master_uri && (
                  <span className="px-1.5 py-0.5 rounded bg-surface-700 text-gray-400 font-mono">master</span>
                )}
                {t.extra_info?.mac_vendor && (
                  <span className="px-1.5 py-0.5 rounded bg-cyan-900 text-cyan-300" title={t.extra_info.mac}>
                    {t.extra_info.mac_vendor}
                  </span>
                )}
              </div>
              {/* Severity count (security posture) */}
              {posture && (
                <div className="flex flex-wrap items-center gap-2 text-[10px] mb-2">
                  {(["critical","high","medium","low","info"] as Severity[]).filter((s) => posture.counts[s] > 0).map((s) => (
                    <span key={s} className="inline-flex items-center gap-1 text-gray-400">
                      <span className={`w-1.5 h-1.5 rounded-full ${SEVERITY_DOT[s]}`} />
                      {posture.counts[s]} {s === "critical" ? "crit" : s === "high" ? "high" : s === "medium" ? "med" : s === "low" ? "low" : "info"}
                    </span>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-gray-400 truncate">
                {t.extra_info?.rdns || t.hostname || t.os_info?.name || "—"}
              </p>
              {t.extra_info?.mac && (
                <p className="text-[10px] text-gray-500 font-mono mt-0.5">
                  {t.extra_info.mac}
                  {t.extra_info.rtt_ms !== undefined && (
                    <span className="ml-2 text-gray-500">{t.extra_info.rtt_ms}ms</span>
                  )}
                </p>
              )}
              <div className="relative flex flex-wrap items-center justify-end gap-3 mt-2 pt-2 border-t border-surface-700 text-xs">
                <button type="button"
                  className={`flex items-center gap-0.5 cursor-pointer ${quickScan.isLaunching(t.id) ? "text-emerald-400 animate-pulse" : "text-gray-500 hover:text-emerald-400"}`}
                  onClick={(e) => { e.stopPropagation(); quickScan.run(t); }}
            title={text.quickScanTitle}
                >
            <Gauge size={10} /> {text.quickScan}
                </button>
                <button type="button"
                  className="flex items-center gap-0.5 text-gray-500 hover:text-blue-400 cursor-pointer"
                  onClick={(e) => { e.stopPropagation(); setSelectedTarget(t); navigate(`/graph/${t.id}`); }}
                >
                  <NetworkIcon size={10} /> {text.graphShort}
                </button>
                <button type="button"
                  className="flex items-center gap-0.5 text-gray-500 hover:text-red-400 cursor-pointer"
                  onClick={(e) => { e.stopPropagation(); setSelectedTarget(t); navigate("/audit"); }}
                >
                  <Swords size={10} /> {text.audits}
                </button>
              </div>
            </article>
            );
          })}
        </div>
      ))}

      {/* Empty state in topology mode */}
      {view === "topology" && !loading && filtered.length === 0 && (
        <p className="text-xs text-gray-500">
          {targets.length === 0
            ? text.noActiveTargets
            : text.noTargetMatch}
        </p>
      )}
    </div>
  );
}
