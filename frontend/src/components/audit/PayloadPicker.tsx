import { useEffect, useRef, useState } from "react";
import { X, Trash2 } from "lucide-react";
import { payloadsApi } from "../../api/payloads";
import type { PayloadEntry } from "../../api/types";
import { useLanguage } from "../../i18n";
import { localizedPayload } from "../../i18n/payloads";

interface Props {
  messageType: string;
  currentPayload: string;
  onLoad: (payload: Record<string, unknown>) => void;
}

// ── Save dialog ────────────────────────────────────────────────────────────────

function SaveDialog({
  messageType,
  payloadJson,
  onSaved,
  onCancel,
}: {
  messageType: string;
  payloadJson: string;
  onSaved: (entry: PayloadEntry) => void;
  onCancel: () => void;
}) {
  const { text } = useLanguage();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    if (!name.trim()) { setError(text.payloadNameRequired); return; }
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(payloadJson);
    } catch {
      setError(text.payloadJsonInvalid);
      return;
    }
    setSaving(true);
    try {
      const entry = await payloadsApi.create({
        message_type: messageType,
        name: name.trim(),
        description: description.trim(),
        payload,
      });
      onSaved(entry);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : text.saveErrorGeneric);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="bg-surface-800 border border-surface-600 rounded-lg p-5 w-full max-w-sm space-y-3">
        <h3 className="text-sm font-semibold text-gray-200">{text.payloadLibrarySave}</h3>
        <div>
          <label className="text-xs text-gray-400">{text.name}</label>
          <input
            autoFocus
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => e.key === "Enter" && handleSave()}
            placeholder="Ej. Spin 360°"
            className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:border-brand-500"
          />
        </div>
        <div>
          <label className="text-xs text-gray-400">{text.description} {text.optional}</label>
          <input
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder=""
            className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-brand-500"
          />
        </div>
        <div className="bg-surface-900 rounded px-2 py-1.5 text-[10px] font-mono text-gray-400 max-h-20 overflow-auto">
          {payloadJson}
        </div>
        {error && <p className="text-xs text-red-400">{error}</p>}
        <div className="flex gap-2 justify-end pt-1">
          <button
            onClick={onCancel}
            className="text-xs px-3 py-1.5 rounded border border-surface-500 text-gray-300 hover:border-gray-400"
          >
            {text.cancel}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="text-xs px-3 py-1.5 rounded bg-brand-700 hover:bg-brand-600 disabled:opacity-40 text-white"
          >
            {saving ? text.savingChanges : text.save}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Library manager modal ──────────────────────────────────────────────────────

function LibraryModal({
  messageType,
  entries,
  onDelete,
  onLoad,
  onClose,
}: {
  messageType: string;
  entries: PayloadEntry[];
  onDelete: (id: string) => void;
  onLoad: (entry: PayloadEntry) => void;
  onClose: () => void;
}) {
  const { text, language } = useLanguage();
  const [deleting, setDeleting] = useState<string | null>(null);

  async function handleDelete(id: string) {
    setDeleting(id);
    try {
      await payloadsApi.remove(id);
      onDelete(id);
    } finally {
      setDeleting(null);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="bg-surface-800 border border-surface-600 rounded-lg w-full max-w-lg flex flex-col max-h-[80vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-surface-700">
          <div>
            <h3 className="text-sm font-semibold text-gray-200">{text.payloadLibrary}</h3>
            <p className="text-[10px] text-gray-500 font-mono mt-0.5">{messageType}</p>
          </div>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-200 text-sm px-1"
            aria-label={text.close}
          ><X size={14} /></button>
        </div>
        <div className="overflow-y-auto flex-1 divide-y divide-surface-700">
          {entries.length === 0 && (
            <p className="text-xs text-gray-500 p-4 text-center">
              {text.payloadForTypeEmpty}
            </p>
          )}
          {entries.map(entry => (
            <div key={entry.id} className="px-4 py-3 flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-gray-200 font-medium">{localizedPayload(entry, language).name}</span>
                  {entry.is_builtin && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-surface-700 text-gray-500 border border-surface-600">
                      {text.builtin}
                    </span>
                  )}
                </div>
                {entry.description && (
                  <p className="text-[10px] text-gray-500 mt-0.5">{localizedPayload(entry, language).description}</p>
                )}
                <pre className="text-[9px] text-gray-500 font-mono mt-1 truncate">
                  {JSON.stringify(entry.payload)}
                </pre>
              </div>
              <div className="flex gap-1 shrink-0">
                <button
                  onClick={() => { onLoad(entry); onClose(); }}
                  className="text-xs px-2 py-1 rounded bg-brand-900/50 hover:bg-brand-700 text-brand-300 border border-brand-800 transition-colors"
                >
                  {text.load}
                </button>
                {!entry.is_builtin && (
                  <button
                    onClick={() => handleDelete(entry.id)}
                    disabled={deleting === entry.id}
                    className="text-xs px-2 py-1 rounded border border-surface-600 text-gray-500 hover:text-red-400 hover:border-red-900 disabled:opacity-40 transition-colors"
                  >
                    {deleting === entry.id ? "..." : <Trash2 size={12} />}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <div className="px-4 py-3 border-t border-surface-700">
          <button
            onClick={onClose}
            className="text-xs text-gray-400 hover:text-gray-200"
          >
            {text.close}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function PayloadPicker({ messageType, currentPayload, onLoad }: Props) {
  const { text } = useLanguage();
  const [entries, setEntries] = useState<PayloadEntry[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [showSave, setShowSave] = useState(false);
  const lastType = useRef<string>("");

  useEffect(() => {
    if (!messageType || messageType === lastType.current) return;
    lastType.current = messageType;
    payloadsApi.list(messageType).then(setEntries).catch(() => {});
  }, [messageType]);

  if (!messageType) return null;

  function handleSaved(entry: PayloadEntry) {
    setEntries(prev => [...prev, entry]);
    setShowSave(false);
  }

  function handleDelete(id: string) {
    setEntries(prev => prev.filter(e => e.id !== id));
  }

  function handleLoad(entry: PayloadEntry) {
    onLoad(entry.payload);
  }

  return (
    <>
      {showSave && (
        <SaveDialog
          messageType={messageType}
          payloadJson={currentPayload}
          onSaved={handleSaved}
          onCancel={() => setShowSave(false)}
        />
      )}
      {showLibrary && (
        <LibraryModal
          messageType={messageType}
          entries={entries}
          onDelete={handleDelete}
          onLoad={handleLoad}
          onClose={() => setShowLibrary(false)}
        />
      )}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] text-gray-500">{text.payloadLibrary}:</span>
        <button
          type="button"
          onClick={() => setShowLibrary(true)}
          className="text-[10px] px-2 py-0.5 rounded border border-surface-600 text-gray-400 hover:text-gray-200 hover:border-surface-400 transition-colors"
        >
          {entries.length > 0 ? `${entries.length} payloads ↗` : text.viewLibrary}
        </button>
        <button
          type="button"
          onClick={() => setShowSave(true)}
          className="text-[10px] px-2 py-0.5 rounded border border-surface-600 text-gray-400 hover:text-brand-300 hover:border-brand-700 transition-colors"
        >
          + {text.saveCurrent}
        </button>
      </div>
    </>
  );
}
