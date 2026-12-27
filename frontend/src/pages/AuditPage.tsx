import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Swords } from "lucide-react";
import { EmptyState } from "../components/ui";
import { auditsApi } from "../api/audits";
import { useStore } from "../store";
import { useTargets, useSessions, useServerCache, upsertSessionCache } from "../hooks/queries";
import AuditLauncher from "../components/audit/AuditLauncher";
import SessionProgress from "../components/audit/SessionProgress";
import LiveLogPanel from "../components/logs/LiveLogPanel";
import TargetInfoPanel from "../components/scan/TargetInfoPanel";
import type { Target } from "../api/types";
import { useLanguage } from "../i18n";

const statusColor: Record<string, string> = {
  pending: "text-gray-400",
  running: "text-yellow-400",
  done: "text-green-400",
  failed: "text-red-400",
};

const severityBadge: Record<string, string> = {
  critical: "bg-red-900 text-red-300",
  high: "bg-orange-900 text-orange-300",
  medium: "bg-yellow-900 text-yellow-300",
  low: "bg-blue-900 text-blue-300",
  info: "bg-surface-600 text-gray-400",
};

export default function AuditPage() {
  const { text } = useLanguage();
  const { data: targets = [] } = useTargets();
  const { data: sessions = [] } = useSessions();
  const qc = useServerCache();
  const selectedTarget = useStore((s) => s.selectedTarget);
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const navigate = useNavigate();
  const activeSessionId = useStore((s) => s.activeSessionId);
  const setActiveSessionId = useStore((s) => s.setActiveSessionId);
  const clearProgress = useStore((s) => s.clearProgress);

  // Keep Zustand's selected target synchronized with the refreshed target
  // query; refreshing the query alone leaves AuditLauncher holding the old
  // graph_json object.
  useEffect(() => {
    if (!selectedTarget) return;
    const freshTarget = targets.find((t) => t.id === selectedTarget.id);
    if (freshTarget && freshTarget !== selectedTarget) setSelectedTarget(freshTarget);
  }, [targets, selectedTarget, setSelectedTarget]);

  const hasRunning = useMemo(
    () => sessions.some((s) => s.status === "running" || s.status === "pending"),
    [sessions]
  );

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  // When the active session stops running, discard the last
  // progress value. No more events arrive after the WebSocket closes, and leaving
  // 100% (or the last value) stuck in the UI is confusing.
  useEffect(() => {
    if (activeSession && activeSession.status !== "running" && activeSessionId) {
      clearProgress(activeSessionId);
    }
    // Deliberately depend only on `.status`, not the whole `activeSession`
    // object: only that field matters here, and using the whole object
    // would rerun the effect on unrelated updates (e.g. the
    // report arriving).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession?.status, activeSessionId, clearProgress]);

  // Target/session refetching is managed by TanStack Query (useSessions
  // refreshes while jobs are running and pauses in the background).

  async function handleCancel() {
    if (!activeSessionId) return;
    await auditsApi.cancel(activeSessionId);
    const updated = await auditsApi.get(activeSessionId);
    upsertSessionCache(qc, updated);
  }

  const [expandedTargetId, setExpandedTargetId] = useState<string | null>(null);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 h-full">
      {/* Left panel: target selection + detailed information.
          Without lg:, the details panel (MAC, Master URI...) was compressed to
          ~1/3 of an already narrow mobile viewport, splitting text letter by
          letter — with grid-cols-1, this panel takes the full width. */}
      <div className="lg:col-span-1 bg-surface-800 border border-surface-600 rounded-lg p-4 flex flex-col gap-3 overflow-y-auto">
        <h2 className="text-sm font-semibold text-gray-200">{text.targetsAvailable}</h2>
        {targets.length === 0 && (
          <p className="text-xs text-gray-500">{text.noTargetsRunScan}</p>
        )}
        <div className="space-y-1">
          {targets.map((t: Target) => {
            const isSelected = selectedTarget?.id === t.id;
            const isExpanded = expandedTargetId === t.id;
            return (
              <div key={t.id} className={`rounded border transition-colors ${isSelected ? "border-brand-500 bg-surface-700" : "border-surface-600"}`}>
                <button
                  onClick={() => {
                    setSelectedTarget(t);
                    setExpandedTargetId(isExpanded ? null : t.id);
                  }}
                  className="w-full text-left px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-green-400">{t.ip}</span>
                    <div className="flex items-center gap-1.5">
                      {t.ros_version && t.ros_version !== "unknown" && (
                        <span className={`px-1 py-0.5 rounded text-[10px] ${
                          t.ros_version === "1" ? "bg-yellow-900 text-yellow-300"
                          : t.ros_version === "2" ? "bg-blue-900 text-blue-300"
                          : "bg-purple-900 text-purple-300"
                        }`}>
                          ROS {t.ros_version}
                        </span>
                      )}
                      {t.web_info && t.web_info.length > 0 && (
                        <span className="px-1 py-0.5 rounded text-[10px] bg-purple-900 text-purple-300">WEB</span>
                      )}
                      <span className={`text-[10px] text-gray-500 transition-transform ${isExpanded ? "rotate-180" : ""}`}>▼</span>
                    </div>
                  </div>
                  <p className="text-gray-500 mt-0.5">
                    {t.os_info?.name ? t.os_info.name.split(" ").slice(0, 3).join(" ") : (t.hostname ?? text.hostnameUnknown)}
                    {t.open_ports.length > 0 && <span className="ml-1 text-gray-600">· {text.portCount.replace("{count}", String(t.open_ports.length))}</span>}
                  </p>
                </button>
                {isExpanded && (
                  <div className="px-3 pb-3 border-t border-surface-600 mt-1 pt-2 space-y-2">
                    <TargetInfoPanel target={t} compact />
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setSelectedTarget(t); navigate(`/target/${t.id}`); }}
                      className="text-[10px] text-emerald-400 hover:underline flex items-center gap-1"
                    >
                      → {text.viewTargetProfile}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Selected target info panel */}
        {selectedTarget && !expandedTargetId && (
          <div className="border-t border-surface-600 pt-3">
            <h3 className="text-[10px] text-gray-500 uppercase tracking-wider font-semibold mb-2">
              {text.targetSelected}
            </h3>
            <TargetInfoPanel target={selectedTarget} />
          </div>
        )}
      </div>

      {/* Center panel: launcher + logs */}
      <div className="lg:col-span-2 space-y-4">
        {selectedTarget ? (
          <AuditLauncher target={selectedTarget} />
        ) : (
          <div className="bg-surface-800 border border-surface-600 rounded-lg">
            <EmptyState
              icon={<Swords size={22} />}
              title={text.selectTarget}
              description={text.selectTargetHelp}
            />
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-3">
              <h3 className="text-xs text-gray-400 font-semibold">{text.liveLog}</h3>
              {activeSession && (
                <span className="text-xs font-mono text-gray-500">
                  {activeSession.module_name} · {activeSessionId!.slice(0, 8)}
                </span>
              )}
              {activeSession?.status === "done" && activeSession.report && (
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${activeSession.report.success ? severityBadge[activeSession.report.severity] : "bg-red-900 text-red-300"}`}>
                  {activeSession.report.success ? text.statusDone.toUpperCase() : text.statusFailed.toUpperCase()} · {activeSession.report.severity.toUpperCase()}
                </span>
              )}
              {activeSession?.status === "failed" && (
                <span className="text-[10px] px-1.5 py-0.5 rounded font-bold bg-red-900 text-red-300">
                  {text.statusFailed.toUpperCase()}
                </span>
              )}
            </div>
            {activeSession?.status === "running" && (
              <button
                onClick={handleCancel}
                className="text-xs text-red-400 hover:text-red-300 border border-red-900 hover:border-red-700 px-2 py-0.5 rounded transition-colors"
              >
                {text.stop}
              </button>
            )}
          </div>
          <SessionProgress
            sessionId={activeSessionId}
            running={activeSession?.status === "running"}
          />
          <LiveLogPanel sessionId={activeSessionId} />
        </div>

        {activeSession && (activeSession.status === "done" || activeSession.status === "failed") && (
          <section className={`rounded-lg border p-3 ${activeSession.report?.success ? "border-surface-600 bg-surface-800" : "border-red-900 bg-red-950/30"}`}>
            <h3 className={`text-xs font-semibold ${activeSession.report?.success ? "text-gray-200" : "text-red-300"}`}>
              {text.result}: {activeSession.module_name} · {activeSession.report?.success ? text.executionComplete : text.executionFailed}
            </h3>
            <p className="text-xs text-gray-300 mt-1">
              {activeSession.report?.summary || activeSession.report?.error_message || text.workerNoReport}
            </p>
            {activeSession.report?.error_message && activeSession.report.summary !== activeSession.report.error_message && (
              <p className="text-[11px] text-red-300 mt-1">{text.errorLabel}: {activeSession.report.error_message}</p>
            )}
            {!!activeSession.report?.findings?.length && (
              <ul className="mt-2 space-y-1">
                {activeSession.report.findings.slice(0, 4).map((finding, i) => (
                  <li key={`${finding.title}-${i}`} className="text-[11px] text-gray-400">
                    <span className="text-gray-200">{finding.title}:</span> {finding.description}
                    {finding.evidence && <span className="block font-mono text-[10px] text-gray-500 break-all">{finding.evidence}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Recent sessions list */}
        <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-gray-200">{text.recentSessions}</h2>
            {hasRunning && (
              <span className="text-xs text-yellow-400 animate-pulse">● {text.inProgress}</span>
            )}
          </div>
          <div className="space-y-1 max-h-48 overflow-y-auto">
            {sessions.slice(0, 15).map((s) => {
              const executionFailed = s.status === "failed" || (s.status === "done" && s.report?.success === false);
              return (
              <button
                key={s.id}
                onClick={() => setActiveSessionId(s.id)}
                className={`w-full text-left flex items-center gap-2 px-2 py-1.5 rounded text-xs transition-colors ${
                  activeSessionId === s.id ? "bg-surface-700" : "hover:bg-surface-700"
                }`}
              >
                <span className="font-mono text-gray-300 flex-1 truncate">{s.module_name}</span>
                <span className={`${executionFailed ? "text-red-400" : statusColor[s.status]} w-14 text-right`}>
                  {executionFailed ? text.statusFailed.toLowerCase()
                    : s.status === "done" ? text.statusDone.toLowerCase()
                    : s.status === "running" ? text.statusRunning.toLowerCase()
                    : text.statusPending.toLowerCase()}
                </span>
                {s.report && (
                  <span className={`text-[9px] px-1 py-0.5 rounded font-bold ${executionFailed ? "bg-red-900 text-red-300" : severityBadge[s.report.severity]}`}>
                    {s.report.severity.toUpperCase()}
                  </span>
                )}
                <span className="text-gray-600 font-mono w-16 text-right">{s.id.slice(0, 6)}</span>
              </button>
              );
            })}
            {sessions.length === 0 && (
              <p className="text-xs text-gray-500">{text.noSessionsYet}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
