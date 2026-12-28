import { useDashboardFormats } from "../components/dashboard/useDashboardFormats";
import SystemHealth from "../components/dashboard/SystemHealth";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  FileText, ScanSearch, ClipboardList, ArrowUpRight, ShieldAlert, Loader2, Bug, Target as TargetIcon,
} from "lucide-react";
import { useStore } from "../store";
import { useScans, useTargets, useSessions, useReports, useAggregateFindings } from "../hooks/queries";
import { SEVERITY_BG, SEVERITY_DOT, SEVERITY_ORDER, type Severity } from "../components/ui";
import { mitreName, mitreUrl, isIcsTechnique } from "../data/mitre";

const SCORE_WEIGHTS: Record<Severity, number> = { critical: 30, high: 15, medium: 5, low: 1, info: 0 };

/** Map a security score out of 100 to its display color. */
function scoreColor(score: number): string {
  return score >= 80 ? "text-green-400"
    : score >= 60 ? "text-yellow-400"
    : score >= 30 ? "text-orange-400"
    : "text-red-400";
}

/** Format a short elapsed duration from an ISO timestamp. */
function elapsedSince(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

const severityColor: Record<string, string> = {
  critical: "text-red-400",
  high: "text-orange-400",
  medium: "text-yellow-400",
  low: "text-blue-400",
  info: "text-gray-400",
};

const statusColor: Record<string, string> = {
  pending: "text-gray-400",
  running: "text-yellow-400",
  done: "text-green-400",
  failed: "text-red-400",
};

export default function DashboardPage() {
  const { text, language } = useLanguage();
  const { formatCount, percent, countLabel } = useDashboardFormats(language);
  const sessionLabels = {
    pending: text.pendingSession, running: text.runningSession, done: text.completedSession, failed: text.failedResult,
  };
  const { data: scans = [] } = useScans();
  const { data: targets = [] } = useTargets();
  const { data: sessions = [] } = useSessions();
  const { data: reports = [] } = useReports();
  const { data: aggFindings = [] } = useAggregateFindings();
  const activeCampaign = useStore((s) => s.activeCampaign);
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const setActiveSessionId = useStore((s) => s.setActiveSessionId);
  const navigate = useNavigate();

  // Resolve the addresses shown for sessions in progress.
  const ipByTarget = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of targets) m.set(t.id, t.ip);
    return m;
  }, [targets]);

  // Use the server severity weights to summarize completed reports.
  const posture = useMemo(() => {
    const byTarget = new Map<string, Record<Severity, number>>();
    let totalCrit = 0, totalHigh = 0;
    for (const r of reports) {
      let c = byTarget.get(r.target_id);
      if (!c) { c = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }; byTarget.set(r.target_id, c); }
      for (const f of r.findings.filter((finding) => finding.annotation?.status !== "false_positive")) {
        c[f.severity as Severity]++;
        if (f.severity === "critical") totalCrit++;
        else if (f.severity === "high") totalHigh++;
      }
    }
    const scores = [...byTarget.values()].map((c) =>
      Math.max(0, 100 - SCORE_WEIGHTS.critical * c.critical - SCORE_WEIGHTS.high * c.high - SCORE_WEIGHTS.medium * c.medium - SCORE_WEIGHTS.low * c.low),
    );
    const targetsWithCrit = [...byTarget.values()].filter((c) => c.critical > 0).length;
    return {
      evaluated: byTarget.size,
      worst: scores.length ? Math.min(...scores) : null,
      avg: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
      targetsWithCrit,
      totalCrit,
      totalHigh,
    };
  }, [reports]);

  const runningSessions = useMemo(
    () => sessions.filter((s) => s.status === "running" || s.status === "pending"),
    [sessions],
  );

  const stats = [
    { icon:ScanSearch, label: text.completedScans, value: scans.length, color: "text-brand-300", to: "/scan" },
    { icon:TargetIcon, label: text.discoveredTargets, value: targets.length, color: "text-blue-400", to: "/targets" },
    { icon:ClipboardList, label: text.recordedAudits, value: sessions.length, color: "text-yellow-400", to: "/audit" },
    { icon:FileText, label: text.generatedReports, value: reports.length, color: "text-violet-300", to: "/reports" },
  ];

  const hasRunning = useMemo(
    () => sessions.some((s) => s.status === "running" || s.status === "pending"),
    [sessions],
  );

  // Ignore false positives when counting critical findings.
  const criticalFindings = useMemo(
    () => reports.flatMap((r) => r.findings.filter(
      (f) => f.severity === "critical" && f.annotation?.status !== "false_positive",
    )),
    [reports],
  );

  // Count reports at each severity for the active campaign.
  const severityDist = useMemo(() => {
    const dist: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const r of reports) dist[r.severity as Severity] = (dist[r.severity as Severity] ?? 0) + 1;
    return dist;
  }, [reports]);
  const totalReports = reports.length;

  // Count existing sessions by module and keep the five most frequent.
  const topModules = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      counts.set(s.module_name, (counts.get(s.module_name) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [sessions]);
  const maxModuleCount = topModules[0]?.[1] ?? 1;

  // Count the findings associated with each recorded MITRE ATT&CK technique.
  const mitreCoverage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of reports) {
      for (const f of r.findings) {
        if (f.annotation?.status === "false_positive") continue;
        for (const t of f.mitre_techniques ?? []) {
          counts.set(t, (counts.get(t) ?? 0) + 1);
        }
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [reports]);


  return (
    <div className="space-y-6">
      {/* Campaign summary */}
      <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="bg-brand-900/40 text-brand-400 rounded-lg p-2 shrink-0">
              <ShieldAlert size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-xl tracking-tight font-semibold text-gray-100 truncate">
                  {activeCampaign?.name ?? text.noActiveCampaign}
                </h1>
                {activeCampaign && (
                  <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-green-900/40 text-green-400">
                    {text[activeCampaign.status] ?? activeCampaign.status}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-gray-500 font-mono mt-0.5">
                {activeCampaign?.scope_cidr ? interpolate(text.scopeLabel, { scope: activeCampaign.scope_cidr }) : text.noScope}
                {" · "}{interpolate(text.targetCoverage, { evaluated: formatCount(posture.evaluated), total: formatCount(targets.length) })}
              </p>
            </div>
          </div>

          {posture.evaluated === 0 ? (
            <p className="text-xs text-gray-500">{text.noFindings}</p>
          ) : (
            <div className="flex items-center gap-5 flex-wrap">
              <div className="text-center">
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">{text.lowestScore}</p>
                <p className={`text-2xl font-bold ${scoreColor(posture.worst!)}`}>
                  {posture.worst}<span className="text-xs text-gray-500">/100</span>
                </p>
              </div>
              <div className="text-center">
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">{text.averageScore}</p>
                <p className={`text-2xl font-bold ${scoreColor(posture.avg!)}`}>{posture.avg}</p>
              </div>
              <div className="h-10 w-px bg-surface-600" />
              <div className="flex flex-col gap-1 text-xs">
                <span className="flex items-center gap-1.5 text-gray-400">
                  <span className="px-1.5 py-0.5 rounded font-bold bg-red-900 text-red-300 tabular-nums">{formatCount(posture.totalCrit)}</span> {text.criticalFindings}
                </span>
                <span className="flex items-center gap-1.5 text-gray-400">
                  <span className="px-1.5 py-0.5 rounded font-bold bg-orange-900 text-orange-300 tabular-nums">{formatCount(posture.totalHigh)}</span> {text.highFindings}
                </span>
              </div>
              <div className="text-center">
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">{text.targetsWithCritical}</p>
                <p className="text-2xl font-bold text-red-400">
                  {posture.targetsWithCrit}<span className="text-xs text-gray-500">/{posture.evaluated}</span>
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sessions in progress */}
      {runningSessions.length > 0 && (
        <div className="bg-surface-800 border border-yellow-900/50 rounded-lg p-4">
          <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
            <Loader2 size={14} className="animate-spin text-yellow-400" /> {text.activeOperations}
            <span className="text-xs text-gray-500">({runningSessions.length})</span>
          </h2>
          <div className="space-y-1">
            {runningSessions.map((s) => (
              <button
                key={s.id}
                onClick={() => { setActiveSessionId(s.id); navigate("/audit"); }}
                className="w-full text-left flex items-center gap-3 px-2 py-1.5 rounded hover:bg-surface-700 transition-colors text-xs"
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.status === "running" ? "bg-yellow-400 animate-pulse" : "bg-gray-500"}`} />
                <span className="font-mono text-brand-300 flex-1 truncate">{s.module_name}</span>
                <span className="font-mono text-green-400">{ipByTarget.get(s.target_id) ?? s.target_id.slice(0, 8)}</span>
                <span className={statusColor[s.status]}>{sessionLabels[s.status as keyof typeof sessionLabels] ?? s.status}</span>
                <span className="text-gray-500 w-10 text-right tabular-nums">{elapsedSince(s.created_at)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Overview totals */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map((s) => (
          <button
            key={s.to}
            onClick={() => navigate(s.to)}
            className="text-left bg-surface-800 border border-surface-600 rounded-xl p-4 hover:border-brand-500 hover:bg-surface-700/40 transition-colors group"
            title={s.label}
          >
            <div className="flex justify-between mb-3">
              <s.icon className={s.color} size={19}/>
              <ArrowUpRight size={16} className="text-gray-500 group-hover:text-brand-300"/>
            </div>
            <p className="text-xs font-medium text-gray-400 group-hover:text-gray-300">{s.label}</p>
            <p className={`text-3xl tabular-nums tracking-tight font-bold mt-1 ${s.color}`}>{formatCount(s.value)}</p>
          </button>
        ))}
      </div>

      <SystemHealth />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Active targets */}
        <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-gray-200">
              {text.activeTargets}
              {targets.length > 0 && <span className="ml-1.5 text-xs text-gray-500">({targets.length})</span>}
            </h2>
            {targets.length > 0 && (
              <button
                onClick={() => navigate("/targets")}
                className="text-xs text-brand-300 hover:underline"
              >
                {text.viewAll} →
              </button>
            )}
          </div>
          <div className="max-h-72 overflow-y-auto pr-1.5">
            {targets.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setSelectedTarget(t);
                  navigate("/audit");
                }}
                className="w-full flex justify-between items-center py-1.5 border-b border-surface-700 text-sm hover:bg-surface-700 px-1 rounded transition-colors"
              >
                <span className="font-mono text-green-400">{t.ip}</span>
                <span className="text-xs text-gray-500">ROS {t.ros_version ?? "?"}</span>
                <span className="text-xs text-brand-300 hover:underline">{text.audits} →</span>
              </button>
            ))}
          </div>
          {targets.length === 0 && <p className="text-xs text-gray-500">{text.noActiveTargets}</p>}
        </div>

        {/* Critical findings */}
        <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-gray-200">
              {text.criticalFindings}
              {criticalFindings.length > 0 && (
                <span className="ml-1.5 text-xs text-red-400">({criticalFindings.length})</span>
              )}
            </h2>
            {criticalFindings.length > 0 && (
              <button onClick={() => navigate("/reports")} className="text-xs text-brand-300 hover:underline">
                {text.viewAll} →
              </button>
            )}
          </div>
          <div className="max-h-72 overflow-y-auto pr-1.5">
            {criticalFindings.slice(0, 8).map((f, i) => (
              <button
                key={i}
                onClick={() => navigate("/reports")}
                className="w-full text-left py-1.5 border-b border-surface-700 hover:bg-surface-700 px-1 rounded transition-colors block"
                title={text.viewReports}
              >
                <p className={`text-xs font-semibold ${severityColor[f.severity]}`}>{f.title}</p>
                <p className="text-xs text-gray-400 truncate">{f.description}</p>
              </button>
            ))}
          </div>
          {criticalFindings.length === 0 && (
            <p className="text-xs text-gray-500">{text.noCriticalFindings}</p>
          )}
        </div>
      </div>

      {/* Grouped findings */}
      <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2">
            <Bug size={14} className="text-red-400" /> {text.topFindings}
            {aggFindings.length > 0 && <span className="text-xs text-gray-500">({countLabel(aggFindings.length, text.findingOne, text.findingMany)})</span>}
          </h2>
          {aggFindings.length > 0 && (
            <button onClick={() => navigate("/reports")} className="text-xs text-brand-300 hover:underline">
              {text.viewReports} →
            </button>
          )}
        </div>
        {aggFindings.length === 0 ? (
          <p className="text-xs text-gray-500">{text.noFindings}</p>
        ) : (
          <div className="space-y-0.5 max-h-80 overflow-y-auto pr-1.5">
            {aggFindings.slice(0, 12).map((f, i) => (
              <div key={i} className="flex items-center gap-3 py-1.5 border-b border-surface-700 text-xs">
                <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 w-16 text-center ${SEVERITY_BG[f.severity as Severity]}`}>
                  {(text[f.severity as Severity] ?? f.severity).toUpperCase()}
                </span>
                <span className="text-gray-200 flex-1 truncate" title={f.title}>{f.title}</span>
                <span className="text-gray-500 shrink-0 tabular-nums" title={countLabel(f.occurrences, text.occurrenceOne, text.occurrenceMany)}>
                  ×{f.occurrences}
                </span>
                <span
                  className="text-gray-500 shrink-0 flex items-center gap-1 tabular-nums"
                  title={interpolate(text.targetList, { count: countLabel(f.target_count, text.targetOne, text.targetMany), addresses: f.target_ips.join(", ") })}
                >
                  <TargetIcon size={10} /> {f.target_count}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Report metrics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
          <h2 className="text-sm font-semibold mb-3 text-gray-200">
            {text.severityDistribution} <span className="text-gray-500 font-normal">({countLabel(totalReports, text.reportOne, text.reportMany)})</span>
          </h2>
          {totalReports === 0 ? (
            <p className="text-xs text-gray-500">{text.emptyReports}</p>
          ) : (
            <>
              {/* Stacked severity bar */}
              <div className="flex h-3 w-full rounded overflow-hidden bg-surface-700" role="img" aria-label={text.severityChart}>
                {[...SEVERITY_ORDER].reverse().map((s) => {
                  const v = severityDist[s] ?? 0;
                  if (!v) return null;
                  const pct = (v / totalReports) * 100;
                  return (
                    <div
                      key={s}
                      className={SEVERITY_DOT[s]}
                      style={{ width: `${pct}%` }}
                      title={`${text[s]} · ${formatCount(v)} (${percent.format(pct / 100)})`}
                    />
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2 mt-3">
                {[...SEVERITY_ORDER].reverse().map((s) => {
                  const v = severityDist[s] ?? 0;
                  return (
                    <span
                      key={s}
                      className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${SEVERITY_BG[s]} ${v === 0 ? "opacity-40" : ""}`}
                    >
                      {formatCount(v)} {text[s]}
                    </span>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
          <h2 className="text-sm font-semibold mb-3 text-gray-200">
            {text.moduleFrequency} <span className="text-gray-500 font-normal">(top 5)</span>
          </h2>
          {topModules.length === 0 ? (
            <p className="text-xs text-gray-500">{text.noRecentSessions}</p>
          ) : (
            <div className="space-y-1.5">
              {topModules.map(([name, count]) => (
                <div key={name} className="flex items-center gap-3 text-xs">
                  <span className="font-mono text-brand-400 w-44 truncate" title={name}>{name}</span>
                  <div className="flex-1 h-1.5 bg-surface-700 rounded overflow-hidden">
                    <div
                      className="h-full bg-brand-500"
                      style={{ width: `${(count / maxModuleCount) * 100}%` }}
                    />
                  </div>
                  <span className="text-gray-400 w-8 text-right tabular-nums">{count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* MITRE ATT&CK coverage */}
      <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-200">
            {text.coverageMitre}{" "}
            <span className="text-gray-500 font-normal">({countLabel(mitreCoverage.length, text.techniqueOne, text.techniqueMany)})</span>
          </h2>
          <div className="flex items-center gap-3 text-[10px] text-gray-500">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-sm bg-blue-900/60 border border-blue-700" /> Enterprise
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-sm bg-purple-900/60 border border-purple-700" /> ICS
            </span>
          </div>
        </div>
        {mitreCoverage.length === 0 ? (
          <p className="text-xs text-gray-500">
            {text.noTechniques}
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {mitreCoverage.map(([id, count]) => (
              <a
                key={id}
                href={mitreUrl(id)}
                target="_blank"
                rel="noopener noreferrer"
                title={`${mitreName(id)} · ${countLabel(count, text.mappedFindingOne, text.mappedFindingMany)}`}
                className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold hover:underline ${
                  isIcsTechnique(id)
                    ? "bg-purple-900/60 text-purple-300"
                    : "bg-blue-900/60 text-blue-300"
                }`}
              >
                {id}
                <span className="text-[9px] opacity-70 tabular-nums">×{count}</span>
              </a>
            ))}
          </div>
        )}
      </div>

      {/* Recent sessions */}
      <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2">
            {text.recentSessions}
            {hasRunning && <span className="text-xs text-yellow-400 animate-pulse">● {text.workInProgress}</span>}
          </h2>
          <button
            onClick={() => navigate("/audit")}
            className="text-xs text-brand-300 hover:underline"
          >
            {text.viewAll} →
          </button>
        </div>
        {sessions.length === 0 && (
          <p className="text-xs text-gray-500">{text.noRecentSessions}</p>
        )}
        <div className="space-y-1">
          {sessions.slice(0, 5).map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setActiveSessionId(s.id);
                navigate("/audit");
              }}
              className="w-full text-left flex items-center gap-3 px-2 py-2 rounded hover:bg-surface-700 transition-colors text-xs"
            >
              <span className="font-mono text-gray-300 flex-1 truncate">{s.module_name}</span>
              <span className={statusColor[s.status]}>{sessionLabels[s.status as keyof typeof sessionLabels] ?? s.status}</span>
              {s.report && (
                <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${SEVERITY_BG[s.report.severity as Severity]}`}>
                  {(text[s.report.severity as Severity] ?? s.report.severity).toUpperCase()}
                </span>
              )}
              <span className="text-gray-500 text-[10px]">
                {new Date(s.created_at).toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" })}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
