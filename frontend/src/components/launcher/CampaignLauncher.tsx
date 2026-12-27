import { SEVERITY_BG } from "../ui/severity";
import { useCampaigns } from "../../hooks/useCampaigns";
import DeleteCampaignDialog from "../ui/DeleteCampaignDialog";
import { useLanguage, LanguageSelector } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Shield, Layers, Plus, Check, ArrowRight, Loader2, Trash2, BookOpen } from "lucide-react";
import { campaignsApi } from "../../api/campaigns";
import { useStore } from "../../store";
import type { Campaign } from "../../api/types";

const statusColor: Record<string, string> = {
  active: "text-green-400",
  closed: "text-yellow-600",
  archived: "text-gray-600",
};

export default function CampaignLauncher() {
  const { text, language } = useLanguage();
  const dismissLauncher = useStore((s) => s.dismissLauncher);
  const setActiveCampaign = useStore((s) => s.setActiveCampaign);
  const bumpResetKey = useStore((s) => s.bumpResetKey);

  const { campaigns, loading, failed, refresh } = useCampaigns();
  const [busy, setBusy] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newForm, setNewForm] = useState({ name: "", description: "", scope_cidr: "" });
  const [confirmDelete, setConfirmDelete] = useState<Campaign | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function selectCampaign(c: Campaign) {
    setBusy(c.id);
    try {
      const updated = c.is_active ? c : await campaignsApi.activate(c.id);
      setActiveCampaign(updated);
      bumpResetKey();
      dismissLauncher();
    } catch (e) {
      console.error("[launcher] activate", e);
      setBusy(null);
    }
  }

  async function performDelete(c: Campaign) {
    setDeletingId(c.id);
    try {
      await campaignsApi.delete(c.id);
      // Reload the list because the active session may have changed.
      await refresh();
      setConfirmDelete(null);
    } catch (e) {
      console.error("[launcher] delete", e);
    } finally {
      setDeletingId(null);
    }
  }

  async function createAndStart() {
    const name = newForm.name.trim();
    if (!name) return;
    setBusy("__new__");
    try {
      const c = await campaignsApi.create({
        name,
        description: newForm.description.trim() || undefined,
        scope_cidr: newForm.scope_cidr.trim() || undefined,
      });
      setActiveCampaign(c);
      bumpResetKey();
      dismissLauncher();
    } catch (e) {
      console.error("[launcher] create", e);
      setBusy(null);
    }
  }

  // Sort: active campaigns first, then by status, then by descending date.
  const sorted = [...campaigns].sort((a, b) => {
    if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
    if (a.status !== b.status) {
      const order = { active: 0, closed: 1, archived: 2 } as Record<string, number>;
      return (order[a.status] ?? 9) - (order[b.status] ?? 9);
    }
    return b.created_at.localeCompare(a.created_at);
  });

  return (
    <div className="fixed inset-0 z-[100] bg-surface-900 overflow-y-auto flex p-4">
      <div className="m-auto w-full max-w-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <Shield className="text-brand-500" size={32} />
          <div>
            <h1 className="text-2xl font-bold tracking-wider text-brand-500">ROSario</h1>
            <p className="text-xs text-gray-500 mt-0.5">{text.platform}</p>
          </div>
          <LanguageSelector />
          <Link
            to="/docs"
            className="ml-auto inline-flex items-center gap-1.5 text-xs text-gray-300 hover:text-white bg-surface-800 hover:bg-surface-700 border border-surface-600 rounded px-3 py-2 transition-colors"
            title={text.openDocs}
          >
            <BookOpen size={14} className="text-brand-400" /> {text.documentation}
          </Link>
        </div>

        <div className="bg-surface-800 border border-surface-600 rounded-lg shadow-2xl">
          <div className="px-5 py-4 border-b border-surface-600 flex items-center gap-2">
            <Layers size={14} className="text-brand-500" />
            <h2 className="text-sm font-semibold text-gray-200">
              {text.selectSession}
            </h2>
          </div>

          {/* List of sessions */}
          <div className="max-h-[420px] overflow-y-auto">
            {loading && (
              <div className="px-5 py-12 text-center text-gray-500 text-xs flex items-center justify-center gap-2">
                <Loader2 size={14} className="animate-spin" />
                {text.loadingSessions}
              </div>
            )}

            {failed && (
              <p role="alert" className="text-sm text-red-300">
                {text.sessionsLoadError} <button className="underline" onClick={() => refresh()}>{text.refresh}</button>
              </p>
            )}
            {!loading && !failed && sorted.length === 0 && (
              <div className="px-5 py-12 text-center text-gray-500 text-xs">
                {text.firstSession}
              </div>
            )}

            {!loading && sorted.map((c) => {
              const isActivating = busy === c.id;
              const canSelect = !busy;
              return (
                <div
                  key={c.id}
                  className={`relative border-b border-surface-700 last:border-b-0 transition-colors group ${
                    canSelect ? "hover:bg-surface-700" : "opacity-50"
                  }`}
                >
                  <button
                    onClick={() => canSelect && selectCampaign(c)}
                    disabled={!canSelect}
                    className={`w-full text-left px-5 py-3 ${canSelect ? "cursor-pointer" : "cursor-wait"}`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-4 mt-0.5 shrink-0">
                        {c.is_active ? (
                          <Check size={14} className="text-green-400" />
                        ) : (
                          <ArrowRight
                            size={14}
                            className={`text-gray-600 ${canSelect ? "group-hover:text-brand-400" : ""} transition-colors`}
                          />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 pr-8">
                          <p className="text-sm font-semibold text-gray-100 truncate">{c.name}</p>
                          {c.is_active && (
                            <span className="text-[9px] uppercase tracking-wider text-green-400 bg-green-900/40 px-1.5 py-0.5 rounded">
                              {text.active}
                            </span>
                          )}
                          {(!c.is_active || c.status !== "active") && (
                            <span className={`text-[9px] uppercase tracking-wider ${statusColor[c.status]}`}>
                              · {text[c.status] ?? c.status}
                            </span>
                          )}
                        </div>
                        {c.description && (
                          <p className="text-xs text-gray-400 mt-1 line-clamp-2">{c.description}</p>
                        )}
                        {c.scope_cidr && (
                          <p className="text-[10px] text-gray-500 font-mono mt-1">{interpolate(text.scopeLabel, { scope: c.scope_cidr })}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-3 mt-2 text-[10px] text-gray-500 font-mono">
                          <span>{text.scans} · {c.scan_count.toLocaleString(language)}</span>
                          <span>{text.audits} · {c.audit_count.toLocaleString(language)}</span>
                          {c.max_severity && (
                            <span className={`px-1.5 py-0.5 rounded font-bold ${SEVERITY_BG[c.max_severity]}`}>
                              {interpolate(text.maxSeverity, { severity: (text[c.max_severity] ?? c.max_severity).toUpperCase() })}
                            </span>
                          )}
                          <span className="ml-auto">
                            {new Date(c.created_at).toLocaleDateString(language)}
                          </span>
                        </div>
                      </div>
                      {isActivating && (
                        <Loader2 size={14} className="text-brand-500 animate-spin shrink-0 mt-1" />
                      )}
                    </div>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDelete(c);
                    }}
                    disabled={!!busy || deletingId === c.id}
                    className="absolute top-3 right-3 p-1.5 rounded text-gray-600 hover:text-red-400 hover:bg-red-900/20 opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-30 disabled:cursor-not-allowed"
                    aria-label={interpolate(text.deleteNamed, { name: c.name })}
                    title={text.deleteSession}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Footer: create a new campaign */}
          <div className="border-t border-surface-600">
            {!creating ? (
              <button
                onClick={() => setCreating(true)}
                disabled={!!busy}
                className="w-full px-5 py-3 text-xs text-brand-400 hover:bg-surface-700 disabled:opacity-50 flex items-center gap-2 transition-colors"
              >
                <Plus size={14} />
                {text.createSession}
              </button>
            ) : (
              <div className="px-5 py-4 space-y-2.5">
                <p className="text-[10px] text-gray-500 uppercase tracking-wider font-semibold">
                  {text.newSession}
                </p>
                <input
                  autoFocus
                  aria-label={text.sessionName}
                  placeholder={text.sessionName}
                  value={newForm.name}
                  onChange={(e) => setNewForm((s) => ({ ...s, name: e.target.value }))}
                  onKeyDown={(e) => e.key === "Enter" && createAndStart()}
                  className="w-full bg-surface-900 border border-surface-600 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-brand-500"
                />
                <label className="block">
                  <input
                    aria-label={text.scopeHint}
                    placeholder="CIDR"
                    value={newForm.scope_cidr}
                    onChange={(e) => setNewForm((s) => ({ ...s, scope_cidr: e.target.value }))}
                    className="w-full bg-surface-900 border border-surface-600 rounded px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-brand-500"
                  />
                  <span className="mt-1 block break-words text-xs text-gray-400">{text.scopeHint}</span>
                </label>
                <textarea
                  aria-label={text.descriptionHint}
                  placeholder={text.descriptionHint}
                  value={newForm.description}
                  onChange={(e) => setNewForm((s) => ({ ...s, description: e.target.value }))}
                  rows={2}
                  className="w-full bg-surface-900 border border-surface-600 rounded px-3 py-1.5 text-xs focus:outline-none focus:border-brand-500 resize-none"
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    onClick={() => {
                      setCreating(false);
                      setNewForm({ name: "", description: "", scope_cidr: "" });
                    }}
                    disabled={busy === "__new__"}
                    className="text-xs text-gray-400 hover:text-gray-200 px-3 py-1.5 disabled:opacity-50"
                  >
                    {text.cancel}
                  </button>
                  <button
                    onClick={createAndStart}
                    disabled={!newForm.name.trim() || busy === "__new__"}
                    className="bg-brand-700 hover:bg-brand-600 disabled:opacity-40 text-white text-xs font-semibold px-4 py-1.5 rounded transition-colors flex items-center gap-2"
                  >
                    {busy === "__new__" && <Loader2 size={12} className="animate-spin" />}
                    {text.createStart}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <p className="text-[10px] text-gray-600 text-center mt-4">
          {text.switchSession}
        </p>
      </div>

      {confirmDelete && (
        <DeleteCampaignDialog
          campaign={confirmDelete}
          deleting={deletingId === confirmDelete.id}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => performDelete(confirmDelete)}
        />
      )}
    </div>
  );
}
