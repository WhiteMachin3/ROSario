import { useId, useRef } from "react";
import { ShieldCheck } from "lucide-react";
import { useLanguage } from "../../i18n";

export default function SafetyGuide({ compact = false }: { compact?: boolean }) {
  const { text } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        title={text.guide}
        aria-label={text.guide}
        onClick={() => {
          if (!dialog.current) return;
          dialog.current.showModal();
          dialog.current.scrollTop = 0;
        }}
        className="inline-flex items-center gap-1 text-xs text-brand-300 hover:underline p-1"
      >
        <ShieldCheck size={16} aria-hidden />
        {!compact && text.guide}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="w-[min(90vw,28rem)] bg-surface-800 text-gray-200 rounded-xl p-5 backdrop:bg-black/70 text-sm text-left space-y-4 max-h-[85vh] overflow-y-auto"
      >
        <div className="sticky top-0 flex items-center justify-between gap-2 bg-surface-800 pb-2">
          <h2 id={titleId} className="font-semibold">{text.guide}</h2>
          <button type="button" className="rounded border border-surface-500 px-3 py-1" onClick={() => dialog.current?.close()}>
            {text.close}
          </button>
        </div>
        <p>{text.permission}</p>
        <h3 className="font-semibold">{text.physicalSafety}</h3>
        <p className="text-yellow-300">{text.risk}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
          {[text.level0, text.level1, text.level2, text.level3].map((description, level) => (
            <div className="contents" key={level}>
              <dt className="font-bold">N{level}</dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
        <h3 className="font-semibold">{text.accountAccess}</h3>
        <p>{text.accountHelp}</p>
        <h3 className="font-semibold">{text.dataPrivacy}</h3>
        <p>{text.privacy}</p>
        <p>{text.webhookPrivacy}</p>
        <p>{text.storageHelp}</p>
      </dialog>
    </>
  );
}
