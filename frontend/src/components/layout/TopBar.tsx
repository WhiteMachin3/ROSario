import { navigation } from "./navigation";
import DestructiveDialog from "../ui/DestructiveDialog";
import { useState } from "react";
import { useLocation, Link } from "react-router-dom";
import { Trash2, LogOut, Menu, Check, Search } from "lucide-react";
import { adminApi, type ResetResult } from "../../api/admin";
import { authApi } from "../../api/auth";
import { useStore } from "../../store";
import { useSystemInfo, useServerCache, resetServerState } from "../../hooks/queries";
import { useLanguage } from "../../i18n";
import CampaignSelector from "./CampaignSelector";

export default function TopBar({onSearch}:{onSearch:()=>void}) {
  const system = useSystemInfo();
  const target = useStore(s=>s.selectedTarget);
  const { text, language } = useLanguage();
  const { pathname } = useLocation();
  const base = "/" + pathname.split("/")[1];
  const page = navigation.find(({ to }) => to === base);
  const title = base === "/campaigns" ? text.sessionTitle
    : base === "/graph" ? text.graphTitle
    : base === "/audit" ? text.audits
    : base === "/target" ? text.target
    : page ? text[page.label] : "ROSario";

  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [lastResult, setLastResult] = useState<ResetResult | null>(null);

  // Clear cached records and refresh the view after a reset.
  const qc = useServerCache();
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const setActiveSessionId = useStore((s) => s.setActiveSessionId);
  const bumpResetKey = useStore((s) => s.bumpResetKey);
  const setAuthStatus = useStore((s) => s.setAuthStatus);
  const mobileNavOpen=useStore(s=>s.mobileNavOpen);
  const setMobileNavOpen = useStore((s) => s.setMobileNavOpen);

  async function handleLogout() {
    try {
      await authApi.logout();
    } finally {
      // Return to sign-in even if the request fails.
      setAuthStatus(false);
    }
  }

  async function handleReset() {
    setResetting(true);
    try {
      const result = await adminApi.reset();
      // Invalidate cached records and clear the local selection.
      resetServerState(qc);
      setSelectedTarget(null);
      setActiveSessionId(null);
      if (result.status === "partial") {
        setLastResult(null);
        useStore.getState().pushToast({ message: text.resetPartial, tone: "error" });
      } else {
        setLastResult(result);
      }
      setConfirming(false);
      // Refresh views that keep local state.
      bumpResetKey();
      // Dismiss the confirmation after five seconds.
      setTimeout(() => setLastResult(null), 5000);
    } catch (e) {
      console.error("[reset]", e);
      useStore.getState().pushToast({
        message: text.resetFailed,
        tone: "error",
      });
    } finally {
      setResetting(false);
    }
  }

  return (
    <>
      <header className="h-14 shrink-0 bg-surface-800 border-b border-surface-600 flex items-center px-3 sm:px-6 gap-2 sm:gap-4">
        <button
          onClick={() => setMobileNavOpen(true)}
          aria-label={text.openMenu}
          aria-controls="main-navigation"
          aria-expanded={mobileNavOpen}
          className="sm:hidden -ml-1 p-1.5 text-gray-400 hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 rounded"
        >
          <Menu size={18} />
        </button>
        {base==="/target" && <Link className="hidden lg:block text-sm text-gray-400 hover:text-brand-300" to="/targets">{text.targets} /</Link>}
        <h1 className="text-base font-semibold text-gray-100 tracking-tight truncate">{title}</h1>
        {target && pathname.split("/")[2] === target.id && <span className="hidden lg:inline font-mono text-xs text-brand-300">/ {target.ip}</span>}
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <button onClick={onSearch} aria-label={text.search+" Ctrl K · "+text.commandPalette} title={text.commandPalette}
            className="hidden sm:flex items-center gap-2 rounded-lg border border-surface-500 bg-surface-900 px-2 py-1.5 text-xs text-gray-400 hover:text-brand-300">
            <Search size={14}/><span className="hidden xl:inline">{text.search}</span><kbd className="hidden xl:inline text-[10px]">Ctrl K</kbd>
          </button>
          <CampaignSelector />
          <button
            onClick={() => setConfirming(true)}
            aria-label={text.clearRecords}
            title={text.clearTitle}
            className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-red-400 border border-surface-600 hover:border-red-700 px-2 sm:px-2.5 py-1 rounded transition-colors"
          >
            <Trash2 size={12} />
            <span className="hidden lg:inline">{text.clearRecords}</span>
          </button>
          <div className="hidden lg:flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${system.isError || system.isPaused ? "bg-rose-400" : system.isPending ? "bg-amber-400" : "bg-emerald-400"}`} />
            <span className="text-xs text-gray-400">{system.isError || system.isPaused ? text.apiUnavailable : system.isPending ? text.loading : text.apiConnected}</span>
          </div>
          <button
            onClick={handleLogout}
            aria-label={text.signOut}
            title={text.signOut}
            className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-200 border border-surface-600 hover:border-surface-500 px-2 sm:px-2.5 py-1 rounded transition-colors"
          >
            <LogOut size={12} />
            <span className="hidden lg:inline">{text.signOut}</span>
          </button>
        </div>
      </header>

      {confirming && (
        <DestructiveDialog
          title={text.resetPrompt}
          confirmText={text.deleteAll}
          busy={resetting}
          onCancel={() => setConfirming(false)}
          onConfirm={handleReset}
        >
          {text.resetWarning}
        </DestructiveDialog>
      )}

      {lastResult && (
        <div className="fixed bottom-4 right-4 z-50 bg-surface-800 border border-green-900 rounded-lg px-4 py-3 shadow-lg max-w-xs">
          <p className="text-xs font-semibold text-green-400 mb-1 flex items-center gap-1"><Check size={12} /> {text.cleared}</p>
          <p className="text-[10px] text-gray-400 leading-relaxed">
            {Object.entries({
              scans: text.scans, targets: text.targets, audits: text.sessions, reports: text.reports,
              campaigns: text.campaigns, bag_jobs: text.bagJobs, playbook_runs: text.playbookRuns,
              annotations: text.annotations, revoked_tasks: text.canceledTasks,
              pcaps_purged: text.removedCaptures, bags_purged: text.removedBags,
            }).flatMap(([key, label]) => {
              const count = lastResult.deleted[key as keyof ResetResult["deleted"]];
              if (count === undefined || (key === "revoked_tasks" && !count)) return [];
              return [label + " · " + count.toLocaleString(language)];
            }).join(" / ")}
          </p>
        </div>
      )}
    </>
  );
}
