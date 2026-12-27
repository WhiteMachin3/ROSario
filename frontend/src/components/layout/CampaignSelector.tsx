import { useCampaigns } from "../../hooks/useCampaigns";
import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Layers, Plus, Check, Settings } from "lucide-react";
import { campaignsApi } from "../../api/campaigns";
import { useStore } from "../../store";
import { useServerCache, resetServerState } from "../../hooks/queries";
import type { Campaign } from "../../api/types";

export default function CampaignSelector() {
  const { text, language } = useLanguage();
  const navigate = useNavigate();
  const activeCampaign = useStore((s) => s.activeCampaign);
  const setActiveCampaign = useStore((s) => s.setActiveCampaign);
  const bumpResetKey = useStore((s) => s.bumpResetKey);
  const qc = useServerCache();
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const setActiveSessionId = useStore((s) => s.setActiveSessionId);
  const clearActivity = useStore((s) => s.clearActivity);

  function clearAllStoreState() {
    // Do not display cached records from the previous session.
    resetServerState(qc);
    setSelectedTarget(null);
    setActiveSessionId(null);
    clearActivity();
  }

  const [open, setOpen] = useState(false);
  const { campaigns, loading, failed, refresh } = useCampaigns(open);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setCreating(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  async function activate(c: Campaign) {
    if (c.id === activeCampaign?.id) {
      setOpen(false);
      return;
    }
    const updated = await campaignsApi.activate(c.id);
    clearAllStoreState();
    setActiveCampaign(updated);
    setOpen(false);
    bumpResetKey();
  }

  async function createNew() {
    const name = newName.trim();
    if (!name) return;
    const c = await campaignsApi.create({ name });
    clearAllStoreState();
    setActiveCampaign(c);
    setNewName("");
    setCreating(false);
    setOpen(false);
    bumpResetKey();
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 text-xs text-gray-300 border border-surface-600 hover:border-brand-600 px-2.5 py-1 rounded transition-colors max-w-[120px] sm:max-w-[260px]"
        title={text.currentSession}
      >
        <Layers size={12} className="text-brand-500 shrink-0" />
        <span className="truncate">
          {activeCampaign?.name ?? text.loading}
        </span>
        {activeCampaign && (
          <>
            <span aria-hidden className="text-[9px] text-gray-500 shrink-0">
              {activeCampaign.scan_count.toLocaleString(language)}s · {activeCampaign.audit_count.toLocaleString(language)}a
            </span>
            <span className="sr-only">
              {text.scans} {activeCampaign.scan_count} · {text.audits} {activeCampaign.audit_count}
            </span>
          </>
        )}
      </button>

      {open && (
        <div className="absolute top-full mt-1 right-0 max-sm:fixed max-sm:top-12 max-sm:right-3 w-72 max-w-[calc(100vw-1.5rem)] bg-surface-800 border border-surface-600 rounded-lg shadow-xl z-50 overflow-hidden">
          <div className="px-3 py-2 border-b border-surface-700 flex items-center justify-between">
            <span className="text-[10px] text-gray-500 uppercase tracking-wider font-semibold">
              {text.sessionTitle}
            </span>
            <button
              onClick={() => {
                setOpen(false);
                navigate("/campaigns");
              }}
              className="text-gray-500 hover:text-gray-300"
              title={text.manageSessions}
            >
              <Settings size={12} />
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto">
            {loading && <p role="status" className="px-3 py-2 text-xs text-gray-400">{text.loadingSessions}</p>}
            {failed && (
              <p role="alert" className="px-3 py-2 text-xs text-red-300">
                {text.sessionsLoadError} <button className="underline" onClick={() => refresh()}>{text.refresh}</button>
              </p>
            )}
            {!loading && !failed && campaigns.length === 0 && (
              <p className="px-3 py-2 text-xs text-gray-500 italic">{text.noSessions}</p>
            )}
            {campaigns.map((c) => (
              <button
                key={c.id}
                onClick={() => activate(c)}
                className={`w-full text-left px-3 py-2 hover:bg-surface-700 flex items-center gap-2 ${
                  c.is_active ? "bg-surface-700/50" : ""
                }`}
              >
                <div className="w-3 shrink-0">
                  {c.is_active && <Check size={12} className="text-green-400" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-mono text-gray-200 truncate">{c.name}</p>
                  <p className="text-[10px] text-gray-500">
                    {text.scans} · {c.scan_count.toLocaleString(language)} · {text.audits} · {c.audit_count.toLocaleString(language)}
                    {c.max_severity && (
                      <span className="ml-1 text-orange-400">· {interpolate(text.maxSeverity, { severity: text[c.max_severity] ?? c.max_severity })}</span>
                    )}
                    {c.status !== "active" && (
                      <span className="ml-1 text-gray-600 italic">· {text[c.status] ?? c.status}</span>
                    )}
                  </p>
                </div>
              </button>
            ))}
          </div>

          <div className="border-t border-surface-700">
            {!creating ? (
              <button
                onClick={() => setCreating(true)}
                className="w-full px-3 py-2 text-xs text-brand-400 hover:bg-surface-700 flex items-center gap-2"
              >
                <Plus size={12} />
                {text.newSession}
              </button>
            ) : (
              <div className="px-3 py-2 flex gap-2">
                <input
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") createNew();
                    if (e.key === "Escape") {
                      setCreating(false);
                      setNewName("");
                    }
                  }}
                  aria-label={text.sessionName}
                  placeholder={text.sessionName}
                  className="min-w-0 flex-1 bg-surface-900 border border-surface-600 rounded px-2 py-1 text-xs focus:outline-none focus:border-brand-500"
                />
                <button
                  onClick={createNew}
                  disabled={!newName.trim()}
                  className="text-xs text-brand-500 hover:text-brand-400 disabled:opacity-40 px-2"
                >
                  {text.create}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
