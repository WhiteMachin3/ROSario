import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { payloadsApi, type PayloadCreate, type PayloadUpdate } from "../api/payloads";
import type { PayloadEntry } from "../api/types";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { localizedPayload } from "../i18n/payloads";

// ── Utilidades ─────────────────────────────────────────────────────────────────

function tryParse(json: string): { ok: boolean; value: Record<string, unknown> | null } {
  try { return { ok: true, value: JSON.parse(json) }; }
  catch { return { ok: false, value: null }; }
}

function copyToClipboard(text: string) {
  navigator.clipboard.writeText(text).catch(() => {});
}

// ── Create / edit modal ───────────────────────────────────────────────────────

function PayloadModal({
  initial,
  onSave,
  onClose,
}: {
  initial?: PayloadEntry;
  onSave: (entry: PayloadEntry) => void;
  onClose: () => void;
}) {
  const { text } = useLanguage();
  const editing = !!initial;
  const [messageType, setMessageType] = useState(initial?.message_type ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [payloadJson, setPayloadJson] = useState(
    initial ? JSON.stringify(initial.payload, null, 2) : "{}"
  );
  const [saving, setSaving] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function validateJson(v: string) {
    const { ok } = tryParse(v);
    setJsonError(ok ? null : text.payloadInvalidJson);
  }

  async function handleSave() {
    if (!messageType.trim()) { setError(text.payloadTypeRequired); return; }
    if (!name.trim()) { setError(text.payloadNameRequired); return; }
    const { ok, value } = tryParse(payloadJson);
    if (!ok || !value) { setError(text.payloadJsonInvalid); return; }

    setSaving(true);
    setError(null);
    try {
      if (editing && initial) {
        const body: PayloadUpdate = { name: name.trim(), description: description.trim(), payload: value };
        const updated = await payloadsApi.update(initial.id, body);
        onSave(updated);
      } else {
        const body: PayloadCreate = {
          message_type: messageType.trim(),
          name: name.trim(),
          description: description.trim(),
          payload: value,
        };
        const created = await payloadsApi.create(body);
        onSave(created);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : text.saveErrorGeneric);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-surface-800 border border-surface-600 rounded-lg w-full max-w-lg space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-200">
            {editing ? text.payloadEdit : text.payloadNew}
          </h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-200 p-0.5">
            <X size={15} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-xs text-gray-400">{text.rosMessageType}</label>
            <input
              value={messageType}
              onChange={e => setMessageType(e.target.value)}
              disabled={editing}
              placeholder="geometry_msgs/Twist"
              className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:border-brand-500 disabled:opacity-50"
            />
          </div>
          <div>
            <label className="text-xs text-gray-400">{text.name}</label>
            <input
              autoFocus={!editing}
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Ej. Emergency stop"
              className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-brand-500"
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
          <div>
            <label className="text-xs text-gray-400 flex items-center justify-between">
              Payload (JSON)
              {jsonError && <span className="text-red-400 text-[10px]">{jsonError}</span>}
            </label>
            <textarea
              value={payloadJson}
              onChange={e => { setPayloadJson(e.target.value); validateJson(e.target.value); }}
              rows={6}
              className={`mt-1 w-full bg-surface-900 border rounded px-2 py-1.5 text-xs font-mono focus:outline-none resize-none ${
                jsonError ? "border-red-700 focus:border-red-500" : "border-surface-600 focus:border-brand-500"
              }`}
            />
          </div>
        </div>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <div className="flex gap-2 justify-end pt-1">
          <button
            onClick={onClose}
            className="text-xs px-3 py-1.5 rounded border border-surface-500 text-gray-300 hover:border-gray-400"
          >
            {text.cancel}
          </button>
          <button
            onClick={handleSave}
            disabled={saving || !!jsonError}
            className="text-xs px-4 py-1.5 rounded bg-brand-700 hover:bg-brand-600 disabled:opacity-40 text-white"
          >
            {saving ? text.savingChanges : editing ? text.saveChanges : text.createPayload}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Payload card ─────────────────────────────────────────────────────────

function PayloadCard({
  entry,
  onEdit,
  onDelete,
}: {
  entry: PayloadEntry;
  onEdit: (e: PayloadEntry) => void;
  onDelete: (id: string) => void;
}) {
  const { text, language } = useLanguage();
  const localized = localizedPayload(entry, language);
  const [deleting, setDeleting] = useState(false);
  const [copied, setCopied] = useState(false);
  const jsonStr = JSON.stringify(entry.payload, null, 2);
  const preview = JSON.stringify(entry.payload);

  async function handleDelete() {
    setDeleting(true);
    try {
      await payloadsApi.remove(entry.id);
      onDelete(entry.id);
    } catch {
      setDeleting(false);
    }
  }

  function handleCopy() {
    copyToClipboard(jsonStr);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className={`rounded border px-3 py-2.5 flex items-start gap-3 group ${
      entry.is_builtin
        ? "bg-surface-800 border-surface-700"
        : "bg-surface-750 border-brand-900/40"
    }`}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-gray-200">{localized.name}</span>
          {entry.is_builtin && (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-surface-600 text-gray-400 border border-surface-500">
              {text.builtin}
            </span>
          )}
        </div>
        {entry.description && (
          <p className="text-[11px] text-gray-500 mt-0.5 leading-relaxed">{localized.description}</p>
        )}
        <pre className="text-[10px] text-gray-400 font-mono mt-1.5 truncate">{preview}</pre>
      </div>
      <div className="flex gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
        <button
          onClick={handleCopy}
          title={text.copyJson}
          className="p-1.5 rounded text-gray-500 hover:text-gray-200 hover:bg-surface-600 transition-colors"
        >
          {copied ? <Check size={12} className="text-green-400" /> : <Copy size={12} />}
        </button>
        {!entry.is_builtin && (
          <>
            <button
              onClick={() => onEdit(entry)}
              title={text.edit}
              className="p-1.5 rounded text-gray-500 hover:text-brand-300 hover:bg-surface-600 transition-colors"
            >
              <Pencil size={12} />
            </button>
            <button
              onClick={handleDelete}
              disabled={deleting}
              title={text.delete}
              className="p-1.5 rounded text-gray-500 hover:text-red-400 hover:bg-surface-600 disabled:opacity-40 transition-colors"
            >
              {deleting ? <span className="text-[9px]">...</span> : <Trash2 size={12} />}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ── Group by message_type ─────────────────────────────────────────────────────

function TypeGroup({
  messageType,
  entries,
  defaultOpen,
  onEdit,
  onDelete,
}: {
  messageType: string;
  entries: PayloadEntry[];
  defaultOpen: boolean;
  onEdit: (e: PayloadEntry) => void;
  onDelete: (id: string) => void;
}) {
  const { text } = useLanguage();
  const [open, setOpen] = useState(defaultOpen);
  const custom = entries.filter(e => !e.is_builtin).length;

  return (
    <div className="border border-surface-700 rounded-lg overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 px-4 py-2.5 bg-surface-800 hover:bg-surface-700 transition-colors text-left"
      >
        {open ? <ChevronDown size={13} className="text-gray-500 shrink-0" /> : <ChevronRight size={13} className="text-gray-500 shrink-0" />}
        <span className="text-sm font-mono text-gray-300 flex-1">{messageType}</span>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-600 text-gray-400">
          {entries.length}
        </span>
        {custom > 0 && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-900/60 text-brand-400 border border-brand-900">
            {interpolate(text.payloadCustomCount, { count: String(custom) })}
          </span>
        )}
      </button>
      {open && (
        <div className="p-3 space-y-2 bg-surface-900/30">
          {entries.map(e => (
            <PayloadCard key={e.id} entry={e} onEdit={onEdit} onDelete={onDelete} />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Main page ───────────────────────────────────────────────────────────

type Filter = "all" | "builtin" | "custom";

export default function PayloadsPage() {
  const { text, language } = useLanguage();
  const [entries, setEntries] = useState<PayloadEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [kindFilter, setKindFilter] = useState<Filter>("all");
  const [modal, setModal] = useState<"create" | PayloadEntry | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    payloadsApi.list()
      .then(setEntries)
      .finally(() => setLoading(false));
  }, []);

  function handleSaved(entry: PayloadEntry) {
    setEntries(prev => {
      const idx = prev.findIndex(e => e.id === entry.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = entry;
        return next;
      }
      return [...prev, entry];
    });
    setModal(null);
  }

  function handleDelete(id: string) {
    setEntries(prev => prev.filter(e => e.id !== id));
  }

  // Filtrado
  const filtered = entries.filter(e => {
    if (kindFilter === "builtin" && !e.is_builtin) return false;
    if (kindFilter === "custom" && e.is_builtin) return false;
    if (typeFilter && e.message_type !== typeFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        localizedPayload(e, language).name.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.message_type.toLowerCase().includes(q) ||
        localizedPayload(e, language).description.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        JSON.stringify(e.payload).toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Group by message_type
  const groups = filtered.reduce<Record<string, PayloadEntry[]>>((acc, e) => {
    (acc[e.message_type] ??= []).push(e);
    return acc;
  }, {});
  const sortedTypes = Object.keys(groups).sort();

  // All available types for the filter
  const allTypes = [...new Set(entries.map(e => e.message_type))].sort();

  const totalCustom = entries.filter(e => !e.is_builtin).length;
  const isFiltered = search || typeFilter || kindFilter !== "all";

  return (
    <>
      {modal && (
        <PayloadModal
          initial={modal === "create" ? undefined : modal}
          onSave={handleSaved}
          onClose={() => setModal(null)}
        />
      )}

      <div className="max-w-4xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-gray-100">{text.payloadLibrary}</h1>
            <p className="text-xs text-gray-500 mt-0.5">
              {interpolate(text.payloadSummary, { payloads: String(entries.length), custom: String(totalCustom), types: String(allTypes.length) })}
            </p>
          </div>
          <button
            onClick={() => setModal("create")}
            className="flex items-center gap-1.5 bg-brand-700 hover:bg-brand-600 text-white text-xs px-3 py-1.5 rounded transition-colors shrink-0"
          >
            <Plus size={13} />
            {text.newPayload}
          </button>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-48">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
            <input
              ref={searchRef}
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={text.searchPayloadFields}
              className="w-full bg-surface-800 border border-surface-600 rounded pl-7 pr-3 py-1.5 text-xs focus:outline-none focus:border-brand-500"
            />
            {search && (
              <button
                onClick={() => { setSearch(""); searchRef.current?.focus(); }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-200"
              >
                <X size={11} />
              </button>
            )}
          </div>

          <select
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value)}
            className="bg-surface-800 border border-surface-600 rounded px-2 py-1.5 text-xs focus:outline-none focus:border-brand-500 font-mono max-w-64"
          >
            <option value="">{text.allTypes}</option>
            {allTypes.map(t => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>

          <div className="flex rounded border border-surface-600 overflow-hidden text-xs">
            {(["all", "builtin", "custom"] as Filter[]).map(f => (
              <button
                key={f}
                onClick={() => setKindFilter(f)}
                className={`px-3 py-1.5 transition-colors ${
                  kindFilter === f
                    ? "bg-brand-700 text-white"
                    : "text-gray-400 hover:text-gray-200 hover:bg-surface-700"
                }`}
              >
                {f === "all" ? text.all : f === "builtin" ? text.builtins : text.customPayloads}
              </button>
            ))}
          </div>
        </div>

        {/* Results */}
        {loading ? (
          <p className="text-xs text-gray-500 text-center py-12">{text.loading}</p>
        ) : sortedTypes.length === 0 ? (
          <div className="text-center py-16 space-y-2">
            <p className="text-sm text-gray-400">
              {isFiltered ? text.noFilteredPayloads : text.noPayloads}
            </p>
            {isFiltered && (
              <button
                onClick={() => { setSearch(""); setTypeFilter(""); setKindFilter("all"); }}
                className="text-xs text-brand-400 hover:text-brand-300"
              >
                {text.clearFilters}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {sortedTypes.map((t, i) => (
              <TypeGroup
                key={t}
                messageType={t}
                entries={groups[t]}
                defaultOpen={i === 0 || !!typeFilter || !!search}
                onEdit={e => setModal(e)}
                onDelete={handleDelete}
              />
            ))}
            <p className="text-[10px] text-gray-600 text-right pt-1">
              {interpolate(text.payloadsShown, { count: String(filtered.length) })}
              {isFiltered && interpolate(text.payloadsTotal, { count: String(entries.length) })}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
