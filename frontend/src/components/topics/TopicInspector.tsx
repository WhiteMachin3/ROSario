import { useLanguage } from "../../i18n";
import { useState } from "react";
import { X, Eye, Pause, Play, Pin } from "lucide-react";
import { useTopicStream, type TopicStreamStats } from "../../hooks/useTopicStream";
import { useTargets } from "../../hooks/queries";
import { PayloadRenderer } from "./renderers";

interface Props {
  targetId: string;
  topic: string;
  messageType: string;
  onClose: () => void;
  /** "modal" = overlay centrado (default); "card" = bloque embebido en /inspect */
  mode?: "modal" | "card";
  /** If provided, show the pin button in the modal header */
  onPin?: () => void;
}

/**
 * Topic inspector shell: header + stats bar + content area.
 * The WebSocket subscription lives in `useTopicStream`, and payload rendering in
 * `renderers.tsx`. Only the modal/card chrome remains here.
 */
export default function TopicInspector({ targetId, topic, messageType, onClose, mode = "modal", onPin }: Props) {
  const { language, text } = useLanguage();
  const numbers = new Intl.NumberFormat(language);
  const stats = useTopicStream(targetId, topic, messageType);
  const [paused, setPaused] = useState(false);
  const { data: targets } = useTargets();
  const targetLabel = targets?.find((t) => t.id === targetId);

  const statusBadge: Record<TopicStreamStats["status"], string> = {
    connecting: "bg-yellow-900 text-yellow-300",
    streaming:  "bg-green-900 text-green-300 animate-pulse",
    ended:      "bg-surface-600 text-gray-400",
    error:      "bg-red-900 text-red-300",
  };

  const statusLabels = {
    connecting: text.topicConnecting,
    streaming: text.topicStreaming,
    ended: text.topicEnded,
    error: text.topicError,
  };

  const inner = (
    <div className={
      mode === "card"
        ? "bg-surface-800 border border-surface-600 rounded-xl min-w-0 flex flex-col overflow-hidden"
        : "bg-surface-800 border border-surface-600 rounded-xl w-[680px] max-w-[95vw] max-h-[90vh] flex flex-col overflow-hidden"
    }>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-surface-600 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Eye size={16} className="text-brand-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-mono text-green-400 truncate">{topic}</p>
            <p className="text-[10px] text-gray-500 font-mono truncate">
              {messageType}
              {targetLabel && (
                <span className="text-gray-500"> · {targetLabel.hostname ?? targetLabel.ip}</span>
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`text-[10px] px-1.5 py-0.5 rounded ${statusBadge[stats.status]}`}>
            {statusLabels[stats.status]}
          </span>
          <button
            onClick={() => setPaused((p) => !p)}
            disabled={stats.status === "connecting" || stats.status === "error"}
            className="text-gray-400 hover:text-gray-100 disabled:opacity-30"
            title={paused ? text.resumeRendering : text.pauseRendering}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
          </button>
          {onPin && mode === "modal" && (
            <button onClick={onPin} className="text-gray-400 hover:text-yellow-400" title={text.pinTopic}>
              <Pin size={14} />
            </button>
          )}
          <button onClick={onClose} className="text-gray-400 hover:text-gray-100" title={mode === "card" ? text.unpinTopic : text.close}>
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Stats bar */}
      <div className="flex flex-wrap items-center gap-3 px-4 py-2 border-b border-surface-700 bg-surface-900 text-[10px] text-gray-500 font-mono shrink-0">
        <span>{text.messagesShort} <span className="text-gray-200">{numbers.format(stats.count)}</span></span>
        <span>{text.sequenceShort} <span className="text-gray-200">{stats.lastSeq < 0 ? "—" : numbers.format(stats.lastSeq)}</span></span>
        <span>{text.messageRate} <span className="text-gray-200">{new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(stats.msgPerSec)} Hz</span></span>
      </div>

      {/* Content */}
      <div className={`flex-1 overflow-auto p-4 ${mode === "card" ? "min-h-[220px] max-h-[400px]" : "min-h-[260px]"}`}>
        {stats.status === "connecting" && <p className="text-xs text-gray-500">{text.subscribing}</p>}
        {stats.status === "error"      && <p className="text-xs text-red-400">{text.errorLabel}: {stats.error}</p>}
        {stats.status !== "error" && !stats.lastMessage && stats.status !== "connecting" && (
          <p className="text-xs text-gray-500">{text.emptyTopic}</p>
        )}
        {paused && stats.lastMessage && (
          <p className="text-xs text-yellow-400 italic mb-2">{text.displayPaused}</p>
        )}
        {!paused && stats.lastMessage && (
          <PayloadRenderer message={stats.lastMessage} messageType={messageType} targetId={targetId} />
        )}
      </div>
    </div>
  );

  if (mode === "card") return inner;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      {inner}
    </div>
  );
}
