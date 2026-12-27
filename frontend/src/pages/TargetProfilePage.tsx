import { useLanguage } from "../i18n";
import { interpolate, type Language } from "../i18n/catalog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  ArrowLeft, Server, Network, Globe, Shield, ShieldAlert,
  Zap, Gauge, Layers, RefreshCw, Swords, Activity, Wifi, WifiOff, HelpCircle, Eye, EyeOff,
} from "lucide-react";
import { reportsApi } from "../api/reports";
import { api } from "../api/client";
import { targetsApi, type SeverityMap } from "../api/targets";
import { useStore } from "../store";
import { useQuickScan } from "../hooks/useQuickScan";
import type { Target, AuditReport } from "../api/types";
import { Card, SeverityBadge, Badge, Button, SEVERITY_BG, type Severity } from "../components/ui";
import TargetInfoPanel from "../components/scan/TargetInfoPanel";

function elapsedSince(iso: string, language: Language): string | null {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return null;
  const relative = new Intl.RelativeTimeFormat(language, { style: "short" });
  if (seconds < 60) return relative.format(-seconds, "second");
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86400) return relative.format(-Math.floor(seconds / 3600), "hour");
  return relative.format(-Math.floor(seconds / 86400), "day");
}

interface ReconDeepResult {
  target_id: string;
  ros_version: string;
  launched: { id: string; module: string }[];
  skipped: { module: string; reason: string }[];
  count: number;
}

export default function TargetProfilePage() {
  const { language, text } = useLanguage();
  const { targetId } = useParams();
  const navigate = useNavigate();
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const pushToast = useStore((s) => s.pushToast);
  const resetKey = useStore((s) => s.resetKey);

  const [target, setTarget] = useState<Target | null>(null);
  const [reports, setReports] = useState<AuditReport[]>([]);
  const [severity, setSeverity] = useState<SeverityMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [checkingLiveness, setCheckingLiveness] = useState(false);
  const [togglingWatch, setTogglingWatch] = useState(false);
  const quickScan = useQuickScan();

  // Avoid overwriting fresh data with a stale response: two overlapping reload()
  // calls (e.g. delayed scheduleReload() after launching recon + a click
  // manual refresh or quick targetId change) can resolve in
  // the reverse order from which they were started. Only the latest reload() may
  // call setState; discard older responses that arrive later.
  const reloadSeq = useRef(0);
  const reload = useCallback(async () => {
    if (!targetId) return;
    const seq = ++reloadSeq.current;
    setLoading(true);
    try {
      const [t, sev, r] = await Promise.all([
        targetsApi.get(targetId),
        targetsApi.severityMap(targetId).catch(() => null),
        reportsApi.byTarget(targetId),
      ]);
      if (seq !== reloadSeq.current) return;
      setTarget(t);
      setSeverity(sev);
      setReports(r);
    } finally {
      if (seq === reloadSeq.current) setLoading(false);
    }
  }, [targetId]);

  useEffect(() => { reload(); }, [reload, resetKey]);

  // Deferred reloads after starting reconnaissance (to give the first
  // module completes). Without cancelling on unmount, `reload()` (which calls
  // setState) could run after leaving the page. Store the timers here and
  // cancel all of them during cleanup.
  const pendingReloadTimers = useRef<number[]>([]);
  useEffect(() => {
    return () => {
      // Ref holding timer IDs, not a DOM node: read
      // read `.current` as it is AT UNMOUNT time (all
      // the timers scheduled so far), not a frozen copy from when the
      // timers scheduled after the effect mounted); copying it earlier would
      // defeat the purpose by missing timers scheduled later.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      pendingReloadTimers.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);
  const scheduleReload = useCallback((delayMs = 3000) => {
    const id = window.setTimeout(reload, delayMs);
    pendingReloadTimers.current.push(id);
  }, [reload]);

  const stats = useMemo(() => {
    const g = target?.graph_json;
    return {
      nodes:    g?.nodes?.length ?? 0,
      topics:   g?.topics?.length ?? 0,
      services: g?.services?.length ?? 0,
      actions:  g?.actions?.length ?? 0,
      reports:  reports.length,
    };
  }, [target, reports]);

  const reportsBySeverity = useMemo(() => {
    const acc: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    for (const r of reports) acc[r.severity as Severity] = (acc[r.severity as Severity] ?? 0) + 1;
    return acc;
  }, [reports]);

  const handleReconDeep = async () => {
    if (!targetId) return;
    setLaunching(true);
    try {
      const res = await api.post<ReconDeepResult>(`/api/v1/targets/${targetId}/recon-deep`)
        .then((r) => r.data);
      pushToast({
        message: interpolate(text.deepReconStarted, {
          count: new Intl.NumberFormat(language).format(res.count),
          skipped: res.skipped.length ? interpolate(text.skippedModules, { count: new Intl.NumberFormat(language).format(res.skipped.length) }) : "",
        }),
        tone: "success",
      });
      scheduleReload();
    } catch (err) {
      pushToast({ message: text.deepReconFailed, tone: "error" });
      console.error(err);
    } finally {
      setLaunching(false);
    }
  };

  const handleCheckLiveness = async () => {
    if (!targetId) return;
    setCheckingLiveness(true);
    try {
      const res = await targetsApi.checkLiveness(targetId);
      pushToast({
        message: res.reachable
          ? interpolate(text.targetResponds, { target: target?.ip ?? "", latency: res.rtt_ms != null ? interpolate(text.targetLatency, { value: new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(res.rtt_ms) }) : "" })
          : interpolate(text.targetNotResponding, { target: target?.ip ?? "" }),
        tone: res.reachable ? "success" : "error",
      });
      reload();
    } catch (err) {
      pushToast({ message: text.targetCheckFailed, tone: "error" });
      console.error(err);
    } finally {
      setCheckingLiveness(false);
    }
  };

  const handleToggleWatch = async () => {
    if (!targetId || !target) return;
    setTogglingWatch(true);
    const next = !target.watch_enabled;
    try {
      await targetsApi.setWatch(targetId, next);
      pushToast({
        message: next ? text.watchEnabled : text.watchDisabled,
        tone: "success",
      });
      reload();
    } catch (err) {
      // Axios already displays the HTTP detail (e.g. the watch target limit).
      console.error(err);
    } finally {
      setTogglingWatch(false);
    }
  };

  if (loading && !target) {
    return <div className="text-sm text-gray-500">{text.targetLoading}</div>;
  }
  if (!target) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-gray-500">{text.targetNotFound}</p>
        <Button onClick={() => navigate("/scan")} variant="secondary" size="sm">{text.backToScanResults}</Button>
      </div>
    );
  }

  const totalReports = reports.length;
  const lastSeen = target.last_seen_at ? elapsedSince(target.last_seen_at, language) : null;
  const sevOrder: Severity[] = ["critical", "high", "medium", "low", "info"];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="xs" onClick={() => navigate(-1)} icon={<ArrowLeft size={11} />}>
            {text.navigateBack}
          </Button>
          <Server size={20} className="text-brand-400" />
          <div>
            <h1 className="text-xl font-mono font-semibold text-green-400">{target.ip}</h1>
            <p className="text-xs text-gray-500">
              {target.hostname || text.noHostname}
              {target.ros_version && target.ros_version !== "unknown" && (
                <> · <span className="text-cyan-400">ROS {target.ros_version}</span></>
              )}
              {target.master_uri && <> · <span className="font-mono text-purple-400">{target.master_uri}</span></>}
              {target.os_info?.name && <> · {target.os_info.name}</>}
              {severity?.overall && (
                <> · <SeverityBadge severity={severity.overall} /></>
              )}
            </p>
            <p className="text-[11px] mt-0.5 flex items-center gap-1">
              {target.last_reachable === true ? (
                <span className="flex items-center gap-1 text-green-400" title={text.lastReachable}>
                  <Wifi size={11} /> <span>{text.targetReachable}</span>
                </span>
              ) : target.last_reachable === false ? (
                <span className="flex items-center gap-1 text-red-400" title={text.lastUnreachable}>
                  <WifiOff size={11} /> <span>{text.targetUnreachable}</span>
                </span>
              ) : (
                <span className="flex items-center gap-1 text-gray-600" title={text.targetUptimeUnknown}>
                  <HelpCircle size={11} /> <span>{text.targetUnchecked}</span>
                </span>
              )}
              {lastSeen && (
                <span className="text-gray-600">· {interpolate(text.targetSeen, { time: lastSeen })}</span>
              )}
              <button
                type="button"
                onClick={handleCheckLiveness}
                disabled={checkingLiveness}
                className="text-gray-500 hover:text-brand-400 underline decoration-dotted ml-1 disabled:opacity-50"
              >
                {checkingLiveness ? text.targetChecking : text.checkNow}
              </button>
              <button
                type="button"
                onClick={handleToggleWatch}
                disabled={togglingWatch}
                title={target.watch_enabled ? text.stopWatchingTarget : text.watchTarget}
                className={`flex items-center gap-1 ml-1 underline decoration-dotted disabled:opacity-50 ${
                  target.watch_enabled ? "text-cyan-400 hover:text-cyan-300" : "text-gray-500 hover:text-brand-400"
                }`}
              >
                {target.watch_enabled ? <Eye size={11} /> : <EyeOff size={11} />}
                <span>{target.watch_enabled ? text.watchingTarget : text.watch}</span>
              </button>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={reload} icon={<RefreshCw size={11} className={loading ? "animate-spin" : ""} />}>
            {text.refresh}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => { quickScan.run(target); scheduleReload(); }}
            loading={quickScan.isLaunching(target.id)}
            icon={<Gauge size={11} />}
            title={text.quickReconHint}
          >
            {text.quickScan}
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleReconDeep}
            disabled={launching}
            icon={<Zap size={11} />}
            title={text.fullReconHint}
          >
            {launching ? text.launching : text.deepRecon}
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => { setSelectedTarget(target); navigate("/audit"); }}
            icon={<Swords size={11} />}
          >
            {text.attack}
          </Button>
        </div>
      </div>

      {/* Stats row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {[
          { label: text.graphNodes,     value: stats.nodes,    icon: <Network size={14} />,  color: "text-brand-400" },
          { label: text.graphTopics,   value: stats.topics,   icon: <Activity size={14} />, color: "text-yellow-400" },
          { label: text.graphServices, value: stats.services, icon: <Layers size={14} />,   color: "text-orange-400" },
          { label: text.graphActions,   value: stats.actions,  icon: <Zap size={14} />,      color: "text-pink-400" },
          { label: text.reports,   value: stats.reports,  icon: <Shield size={14} />,   color: "text-red-400" },
        ].map((s) => (
          <Card key={s.label} padding="p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-gray-500 uppercase tracking-wider mb-1">
              <span className={s.color}>{s.icon}</span> {s.label}
            </div>
            <p className={`text-2xl font-mono font-bold ${s.color}`}>{s.value}</p>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Network / nmap info */}
        <Card>
          <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
            <Globe size={14} /> {text.networkDetails}
          </h2>
          <TargetInfoPanel target={target} compact />
        </Card>

        {/* Severity breakdown + recent reports */}
        <Card>
          <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
            <ShieldAlert size={14} /> {text.findingsBySeverity}
          </h2>
          {totalReports === 0 ? (
            <p className="text-xs text-gray-500">{text.emptyReports}</p>
          ) : (
            <>
              {/* Stacked bar */}
              <div className="flex h-3 w-full rounded overflow-hidden bg-surface-700 mb-2">
                {sevOrder.map((s) => {
                  const v = reportsBySeverity[s];
                  if (!v) return null;
                  const pct = (v / totalReports) * 100;
                  return (
                    <div
                      key={s}
                      className={SEVERITY_BG[s].split(" ")[0].replace("bg-", "bg-").replace("-900", "-500")}
                      style={{ width: `${pct}%` }}
                      title={`${s}: ${v}`}
                    />
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-1.5 mb-3">
                {sevOrder.map((s) => reportsBySeverity[s] > 0 && (
                  <span
                    key={s}
                    className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${SEVERITY_BG[s]}`}
                  >
                    {reportsBySeverity[s]} {s}
                  </span>
                ))}
              </div>

              <h3 className="text-[10px] text-gray-500 uppercase tracking-wider mb-1.5">{text.recentReports}</h3>
              <div className="space-y-1 max-h-44 overflow-y-auto text-xs">
                {reports.slice(0, 8).map((r) => (
                  <button
                    key={r.id}
                    onClick={() => navigate(`/reports?target=${target.id}`)}
                    className="w-full text-left flex items-center gap-2 hover:bg-surface-700 p-1 rounded focus:outline-none focus:ring-1 focus:ring-brand-500/60"
                  >
                    <SeverityBadge severity={r.severity as Severity} />
                    <span className="font-mono text-brand-400 shrink-0">{r.module_name}</span>
                    <span className="text-gray-400 truncate">{r.summary}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </Card>
      </div>

      {/* Severity overlay per graph element */}
      {severity && (Object.keys(severity.topics).length > 0 || Object.keys(severity.services).length > 0 || Object.keys(severity.nodes).length > 0) && (
        <Card>
          <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
            <Layers size={14} /> {text.affectedGraphEntities}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            {[
              { label: text.graphTopics,   map: severity.topics },
              { label: text.graphServices, map: severity.services },
              { label: text.graphNodes,     map: severity.nodes },
            ].map(({ label, map }) => (
              <div key={label}>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider mb-1.5">
                  {label} <span className="text-gray-600">({Object.keys(map).length})</span>
                </p>
                <div className="space-y-1 max-h-48 overflow-y-auto">
                  {Object.entries(map).slice(0, 12).map(([name, sev]) => (
                    <div key={name} className="flex items-center gap-1.5">
                      <SeverityBadge severity={sev as Severity} />
                      <span className="font-mono text-gray-300 truncate">{name}</span>
                    </div>
                  ))}
                  {Object.keys(map).length === 0 && (
                    <p className="text-gray-600 italic">{text.none}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => navigate(`/graph/${target.id}`)}
              icon={<Network size={11} />}
            >
              {text.viewFullGraph}
            </Button>
          </div>
        </Card>
      )}

      {/* Banner inferior */}
      <div className="bg-brand-950/30 border border-brand-900 rounded p-3 text-xs text-gray-400">
        <p className="flex items-center gap-2">
          <Badge tone="brand">tip</Badge>
          <span>{text.deepReconTip}</span>
        </p>
      </div>
    </div>
  );
}
