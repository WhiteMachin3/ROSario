import { lazy, Suspense, useState } from "react";
import { Routes, Route, Navigate, Link } from "react-router-dom";
import { KeyRound } from "lucide-react";
import { useLanguage } from "./i18n";
import { useStore } from "./store";
import PageFallback from "./components/ui/PageFallback";
import Sidebar from "./components/layout/Sidebar";
import TopBar from "./components/layout/TopBar";
import ActivityDrawer from "./components/layout/ActivityDrawer";
import KeyboardShortcuts from "./components/layout/KeyboardShortcuts";
import AuditNotifier from "./components/layout/AuditNotifier";

const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const ScanPage      = lazy(() => import("./pages/ScanPage"));
const AuditPage     = lazy(() => import("./pages/AuditPage"));
const GraphPage     = lazy(() => import("./pages/GraphPage"));
const ReportsPage   = lazy(() => import("./pages/ReportsPage"));
const FindingsPage  = lazy(() => import("./pages/FindingsPage"));
const InspectPage   = lazy(() => import("./pages/InspectPage"));
const CampaignsPage = lazy(() => import("./pages/CampaignsPage"));
const AdminPage     = lazy(() => import("./pages/AdminPage"));
const TargetProfilePage = lazy(() => import("./pages/TargetProfilePage"));
const TargetsListPage   = lazy(() => import("./pages/TargetsListPage"));
const PayloadsPage      = lazy(() => import("./pages/PayloadsPage"));
const PlaybooksPage     = lazy(() => import("./pages/PlaybooksPage"));
const TriagePage        = lazy(() => import("./pages/TriagePage"));
const BagPage           = lazy(() => import("./pages/BagPage"));
const DocsPage = lazy(() => import("./pages/DocsPage"));

/** Persistent warning while the .env default password remains in effect.
 * In normal flow (shrink-0 within the layout), not `fixed`: `fixed`
 * sits above everything without reserving space, covering the Sidebar/TopBar
 * instead of pushing them down. */
function DefaultPasswordBanner() {
  const { text } = useLanguage();
  return (
    <Link
      to="/admin"
      className="shrink-0 flex items-center justify-center gap-2 bg-yellow-900/90 text-yellow-200 text-xs py-1.5 hover:bg-yellow-800/90 transition-colors"
    >
      <KeyRound size={12} />
      {text.defaultWarning}
    </Link>
  );
}

/** Full app, after selecting a session. */
export default function AppShell() {
  const {text} = useLanguage();
  const [palette,setPalette] = useState(false);
  const usingDefaultPassword = useStore((s) => s.usingDefaultPassword);
  return (
    <div className="flex flex-col h-dvh overflow-hidden">
      {usingDefaultPassword && <DefaultPasswordBanner />}
      {/* pb-7: space for the collapsed ActivityDrawer (h-7) */}
      <div className="flex flex-1 min-h-0 overflow-hidden pb-7">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-surface-800 focus:p-3">{text.skipMain}</a>
        <Sidebar />
        <div className="flex flex-col flex-1 overflow-hidden">
          <TopBar onSearch={()=>setPalette(true)} />
          <main id="main" tabIndex={-1} className="flex-1 overflow-auto p-3 sm:p-6">
            <Suspense fallback={<PageFallback />}>
              <Routes>
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/scan" element={<ScanPage />} />
                <Route path="/audit" element={<AuditPage />} />
                <Route path="/graph/:targetId?" element={<GraphPage />} />
                {/* Topology merged into Targets — keep this route as a redirect. */}
                <Route path="/network" element={<Navigate to="/targets?view=topology" replace />} />
                <Route path="/reports" element={<ReportsPage />} />
                <Route path="/findings" element={<FindingsPage />} />
                <Route path="/triage" element={<TriagePage />} />
                <Route path="/bag" element={<BagPage />} />
                <Route path="/playbooks" element={<PlaybooksPage />} />
                <Route path="/inspect" element={<InspectPage />} />
                <Route path="/campaigns" element={<CampaignsPage />} />
                <Route path="/admin" element={<AdminPage />} />
                <Route path="/targets" element={<TargetsListPage />} />
                <Route path="/target/:targetId" element={<TargetProfilePage />} />
                <Route path="/payloads" element={<PayloadsPage />} />
                <Route path="/docs/:section?" element={<DocsPage />} />
              </Routes>
            </Suspense>
          </main>
        </div>
      </div>
      <ActivityDrawer />
      <KeyboardShortcuts open={palette} setOpen={setPalette} />
      <AuditNotifier />
    </div>
  );
}
