import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Link } from "react-router-dom";
import { Shield, ArrowLeft } from "lucide-react";
import { LanguageSelector, useLanguage } from "./i18n";
import LoginPage from "./components/auth/LoginPage";
import Toasts from "./components/ui/Toasts";
import PageFallback from "./components/ui/PageFallback";
import { useQueryClient } from "@tanstack/react-query";
import { useStore } from "./store";
import { campaignsApi } from "./api/campaigns";
import { AnnotationEditsProvider } from "./hooks/AnnotationEditsProvider";
import { authApi } from "./api/auth";

const AppShell = lazy(() => import("./AppShell"));
const CampaignLauncher = lazy(() => import("./components/launcher/CampaignLauncher"));
const DocsPage          = lazy(() => import("./pages/DocsPage"));

export default function App() {
  const queryClient = useQueryClient();
  const launcherDismissed = useStore((s) => s.launcherDismissed);
  const setActiveCampaign = useStore((s) => s.setActiveCampaign);
  const dismissLauncher = useStore((s) => s.dismissLauncher);
  const authStatus = useStore((s) => s.authStatus);
  const setAuthStatus = useStore((s) => s.setAuthStatus);
  // Start unresolved: we do not yet know whether there is an active campaign to
  // resume. Mounting CampaignLauncher (with its spinner and "Select a session"
  // header) before receiving that answer causes the flash we want to avoid, so
  // neither AppShell nor the launcher mounts until bootstrap resolves.
  const [bootstrapped, setBootstrapped] = useState(false);

  // Resolve the operator session BEFORE the campaign. Without a valid session,
  // there is no point requesting anything else from the backend (cascading 401s).
  useEffect(() => {
    authApi.status()
      .then((s) => setAuthStatus(s.authenticated, s.using_default_password))
      .catch(() => setAuthStatus(false));
  }, [setAuthStatus]);

  // Resume the backend’s active campaign on startup. `get_active` always returns
  // one (creating "Default" if needed), so the user should not have to select it
  // again after every refresh just because `launcherDismissed` is in memory. The
  // launcher remains available for the first startup and as a fallback if the
  // backend does not respond in time. Change the active campaign from /campaigns,
  // without going through this modal.
  useEffect(() => {
    if (authStatus !== "authenticated") {
      setBootstrapped(false);
      if (authStatus === "anonymous") queryClient.clear();
      return;
    }
    let current = true;
    campaignsApi.active()
      .then((c) => { if (current) { setActiveCampaign(c); dismissLauncher(); } })
      .catch(() => {})
      .finally(() => { if (current) setBootstrapped(true); });
    return () => { current = false; };
  }, [authStatus, setActiveCampaign, dismissLauncher, queryClient]);

  // The router wraps everything so /docs is accessible even before a campaign is
  // selected. Until the launcher closes, mount only the launcher (or standalone
  // docs), not the full app. This avoids campaign/target/session API calls that
  // would be discarded before selection.
  return (
    <BrowserRouter>
      {authStatus === "unknown" ? (
        <BootShell />
      ) : authStatus === "anonymous" ? (
        <LoginPage />
      ) : !bootstrapped ? (
        <BootShell />
      ) : (
        <AnnotationEditsProvider>
          <Suspense fallback={<PageFallback />}>
            {launcherDismissed ? <AppShell /> : <PreSessionShell />}
          </Suspense>
        </AnnotationEditsProvider>
      )}
      <Toasts />
    </BrowserRouter>
  );
}

/** While checking whether there is an active campaign to resume. /docs remains accessible without waiting. */
function BootShell() {
  return (
    <Routes>
      <Route path="/docs/:section?" element={<StandaloneDocs />} />
      <Route
        path="*"
        element={
          <div className="fixed inset-0 z-[100] bg-surface-900 flex items-center justify-center">
            <Shield className="text-brand-500 animate-pulse" size={32} />
          </div>
        }
      />
    </Routes>
  );
}

/** Before selecting a session: launcher or standalone documentation. */
function PreSessionShell() {
  return (
    <Routes>
      <Route path="/docs/:section?" element={<StandaloneDocs />} />
      <Route path="*" element={<CampaignLauncher />} />
    </Routes>
  );
}

/** Full-screen documentation, accessible without an active session. */
function StandaloneDocs() {
  const { text } = useLanguage();
  return (
    <div className="fixed inset-0 z-[100] bg-surface-900 flex flex-col">
      <header className="flex items-center flex-wrap gap-2 justify-between px-5 py-3 border-b border-surface-600 shrink-0">
        <div className="flex items-center gap-2">
          <Shield className="text-brand-500" size={20} />
          <span className="text-lg font-bold tracking-wider text-brand-500">ROSario</span>
          <span className="text-xs text-gray-500 ml-1">· {text.documentation}</span>
        </div>
        <LanguageSelector />
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs text-gray-300 hover:text-white bg-surface-800 hover:bg-surface-700 border border-surface-600 rounded px-3 py-1.5 transition-colors"
        >
          <ArrowLeft size={13} /> {text.back}
        </Link>
      </header>
      <main className="flex-1 overflow-auto p-3 sm:p-6">
        <Suspense fallback={<PageFallback />}>
          <DocsPage />
        </Suspense>
      </main>
    </div>
  );
}
