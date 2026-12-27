import { useLanguage } from "../../i18n";
import { CheckCircle2, XCircle, Info, X } from "lucide-react";
import { useStore } from "../../store";

const ICONS = {
  success: <CheckCircle2 size={14} className="text-green-400 shrink-0" />,
  error:   <XCircle size={14} className="text-red-400 shrink-0" />,
  info:    <Info size={14} className="text-brand-400 shrink-0" />,
};

const TONE_BORDER = {
  success: "border-l-green-500",
  error:   "border-l-red-500",
  info:    "border-l-brand-500",
};

export default function Toasts() {
  const { text } = useLanguage();
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);

  if (!toasts.length) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="fixed bottom-10 right-4 z-50 flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`
            pointer-events-auto bg-surface-800 border border-surface-600 ${TONE_BORDER[t.tone]}
            border-l-4 rounded shadow-lg pl-3 pr-2 py-2 text-xs text-gray-200
            flex items-start gap-2 max-w-sm animate-in slide-in-from-right
          `}
        >
          {ICONS[t.tone]}
          <span className="flex-1 leading-snug">{t.message}</span>
          <button
            onClick={() => dismiss(t.id)}
            aria-label={text.dismiss}
            className="text-gray-500 hover:text-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded p-0.5 shrink-0"
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
