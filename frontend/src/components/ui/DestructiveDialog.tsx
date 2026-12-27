import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { useLanguage } from "../../i18n";

interface Props {
  title: ReactNode;
  children: ReactNode;
  confirmText: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function DestructiveDialog({ title, children, confirmText, busy, onCancel, onConfirm }: Props) {
  const { text } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="w-[calc(100%-2rem)] max-w-md bg-surface-800 border border-red-900 rounded-lg p-6 space-y-4 backdrop:bg-black/60"
    >
      <div className="flex items-start gap-3">
        <div className="bg-red-900/40 text-red-400 rounded-full p-2 shrink-0">
          <Trash2 size={18} aria-hidden />
        </div>
        <div className="min-w-0 flex-1 break-words">
          <h2 id={titleId} className="text-sm font-semibold text-gray-100">{title}</h2>
          <div id={descriptionId} className="text-xs text-gray-400 mt-1.5 leading-relaxed">{children}</div>
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button" disabled={busy} onClick={onCancel}
          className="text-xs text-gray-400 hover:text-gray-200 px-3 py-1.5 rounded disabled:opacity-50"
        >
          {text.cancel}
        </button>
        <button
          type="button" disabled={busy} onClick={onConfirm}
          className="bg-red-700 hover:bg-red-600 disabled:opacity-50 text-white text-xs font-semibold px-4 py-1.5 rounded"
        >
          {busy ? text.deleting : confirmText}
        </button>
      </div>
    </dialog>
  );
}
