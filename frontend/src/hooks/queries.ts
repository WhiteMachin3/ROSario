/**
 * Server-state hooks built on TanStack Query.
 *
 * One query per resource, shared across pages (cache + deduplication), with
 * interval refetching while jobs are active. Zustand is reserved for pure UI
 * state (selection, logs, toasts, launcher, pinned topics).
 */
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { scansApi } from "../api/scans";
import { targetsApi } from "../api/targets";
import { auditsApi } from "../api/audits";
import { reportsApi } from "../api/reports";
import { systemApi } from "../api/system";
import { adminApi } from "../api/admin";
import { silent } from "../api/client";
import type { AuditSession, Scan } from "../api/types";

export const qk = {
  scans: ["scans"] as const,
  targets: ["targets"] as const,
  sessions: ["sessions"] as const,
  reports: ["reports"] as const,
  findings: ["findings"] as const,
  modules: ["modules"] as const,
};

/** Keys for the four /admin queries; also used for prefetching (Sidebar hover). */
export const adminQk = {
  workers: ["admin", "workers"] as const,
  redis: ["admin", "redis"] as const,
  orphans: ["admin", "orphans"] as const,
  errors: ["admin", "errors"] as const,
};

const hasRunning = (xs: { status?: string }[] | undefined) =>
  !!xs?.some((x) => x.status === "running" || x.status === "pending");

export function useScans() {
  return useQuery({
    queryKey: qk.scans,
    queryFn: () => scansApi.list(),
    refetchInterval: (q) => (hasRunning(q.state.data as Scan[]) ? 3000 : false),
  });
}

export function useTargets() {
  const { data: sessions } = useSessions();
  return useQuery({
    queryKey: qk.targets,
    queryFn: () => targetsApi.list(),
    // Recon writes graph_json on completion. Keep the target cache fresh while
    // audits are active so the launcher can use the graph just produced.
    refetchInterval: hasRunning(sessions) ? 3000 : false,
  });
}

export function useSessions() {
  return useQuery({
    queryKey: qk.sessions,
    queryFn: () => auditsApi.list(silent()),
    refetchInterval: (q) => (hasRunning(q.state.data as AuditSession[]) ? 3000 : false),
  });
}

export function useReports() {
  return useQuery({ queryKey: qk.reports, queryFn: () => reportsApi.list() });
}

/** Deduplicated campaign findings (vulnerability-centric view). */
export function useAggregateFindings() {
  return useQuery({
    queryKey: ["reports", "aggregate"],
    queryFn: () => reportsApi.aggregate(silent()),
  });
}

/** Deduplicated findings with affected-host details (/findings page). */
export function useFindings() {
  return useQuery({
    queryKey: qk.findings,
    queryFn: () => reportsApi.findings(silent()),
  });
}

/** Module catalog (manifests). Effectively static: cached for a long time. */
export function useModules() {
  return useQuery({
    queryKey: qk.modules,
    queryFn: () => auditsApi.modules(silent()),
    staleTime: 5 * 60 * 1000,
  });
}

/** Host info (CPU/RAM/disk/interfaces/workers). NOT campaign-dependent.
 *  Refreshes every 5s with live metrics, every 15s when unavailable. Pauses
 *  in the background. `silent`: polling should not show a toast if the worker is down. */
export function useSystemInfo() {
  return useQuery({
    queryKey: ["systemInfo"],
    queryFn: () => systemApi.info(silent()),
    staleTime: 4500,
    refetchInterval: (q) => q.state.data?.resources?.timestamp ? 5000 : 15000,
    refetchIntervalInBackground: false,
  });
}

// ── /admin: four independent queries, gentle refresh, preloadable from the
// preloading on hover over the Sidebar link (avoids the "first load is slow" delay when opening
// directly — especially `workers`, which makes several broker round-trips). ────

export function useAdminWorkers() {
  return useQuery({
    queryKey: adminQk.workers,
    queryFn: () => adminApi.workersStats(),
    refetchInterval: 8000,
    refetchIntervalInBackground: false,
  });
}

export function useAdminRedis() {
  return useQuery({
    queryKey: adminQk.redis,
    queryFn: () => adminApi.redisStats(),
    refetchInterval: 8000,
    refetchIntervalInBackground: false,
  });
}

export function useAdminOrphans() {
  return useQuery({
    queryKey: adminQk.orphans,
    queryFn: () => adminApi.orphanSessions(),
    refetchInterval: 8000,
    refetchIntervalInBackground: false,
  });
}

export function useAdminErrors() {
  return useQuery({
    queryKey: adminQk.errors,
    queryFn: () => adminApi.recentErrors(30),
    refetchInterval: 8000,
    refetchIntervalInBackground: false,
  });
}

/** Run the four /admin queries without mounting the page — to preload
 *  hover over the Sidebar link. Does not repeat the fetch if data is already
 *  fresh data (`staleTime`): entering right after preload does not refetch. */
export function prefetchAdmin(qc: QueryClient) {
  qc.prefetchQuery({ queryKey: adminQk.workers, queryFn: () => adminApi.workersStats(), staleTime: 5000 });
  qc.prefetchQuery({ queryKey: adminQk.redis, queryFn: () => adminApi.redisStats(), staleTime: 5000 });
  qc.prefetchQuery({ queryKey: adminQk.orphans, queryFn: () => adminApi.orphanSessions(), staleTime: 5000 });
  qc.prefetchQuery({ queryKey: adminQk.errors, queryFn: () => adminApi.recentErrors(30), staleTime: 5000 });
}

// ── Cache mutation helpers (used by the launcher, scan form, and reset) ────────

/** Immediately insert/update a session in the cache (optimistic update). */
export function upsertSessionCache(qc: QueryClient, session: AuditSession) {
  qc.setQueryData<AuditSession[]>(qk.sessions, (old) => {
    const list = old ?? [];
    return list.some((x) => x.id === session.id)
      ? list.map((x) => (x.id === session.id ? session : x))
      : [session, ...list];
  });
}

/** Immediately insert/update a scan in the cache (optimistic update). */
export function upsertScanCache(qc: QueryClient, scan: Scan) {
  qc.setQueryData<Scan[]>(qk.scans, (old) => {
    const list = old ?? [];
    return list.some((x) => x.id === scan.id)
      ? list.map((x) => (x.id === scan.id ? scan : x))
      : [scan, ...list];
  });
}

/** Clear and refresh all server state (campaign change / reset). */
export function resetServerState(qc: QueryClient) {
  qc.removeQueries({ queryKey: qk.scans });
  qc.removeQueries({ queryKey: qk.targets });
  qc.removeQueries({ queryKey: qk.sessions });
  qc.removeQueries({ queryKey: qk.reports });
  qc.removeQueries({ queryKey: qk.findings });
}

/** Convenience hook: return the queryClient to invalidate/mutate the cache. */
export function useServerCache() {
  return useQueryClient();
}
