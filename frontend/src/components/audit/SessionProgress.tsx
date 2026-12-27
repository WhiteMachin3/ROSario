import { useStore } from "../../store";
import { useLanguage } from "../../i18n";

interface Props {
  sessionId: string | null;
  /** Whether the session is running. Hide the bar otherwise. */
  running: boolean;
}

/**
 * Progress bar for the current module. Renders the latest value published
 * via the worker’s `LogEmitter.progress()` (channel `rosario:logs:{sid}`, payload
 * `{_kind:"progress", fraction, stage}`). If the module does not emit progress,
 * nothing is displayed — modules without progress instrumentation continue to show only
 * the "● in progress" badge.
 */
export default function SessionProgress({ sessionId, running }: Props) {
  const { text } = useLanguage();
  const progress = useStore((s) => (sessionId ? s.progressBySession[sessionId] : null));
  if (!sessionId || !running || !progress) return null;

  const pct = Math.round((progress.fraction ?? 0) * 100);
  const bar =
    pct >= 90 ? "bg-green-500" :
    pct >= 60 ? "bg-brand-500" :
    pct >= 30 ? "bg-yellow-500" : "bg-orange-500";

  return (
    <div
      className="space-y-1"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={progress.stage || text.progressModule}
    >
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-gray-400 truncate">{progress.stage || text.loading}</span>
        <span className="font-mono text-gray-300 tabular-nums">{pct}%</span>
      </div>
      <div className="h-1 w-full bg-surface-700 rounded overflow-hidden">
        <div
          className={`h-full ${bar} transition-[width] duration-300`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
