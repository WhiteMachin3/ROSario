import { useEffect, useRef } from "react";
import { useSessions } from "../../hooks/queries";
import { useStore } from "../../store";
import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";

const BASE_TITLE = "ROSario";

/**
 * Global audit completion watcher. Lives in App (not the
 * Attacks page) so it can notify the user from any view:
 *  - Polls sessions while any are in progress (the only global session poller;
 *    the Attacks page only reads from the store).
 *  - Shows a toast when a session moves from running/pending to done/failed.
 *  - If the tab is unfocused, flashes the document title until
 *    the user returns, making it visible from another tab.
 */
export default function AuditNotifier() {
  const { text } = useLanguage();
  // Session refetching (including the interval while jobs are in progress)
  // The shared query handles polling; this component only observes transitions.
  const { data: sessions = [] } = useSessions();
  const pushToast = useStore((s) => s.pushToast);

  const prevStatus = useRef<Record<string, string>>({});
  const flashTimer = useRef<number | undefined>(undefined);

  function startTitleFlash(msg: string) {
    if (!document.hidden) return;
    window.clearInterval(flashTimer.current);
    let on = true;
    flashTimer.current = window.setInterval(() => {
      document.title = on ? `[${text.newNotification}] ${msg}` : BASE_TITLE;
      on = !on;
    }, 1000);
  }

  // Restore the title when the tab becomes active again.
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) {
        window.clearInterval(flashTimer.current);
        document.title = BASE_TITLE;
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(flashTimer.current);
    };
  }, []);

  // Detect transitions to a terminal state.
  useEffect(() => {
    const prev = prevStatus.current;
    for (const s of sessions) {
      const before = prev[s.id];
      const wasActive = before === "running" || before === "pending";
      const nowDone = s.status === "done" || s.status === "failed";
      if (before !== undefined && wasActive && nowDone) {
        if (s.status === "done" && s.report?.success === true) {
          const sev = s.report?.severity ? ` · ${s.report.severity.toUpperCase()}` : "";
          const summary = s.report.summary ? `: ${s.report.summary}` : "";
          pushToast({ message: interpolate(text.moduleCompleted, { module: s.module_name, severity: sev, summary }).slice(0, 220), tone: "success" });
          startTitleFlash(`${s.module_name} ${text.completed}`);
        } else if (s.status === "done") {
          const detail = s.report?.error_message || s.report?.summary || text.workerNoSuccessfulReport;
          pushToast({ message: `${s.module_name}: ${detail}`.slice(0, 220), tone: "error" });
          startTitleFlash(interpolate(text.moduleCompletedReview, { module: s.module_name }));
        } else {
          pushToast({ message: interpolate(text.moduleFailed, { module: s.module_name, detail: s.report?.error_message ? `: ${s.report.error_message}` : "" }).slice(0, 220), tone: "error" });
          startTitleFlash(interpolate(text.moduleFailed, { module: s.module_name, detail: "" }));
        }
      }
    }
    // Update the snapshot of known states.
    const next: Record<string, string> = {};
    for (const s of sessions) next[s.id] = s.status;
    prevStatus.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, text]);

  return null;
}
