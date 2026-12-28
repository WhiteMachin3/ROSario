import EmptyState from "../components/ui/EmptyState";
import { SEVERITY_BG } from "../components/ui/severity";
import { useCampaigns } from "../hooks/useCampaigns";
import DeleteCampaignDialog from "../components/ui/DeleteCampaignDialog";
import WebhookAddress from "../components/ui/WebhookAddress";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { useState } from "react";
import { Layers, Plus, Check, Archive, Edit2, X, Trash2, FileText, Undo2 } from "lucide-react";
import { campaignsApi } from "../api/campaigns";
import { reportsApi } from "../api/reports";
import { useStore } from "../store";
import { useServerCache, resetServerState } from "../hooks/queries";
import type { Campaign } from "../api/types";
import { ConfirmModal } from "../components/ui";

const statusColor: Record<string, string> = {
  active: "text-green-400",
  closed: "text-gray-500",
  archived: "text-gray-400",
};

export default function CampaignsPage() {
  const { text, language } = useLanguage();
  const { campaigns, loading, failed, refresh, updateCampaigns } = useCampaigns();
  const [creating, setCreating] = useState(false);
  const [newCampaign, setNewCampaign] = useState({ name: "", description: "", scope_cidr: "" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<{
    name: string; description: string; scope_cidr: string;
    webhook_url: string; webhook_format: "slack" | "discord" | "generic";
  }>({ name: "", description: "", scope_cidr: "", webhook_url: "", webhook_format: "generic" });
  const [confirmDelete, setConfirmDelete] = useState<Campaign | null>(null);
  const [confirmClose, setConfirmClose] = useState<Campaign | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const pushToast = useStore((s) => s.pushToast);
  const setActiveCampaign = useStore((s) => s.setActiveCampaign);
  const bumpResetKey = useStore((s) => s.bumpResetKey);
  const qc = useServerCache();
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const setActiveSessionId = useStore((s) => s.setActiveSessionId);

  function clearAllStoreState() {
    resetServerState(qc);
    setSelectedTarget(null);
    setActiveSessionId(null);
  }

  async function create() {
    const name = newCampaign.name.trim();
    if (!name) return;
    const c = await campaignsApi.create({
      name,
      description: newCampaign.description.trim() || undefined,
      scope_cidr: newCampaign.scope_cidr.trim() || undefined,
    });
    clearAllStoreState();
    setActiveCampaign(c);
    setNewCampaign({ name: "", description: "", scope_cidr: "" });
    setCreating(false);
    bumpResetKey();
  }

  async function activate(c: Campaign) {
    const updated = await campaignsApi.activate(c.id);
    clearAllStoreState();
    setActiveCampaign(updated);
    bumpResetKey();
  }

  async function performClose(c: Campaign) {
    try {
      await campaignsApi.close(c.id);
      clearAllStoreState();
      const active = await campaignsApi.active();
      setActiveCampaign(active);
      bumpResetKey();
      pushToast({ message: interpolate(text.closedSession, { name: c.name }), tone: "success" });
    } catch (e) {
      console.error("[close]", e);
      pushToast({ message: text.closeError, tone: "error" });
    } finally {
      setConfirmClose(null);
    }
  }

  // Only changes backed by a saved snapshot can be restored.
  async function performRevertAll(c: Campaign) {
    setRevertingId(c.id);
    try {
      const r = await campaignsApi.revertAll(c.id);
      if (r.reverted_count === 0 && r.failed.length === 0) {
        pushToast({ message: text.nothingToRestore, tone: "info" });
      } else if (r.failed.length > 0) {
        pushToast({
          message: interpolate(text.restoreResult, { count: r.reverted_count.toLocaleString(language), failed: r.failed.length.toLocaleString(language) }),
          tone: "error",
        });
      } else {
        pushToast({ message: interpolate(text.restoreDone, { count: r.reverted_count.toLocaleString(language) }), tone: "success" });
      }
    } catch (e) {
      console.error("[revert-all]", e);
      pushToast({ message: text.restoreFailed, tone: "error" });
    } finally {
      setRevertingId(null);
    }
  }

  // Keep the download indicator visible while the server renders the PDF.
  async function performDownloadReport(c: Campaign) {
    setDownloadingId(c.id);
    try {
      await reportsApi.downloadCampaign(c.id);
    } catch (e) {
      console.error("[campaign-report]", e);
      pushToast({ message: text.campaignError, tone: "error" });
    } finally {
      setDownloadingId(null);
    }
  }

  function startEdit(c: Campaign) {
    setEditingId(c.id);
    setEditValues({
      name: c.name,
      description: c.description ?? "",
      scope_cidr: c.scope_cidr ?? "",
      webhook_url: c.webhook_url ?? "",
      webhook_format: c.webhook_format ?? "generic",
    });
  }

  async function performDelete(c: Campaign) {
    setDeletingId(c.id);
    try {
      await campaignsApi.delete(c.id);
      const wasActive = c.is_active;
      setConfirmDelete(null);
      if (wasActive) {
        // The server may have created a new default session.
        clearAllStoreState();
        const nextActive = await campaignsApi.active();
        setActiveCampaign(nextActive);
        bumpResetKey();
      } else {
        await updateCampaigns((cs) => cs.filter((x) => x.id !== c.id));
      }
    } catch (e) {
      console.error("[delete]", e);
      pushToast({ message: text.deleteSessionError, tone: "error" });
    } finally {
      setDeletingId(null);
    }
  }

  async function saveEdit(c: Campaign) {
    const updated = await campaignsApi.patch(c.id, {
      name: editValues.name.trim(),
      description: editValues.description.trim() || null,
      scope_cidr: editValues.scope_cidr.trim() || null,
      // An empty string clears the webhook. Omitting the field leaves it unchanged.
      webhook_url: editValues.webhook_url.trim(),
      webhook_format: editValues.webhook_format,
    });
    await updateCampaigns((cs) => cs.map((x) => (x.id === c.id ? updated : x)));
    if (updated.is_active) setActiveCampaign(updated);
    setEditingId(null);
  }

  return (
    <div className="space-y-4 max-w-5xl">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers size={16} className="text-brand-400" />
          <h2 className="text-lg font-semibold text-gray-100">
            {text.sessionTitle}
            {!loading && (
              <span className="ml-2 text-xs font-normal text-gray-500">
                {campaigns.length}
              </span>
            )}
          </h2>
        </div>
        {!creating && (
          <button
            onClick={() => setCreating(true)}
            className="flex items-center gap-1.5 text-xs text-brand-400 hover:text-brand-300 border border-brand-700 hover:border-brand-500 px-2.5 py-1 rounded transition-colors"
          >
            <Plus size={12} />
            {text.newSession}
          </button>
        )}
      </div>

      {creating && (
        <div className="bg-surface-800 border border-brand-700 rounded-lg p-4 space-y-3">
          <p className="text-xs text-gray-400 uppercase tracking-wider font-semibold">{text.newSession}</p>
          <input
            autoFocus
            aria-label={text.sessionName} placeholder={text.sessionName}
            value={newCampaign.name}
            onChange={(e) => setNewCampaign((s) => ({ ...s, name: e.target.value }))}
            className="w-full bg-surface-900 border border-surface-600 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-brand-500"
          />
          <label className="block">
            <input
              aria-label={text.scopeHint} placeholder="CIDR"
              value={newCampaign.scope_cidr}
              onChange={(e) => setNewCampaign((s) => ({ ...s, scope_cidr: e.target.value }))}
              className="w-full bg-surface-900 border border-surface-600 rounded px-3 py-1.5 text-xs font-mono focus:outline-none focus:border-brand-500"
            />
            <span className="mt-1 block break-words text-xs text-gray-400">{text.scopeHint}</span>
          </label>
          <textarea
            aria-label={text.descriptionHint} placeholder={text.descriptionHint}
            value={newCampaign.description}
            onChange={(e) => setNewCampaign((s) => ({ ...s, description: e.target.value }))}
            rows={2}
            className="w-full bg-surface-900 border border-surface-600 rounded px-3 py-1.5 text-xs focus:outline-none focus:border-brand-500 resize-none"
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={() => {
                setCreating(false);
                setNewCampaign({ name: "", description: "", scope_cidr: "" });
              }}
              className="text-xs text-gray-400 hover:text-gray-200 px-3 py-1.5"
            >
              {text.cancel}
            </button>
            <button
              onClick={create}
              disabled={!newCampaign.name.trim()}
              className="bg-brand-700 hover:bg-brand-600 disabled:opacity-40 text-white text-xs font-semibold px-4 py-1.5 rounded transition-colors"
            >
              {text.newActiveSession}
            </button>
          </div>
        </div>
      )}

      {loading && <p className="text-xs text-gray-500">{text.loadingSessions}</p>}

      {failed && (
        <p role="alert" className="text-sm text-red-300">
          {text.sessionsLoadError} <button className="underline" onClick={() => refresh()}>{text.refresh}</button>
        </p>
      )}
      {!loading && !failed && campaigns.length === 0 && !creating && (
        <EmptyState icon={<Layers size={20}/>} title={text.sessionEmpty}/>
      )}

      <div className="space-y-2">
        {campaigns.map((c) => {
          const editing = editingId === c.id;
          return (
            <div
              key={c.id}
              className={`border rounded-lg p-4 transition-colors ${
                c.is_active ? "border-brand-600 bg-surface-800 shadow-[inset_3px_0_0_#22d3ee]" : "border-surface-600 bg-surface-800/50"
              }`}
            >
              <div className="flex flex-col lg:flex-row items-start justify-between gap-3">
                <div className="w-full lg:w-auto lg:flex-1 min-w-0">
                  {editing ? (
                    <input
                      aria-label={text.sessionName}
                      value={editValues.name}
                      onChange={(e) => setEditValues((s) => ({ ...s, name: e.target.value }))}
                      className="w-full bg-surface-900 border border-surface-600 rounded px-2 py-1 text-sm font-semibold focus:outline-none focus:border-brand-500"
                    />
                  ) : (
                    <h3 className="text-sm font-semibold text-gray-100 flex items-center gap-2">
                      {c.is_active && <Check size={14} className="text-green-400 shrink-0" />}
                      <span className="truncate">{c.name}</span>
                      <span className={`text-[9px] uppercase tracking-wider ${statusColor[c.status]}`}>
                        · {text[c.status] ?? c.status}
                      </span>
                    </h3>
                  )}
                  {editing ? (
                    <textarea
                      value={editValues.description}
                      onChange={(e) => setEditValues((s) => ({ ...s, description: e.target.value }))}
                      aria-label={text.descriptionHint} placeholder={text.descriptionHint}
                      rows={2}
                      className="w-full mt-2 bg-surface-900 border border-surface-600 rounded px-2 py-1 text-xs focus:outline-none focus:border-brand-500 resize-none"
                    />
                  ) : (
                    c.description && <p className="text-xs text-gray-400 mt-1">{c.description}</p>
                  )}
                  {editing ? (
                    <label className="block">
                      <input
                        value={editValues.scope_cidr}
                        onChange={(e) => setEditValues((s) => ({ ...s, scope_cidr: e.target.value }))}
                        aria-label={text.scopeHint} placeholder="CIDR"
                        className="w-full mt-2 bg-surface-900 border border-surface-600 rounded px-2 py-1 text-xs font-mono focus:outline-none focus:border-brand-500"
                      />
                      <span className="mt-1 block break-words text-xs text-gray-400">{text.scopeHint}</span>
                    </label>
                  ) : (
                    c.scope_cidr && (
                      <p className="text-[10px] text-gray-500 font-mono mt-1.5">{interpolate(text.scopeLabel, { scope: c.scope_cidr })}</p>
                    )
                  )}
                  {editing ? (
                    <div className="flex flex-wrap gap-2 mt-2">
                      <p id="webhook-privacy" className="w-full text-xs text-gray-400">{text.webhookPrivacy}</p>
                      <input
                        aria-describedby="webhook-privacy"
                        autoComplete="off"
                        spellCheck={false}
                        value={editValues.webhook_url}
                        onChange={(e) => setEditValues((s) => ({ ...s, webhook_url: e.target.value }))}
                        aria-label={text.webhookHint} placeholder={text.webhookHint}
                        className="flex-1 bg-surface-900 border border-surface-600 rounded px-2 py-1 text-xs font-mono focus:outline-none focus:border-brand-500"
                      />
                      <select
                        aria-label={text.webhookFormat}
                        value={editValues.webhook_format}
                        onChange={(e) =>
                          setEditValues((s) => ({ ...s, webhook_format: e.target.value as typeof s.webhook_format }))
                        }
                        className="bg-surface-900 border border-surface-600 rounded px-2 py-1 text-xs focus:outline-none focus:border-brand-500"
                      >
                        <option value="generic">{text.generic}</option>
                        <option value="slack">Slack</option>
                        <option value="discord">Discord</option>
                      </select>
                    </div>
                  ) : (
                    c.webhook_url && (
                      <WebhookAddress
                        key={c.webhook_url}
                        url={c.webhook_url}
                        format={c.webhook_format ?? "generic"}
                      />
                    )
                  )}
                </div>

                <div className="flex flex-wrap max-w-full items-center gap-1.5">
                  {editing ? (
                    <>
                      <button
                        onClick={() => saveEdit(c)}
                        className="text-[10px] text-green-400 hover:text-green-300 border border-green-900 px-2 py-1 rounded"
                      >
                        {text.save}
                      </button>
                      <button
                        aria-label={text.cancel}
                        onClick={() => setEditingId(null)}
                        className="text-gray-500 hover:text-gray-300 p-1"
                      >
                        <X size={12} />
                      </button>
                    </>
                  ) : (
                    <>
                      {!c.is_active && c.status === "active" && (
                        <button
                          onClick={() => activate(c)}
                          className="text-[10px] text-brand-400 hover:text-brand-300 border border-brand-800 hover:border-brand-600 px-2 py-1 rounded transition-colors"
                        >
                          {text.activate}
                        </button>
                      )}
                      <button
                        onClick={() => performDownloadReport(c)}
                        disabled={downloadingId === c.id}
                        className="inline-flex items-center gap-1 text-[11px] text-brand-400 hover:text-brand-300 border border-brand-800 hover:border-brand-600 bg-brand-500/10 px-2 py-1 rounded disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-brand-500/60"
                        title={text.campaignPdf}
                        aria-label={interpolate(text.campaignLabel, { name: c.name })}
                      >
                        <FileText size={12} /> {downloadingId === c.id ? text.generating : text.report}
                      </button>
                      <button
                        onClick={() => performRevertAll(c)}
                        disabled={revertingId === c.id}
                        className="inline-flex items-center gap-1 text-[11px] text-red-300 hover:text-red-200 border border-red-900 hover:border-red-700 bg-red-500/10 px-2 py-1 rounded disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-brand-500/60"
                        title={text.restoreHint}
                        aria-label={interpolate(text.restoreLabel, { name: c.name })}
                      >
                        <Undo2 size={12} /> {revertingId === c.id ? text.restoring : text.restoreAll}
                      </button>
                      <button
                        onClick={() => startEdit(c)}
                        className="text-gray-500 hover:text-gray-300 p-1"
                        title={text.edit}
                        aria-label={interpolate(text.editNamed, { name: c.name })}
                      >
                        <Edit2 size={12} />
                      </button>
                      {c.status === "active" && (
                        <button
                          onClick={() => setConfirmClose(c)}
                          className="text-gray-500 hover:text-yellow-400 p-1 focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded"
                          title={text.closeSession}
                          aria-label={interpolate(text.closeNamed, { name: c.name })}
                        >
                          <Archive size={12} />
                        </button>
                      )}
                      <button
                        onClick={() => setConfirmDelete(c)}
                        disabled={deletingId === c.id}
                        className="text-gray-500 hover:text-red-400 p-1 disabled:opacity-30"
                        title={text.deleteSessionHint}
                        aria-label={interpolate(text.deleteNamed, { name: c.name })}
                      >
                        <Trash2 size={12} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 mt-3 text-[10px] text-gray-500 font-mono">
                <span>{text.scans} · {c.scan_count.toLocaleString(language)}</span>
                <span>{text.audits} · {c.audit_count.toLocaleString(language)}</span>
                {c.max_severity && (
                  <span className={`px-1.5 py-0.5 rounded font-bold ${SEVERITY_BG[c.max_severity]}`}>
                    {interpolate(text.maxSeverity, { severity: (text[c.max_severity] ?? c.max_severity).toUpperCase() })}
                  </span>
                )}
                <span className="ml-auto">
                  {interpolate(text.createdOn, { date: new Date(c.created_at).toLocaleString(language) })}
                  {c.closed_at && <> · {interpolate(text.closedOn, { date: new Date(c.closed_at).toLocaleString(language) })}</>}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {confirmDelete && (
        <DeleteCampaignDialog
          campaign={confirmDelete}
          deleting={deletingId === confirmDelete.id}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => performDelete(confirmDelete)}
        />
      )}

      <ConfirmModal
        open={!!confirmClose}
        title={text.closeSession}
        message={
          <>
            {interpolate(text.closeNamed, { name: confirmClose?.name ?? "" })}
            <br /><br />
            {text.closeNote}
          </>
        }
        confirmText={text.closeSession}
        onConfirm={() => confirmClose && performClose(confirmClose)}
        onCancel={() => setConfirmClose(null)}
      />
    </div>
  );
}
