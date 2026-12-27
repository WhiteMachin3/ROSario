import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { useEffect, useRef, useState } from "react";
import { useStore } from "../../store";
import { useSessions } from "../../hooks/queries";
import { useWebSocket } from "../../hooks/useWebSocket";
import type { LogEntry } from "../../api/types";

const levelColor: Record<LogEntry["level"], string> = {
  info: "text-gray-300",
  warning: "text-yellow-400",
  error: "text-red-400",
  success: "text-green-400",
};

const levelPrefix: Record<LogEntry["level"], string> = {
  info: "[INFO]",
  warning: "[WARN]",
  error: "[ERR!]",
  success: "[OK  ]",
};

interface Props {
  sessionId: string | null;
}

// Maximum lines rendered at once: the store keeps up to 2,000 per session, but
// rendering 2,000 <div>s without windowing can be noticeable in very verbose sessions
// (publication loops can log every iteration). Render only the most recent tail
// while the store retains the full history (up to the cap).
const MAX_RENDERED_LOGS = 500;

export default function LiveLogPanel({ sessionId }: Props) {
  const { language, text } = useLanguage();
  useWebSocket(sessionId);
  const allLogs = useStore((s) => (sessionId ? (s.logsBySession[sessionId] ?? []) : []));
  const logs = allLogs.length > MAX_RENDERED_LOGS ? allLogs.slice(-MAX_RENDERED_LOGS) : allLogs;
  const truncated = allLogs.length - logs.length;
  const { data: sessions = [] } = useSessions();
  const session = sessions.find((x) => x.id === sessionId) ?? null;
  const containerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);

  // Detect whether the user scrolled up: if >24px from the bottom, pause auto-scroll.
  function handleScroll() {
    const el = containerRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    setAutoScroll(atBottom);
  }

  useEffect(() => {
    if (autoScroll) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs.length, autoScroll]);

  const isDone = session?.status === "done";
  const isFailed = session?.status === "failed";

  return (
    <div className="bg-surface-900 border border-surface-600 rounded-lg overflow-hidden">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="h-64 overflow-y-auto p-3 font-mono text-xs"
      >
        {!sessionId && (
          <p className="text-gray-600">{text.liveLogSelect}</p>
        )}
        {truncated > 0 && (
          <p className="text-gray-600 italic">{interpolate(truncated === 1 ? text.logOmittedOne : text.logOmittedMany, { count: new Intl.NumberFormat(language).format(truncated) })}</p>
        )}
        {logs.map((entry, i) => (
          <div key={i} className="leading-5">
            <span className="text-gray-600">{entry.timestamp.slice(11, 19)} </span>
            <span className={levelColor[entry.level]}>{levelPrefix[entry.level]} </span>
            <span className="text-gray-200">{entry.message}</span>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {sessionId && (isDone || isFailed) && (
        <div
          className={`px-3 py-1.5 text-xs font-semibold border-t ${
            isDone
              ? "border-green-900 bg-green-950 text-green-400"
              : "border-red-900 bg-red-950 text-red-400"
          }`}
        >
          {isDone
            ? (session?.report ? interpolate(text.logFinishedSeverity, { severity: text[session.report.severity] }) : text.completedSession)
            : text.logFailed}
        </div>
      )}
    </div>
  );
}
