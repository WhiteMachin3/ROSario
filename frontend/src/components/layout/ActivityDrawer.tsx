import { useQuery } from "@tanstack/react-query";
import { interpolate } from "../../i18n/catalog";
import { useLanguage } from "../../i18n";
import { readPreference, savePreference } from "../../preferences";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ChevronUp, X, Search, Pause, Play, Copy, Maximize2, Minimize2, ExternalLink } from "lucide-react";
import { useStore } from "../../store";
import { useActivityLog } from "../../hooks/useActivityLog";
import { reportsApi } from "../../api/reports";
import type { ActivityEntry, AuditReport } from "../../api/types";
import { SeverityBadge } from "../ui";
import type { Severity } from "../../components/ui/severity";

type Source = "scan" | "audit" | "worker" | "system";
type Filter = "all" | Source;

const STORAGE_KEY_FILTER = "rosario.activity.filter";
const STORAGE_KEY_HEIGHT = "rosario.activity.height";

const LEVEL_COLOR: Record<ActivityEntry["level"], string> = {
  info:    "text-gray-300",
  warning: "text-yellow-400",
  error:   "text-red-400",
  success: "text-green-400",
};

const LEVEL_BORDER: Record<ActivityEntry["level"], string> = {
  info:    "border-l-transparent",
  warning: "border-l-yellow-500",
  error:   "border-l-red-500",
  success: "border-l-green-500",
};

const LEVEL_PREFIX: Record<ActivityEntry["level"], string> = {
  info:    "INFO",
  warning: "WARN",
  error:   "ERR!",
  success: " OK ",
};

// Highlight findings by severity and operational messages by log level.
const SEVERITY_COLOR: Record<Severity, string> = {
  critical: "text-red-400",
  high:     "text-orange-400",
  medium:   "text-yellow-400",
  low:      "text-blue-400",
  info:     "text-gray-300",
};

const SEVERITY_BORDER: Record<Severity, string> = {
  critical: "border-l-red-500",
  high:     "border-l-orange-500",
  medium:   "border-l-yellow-500",
  low:      "border-l-blue-500",
  info:     "border-l-transparent",
};

const SEVERITY_PREFIX: Record<Severity, string> = {
  critical: "CRIT",
  high:     "HIGH",
  medium:   " MED",
  low:      " LOW",
  info:     "INFO",
};

function entryColor(e: ActivityEntry): string {
  return e.severity ? SEVERITY_COLOR[e.severity] : LEVEL_COLOR[e.level];
}
function entryBorder(e: ActivityEntry): string {
  return e.severity ? SEVERITY_BORDER[e.severity] : LEVEL_BORDER[e.level];
}
function entryPrefix(e: ActivityEntry): string {
  return e.severity ? SEVERITY_PREFIX[e.severity] : LEVEL_PREFIX[e.level];
}

// Extract the module prefix for display as a separate badge.
const MODULE_PREFIX_RE = /^\[([a-zA-Z0-9_]+)\]\s*/;
function splitModulePrefix(message: string): { module: string | null; rest: string } {
  const m = message.match(MODULE_PREFIX_RE);
  return m ? { module: m[1], rest: message.slice(m[0].length) } : { module: null, rest: message };
}

const SOURCE_BADGE: Record<Filter, string> = {
  all:    "bg-surface-600 text-gray-300",
  scan:   "bg-blue-900/60 text-blue-300",
  audit:  "bg-purple-900/60 text-purple-300",
  worker: "bg-cyan-900/60 text-cyan-300",
  system: "bg-emerald-900/60 text-emerald-300",
};

// Choose the destination for each event source.
const sourceRoute = (source: string, sourceId: string): string | null => {
  if (!sourceId) return null;
  if (source === "scan")  return "/scan";       // The page lists scans.
  if (source === "audit") return "/audit";      // Audit rows expand in place when a report is available.
  if (source === "system") return "/campaigns"; // System events usually refer to campaigns.
  return null;
};

type HeightMode = "compact" | "large" | "full";
const HEIGHTS: Record<HeightMode, string> = {
  compact: "h-52",     // About 13 rows by default.
  large:   "h-96",     // About 24 rows.
  // The full-height view uses the available flex space.
  full:    "h-full",
};

// Reserve room for the header and the default-password banner.
const RESERVED_HEADER_SPACE = "6rem";

export default function ActivityDrawer() {
  const { text, language } = useLanguage();
  useActivityLog();
  const sources: Record<Source, string> = { scan: text.scan, audit: text.audit, worker: text.worker, system: text.system };
  const sourceName = (source: string) => {
    const label = sources[source as Source];
    return typeof label === "string" ? label : source;
  };

  const logs = useStore((s) => s.activityLogs);
  const clearActivity = useStore((s) => s.clearActivity);
  const setActiveSessionId = useStore((s) => s.setActiveSessionId);
  const pushToast = useStore((s) => s.pushToast);
  const navigate = useNavigate();

  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<Filter>(() => {
    if (typeof window === "undefined") return "all";
    return (readPreference(STORAGE_KEY_FILTER) as Filter) || "all";
  });
  const [search, setSearch] = useState("");
  const [paused, setPaused] = useState(false);
  const [heightMode, setHeightMode] = useState<HeightMode>(() => {
    if (typeof window === "undefined") return "compact";
    return (readPreference(STORAGE_KEY_HEIGHT) as HeightMode) || "compact";
  });
  const received = useStore((s) => s.activityCount);
  const [seen, setSeen] = useState(0);
  const unread = Math.max(0, received - seen);
  const [expandedSession, setExpandedSession] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: ["reports", "preview", expandedSession],
    queryFn: () => reportsApi.bySession(expandedSession!),
    enabled: expanded && !!expandedSession,
    staleTime: 30_000,
    gcTime: 60_000,
    retry: false,
  });
  const bottomRef = useRef<HTMLDivElement>(null);

  function togglePanel() {
    if (expanded) setSeen(received);
    setExpanded(!expanded);
  }

  useEffect(() => { savePreference(STORAGE_KEY_FILTER, filter); }, [filter]);
  useEffect(() => { savePreference(STORAGE_KEY_HEIGHT, heightMode); }, [heightMode]);

  const counts = useMemo(() => {
    const totals = { all: logs.length, scan: 0, audit: 0, worker: 0, system: 0 };
    if (expanded) {
      for (const entry of logs) totals[entry.source]++;
    }
    return totals;
  }, [logs, expanded]);

  const filtered = useMemo(() => {
    if (!expanded) return [];
    if (filter === "all" && !search.trim()) return logs;
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (filter !== "all" && l.source !== filter) return false;
      if (!q) return true;
      return (
        l.message.toLowerCase().includes(q) ||
        l.source.toLowerCase().includes(q) ||
        (l.source_id ?? "").toLowerCase().startsWith(q)
      );
    });
  }, [logs, filter, search, expanded]);

  // Follow new entries while automatic scrolling is enabled.
  useEffect(() => {
    if (expanded && !paused) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [filtered, expanded, paused]);

  // Highlight the matching text within the event message.
  const renderMessage = (msg: string, q: string) => {
    if (!q) return msg;
    const idx = msg.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) return msg;
    return (
      <>
        {msg.slice(0, idx)}
        <mark className="bg-yellow-500/30 text-yellow-100 px-0.5 rounded">
          {msg.slice(idx, idx + q.length)}
        </mark>
        {msg.slice(idx + q.length)}
      </>
    );
  };

  const handleEntryClick = (entry: ActivityEntry) => {
    if (entry.source === "audit" && entry.source_id) {
      const sid = entry.source_id;
      setExpandedSession((cur) => (cur === sid ? null : sid));
      return;
    }
    const route = sourceRoute(entry.source, entry.source_id);
    if (!route) return;
    navigate(route);
  };

  const goToFullReport = (report: AuditReport) => {
    setActiveSessionId(report.session_id);
    navigate(`/reports?report=${report.id}`);
  };

  const handleCopyAll = async () => {
    const lines = filtered.map((e) =>
      `${e.timestamp.slice(11, 19)} [${e.source.toUpperCase()}] [${entryPrefix(e)}] ${e.message}`
    ).join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      pushToast({ message: filtered.length === 1 ? text.lineCopied : interpolate(text.linesCopied, { count: filtered.length.toLocaleString(language) }), tone: "success" });
    } catch {
      pushToast({ message: text.copyError, tone: "error" });
    }
  };

  const last = logs[logs.length - 1];

  return (
    // The full panel must leave space for the header even when its toolbar wraps.
    <div
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-surface-600 bg-surface-900 font-mono text-xs select-none flex flex-col"
      style={{ maxHeight: `calc(100vh - ${RESERVED_HEADER_SPACE})`, boxShadow: "0 -2px 12px rgba(0,0,0,0.5)" }}
    >
      {/* Let the toolbar wrap on narrow screens. */}
      <div
        className="shrink-0 flex items-center gap-2 px-3 py-1 min-h-7 flex-wrap cursor-pointer hover:bg-surface-800 transition-colors"
        onClick={togglePanel}
      >
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(event) => { event.stopPropagation(); togglePanel(); }}
          className="text-gray-400 uppercase tracking-widest text-[10px] focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          {text.activity}
        </button>

        {/* Total event count */}
        <span className="text-gray-600 text-[10px]">{logs.length}</span>

        {unread > 0 && !expanded && (
          <span className="bg-brand-500 text-white text-[10px] px-1.5 rounded-full font-bold">
            {unread > 99 ? "99+" : unread}
          </span>
        )}

        {/* Paused indicator */}
        {expanded && paused && (
          <span className="text-yellow-500 text-[9px] uppercase font-bold animate-pulse">
            {text.paused}
          </span>
        )}

        {/* Latest event in the collapsed panel */}
        {!expanded && last && (
          <span className={`flex-1 truncate ${entryColor(last)}`}>
            <span className="text-gray-600 mr-1">{last.timestamp.slice(11, 19)}</span>
            [{sourceName(last.source).toLocaleUpperCase(language)}]&nbsp;
            {last.message}
          </span>
        )}

        {/* Place controls on their own row on narrow screens. */}
        <div className={`flex items-center gap-2 flex-wrap ml-auto ${expanded ? "w-full sm:w-auto" : ""}`}>
          {expanded && (
            <>
              {/* Search */}
              <div className="relative" onClick={(e) => e.stopPropagation()}>
                <Search size={10} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={text.search}
                  aria-label={text.searchActivity}
                  className="bg-surface-800 border border-surface-700 rounded pl-5 pr-1.5 py-0.5 text-[10px] w-24 sm:w-32 focus:outline-none focus:border-brand-500"
                />
              </div>

              {/* Filters */}
              {(["all", "scan", "audit", "worker", "system"] as Filter[]).map((f) => {
                const count = counts[f];
                return (
                  <button
                    key={f}
                    onClick={(e) => { e.stopPropagation(); setFilter(f); }}
                    disabled={count === 0 && f !== "all"}
                    className={`px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wide whitespace-nowrap transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                      filter === f
                        ? SOURCE_BADGE[f] + " ring-1 ring-inset ring-white/20"
                        : "text-gray-500 hover:text-gray-300"
                    }`}
                    aria-pressed={filter === f}
                  >
                    {text[f]} <span className="opacity-60">{count.toLocaleString(language)}</span>
                  </button>
                );
              })}

              {/* Pause / Play */}
              <button
                onClick={(e) => { e.stopPropagation(); setPaused((v) => !v); }}
                aria-label={paused ? text.resume : text.pause}
                title={paused ? text.resume : text.pause}
                className="text-gray-500 hover:text-gray-300 transition-colors"
              >
                {paused ? <Play size={11} /> : <Pause size={11} />}
              </button>

              {/* Copy to clipboard */}
              <button
                onClick={(e) => { e.stopPropagation(); handleCopyAll(); }}
                aria-label={text.copyVisible}
                title={text.copyVisible}
                className="text-gray-500 hover:text-gray-300 transition-colors"
              >
                <Copy size={11} />
              </button>

              {/* Panel height */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setHeightMode((m) => m === "compact" ? "large" : m === "large" ? "full" : "compact");
                }}
                aria-label={text.panelHeight}
                title={interpolate(text.heightHint, { height: text[heightMode] })}
                className="text-gray-500 hover:text-gray-300 transition-colors"
              >
                {heightMode === "full" ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
              </button>

              {/* Clear */}
              <button
                onClick={(e) => { e.stopPropagation(); clearActivity(); setSearch(""); }}
                aria-label={text.clearActivity}
                title={text.clearActivity}
                className="text-gray-600 hover:text-gray-400 transition-colors"
              >
                <X size={12} />
              </button>
            </>
          )}
          {expanded ? (
            <ChevronDown size={14} className="text-gray-500" />
          ) : (
            <ChevronUp size={14} className="text-gray-500" />
          )}
        </div>
      </div>

      {/* Full height uses the space left below the toolbar. */}
      {expanded && (
        <div className={
          heightMode === "full"
            ? "flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-0.5"
            : `${HEIGHTS[heightMode]} overflow-y-auto px-3 py-2 space-y-0.5`
        }>
          {filtered.length === 0 && (
            <p className="text-gray-600 text-[11px]">
              {logs.length === 0
                ? text.emptyActivity
                : search
                  ? interpolate(text.activityMiss, { query: search })
                  : interpolate(text.emptyFilter, { filter: text[filter] ?? filter })}
            </p>
          )}
          {filtered.map((entry, i) => {
            const isAudit = entry.source === "audit" && !!entry.source_id;
            const route = sourceRoute(entry.source, entry.source_id);
            const clickable = isAudit || !!route;
            const { module, rest } = splitModulePrefix(entry.message);
            const isExpanded = isAudit && expandedSession === entry.source_id;
            const cached = isExpanded ? preview.data : undefined;
            return (
              <div key={i}>
                <div
                  onClick={() => clickable && handleEntryClick(entry)}
                  className={`flex gap-2 leading-5 px-1 py-px rounded border-l-2 ${entryBorder(entry)} ${
                    clickable ? "cursor-pointer hover:bg-surface-800" : ""
                  } ${isExpanded ? "bg-surface-800" : ""}`}
                  title={isAudit ? text.viewReport : clickable ? interpolate(text.goToSource, { source: sourceName(entry.source) }) : entry.source_id}
                >
                  <span className="text-gray-600 shrink-0">{entry.timestamp.slice(11, 19)}</span>
                  {module && (
                    <span className="shrink-0 text-[10px] px-1 rounded bg-surface-700 text-gray-300 font-mono" title={text.module}>
                      {module}
                    </span>
                  )}
                  <span
                    className={`shrink-0 text-[10px] px-1 rounded ${SOURCE_BADGE[entry.source as Filter] ?? SOURCE_BADGE.all}`}
                  >
                    {sourceName(entry.source).toLocaleUpperCase(language)}
                  </span>
                  <span className={`shrink-0 ${entryColor(entry)}`}>
                    [{entryPrefix(entry)}]
                  </span>
                  <span className="text-gray-200 break-all">
                    {renderMessage(rest, search)}
                  </span>
                  {isAudit && (
                    <ChevronDown
                      size={11}
                      className={`shrink-0 ml-auto text-gray-500 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                    />
                  )}
                </div>
                {isExpanded && (
                  <div
                    className="ml-4 mr-1 my-1 p-2 rounded border border-surface-600 bg-surface-800/60"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {preview.isError ? (
                      <button className="text-red-300 underline" onClick={() => preview.refetch()}>{text.refresh}</button>
                    ) : cached === undefined ? (
                      <p className="text-[11px] text-gray-500">{text.loadingReport}</p>
                    ) : cached === null ? (
                      <p className="text-[11px] text-gray-500">{text.noSessionReport}</p>
                    ) : (
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <SeverityBadge severity={cached.severity as Severity} />
                          {cached.module_name && (
                            <span className="text-[11px] font-mono text-brand-400">{cached.module_name}</span>
                          )}
                          {cached.target_ip && (
                            <span className="text-[11px] font-mono text-green-700">→ {cached.target_ip}</span>
                          )}
                        </div>
                        <p className="text-[11px] text-gray-300">{cached.summary}</p>
                        <button
                          onClick={() => goToFullReport(cached)}
                          className="inline-flex items-center gap-1 text-[10px] text-brand-400 hover:underline mt-1"
                        >
                          <ExternalLink size={10} /> {text.fullReport}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
      )}
    </div>
  );
}
