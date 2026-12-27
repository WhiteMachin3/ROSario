import { create } from "zustand";
import type { ActivityEntry, Campaign, LogEntry, Target } from "../api/types";

export interface PinnedTopic {
  id: string;
  targetId: string;
  topic: string;
  messageType: string;
}

interface RosarioStore {
  // Reset signal — pages subscribe to re-fetch when this increments
  resetKey: number;
  bumpResetKey: () => void;

  // Active campaign (audit session)
  activeCampaign: Campaign | null;
  setActiveCampaign: (c: Campaign | null) => void;

  // Launcher modal — blocks the UI until the user selects a campaign
  // on app startup. In-memory state resets on each page refresh.
  launcherDismissed: boolean;
  dismissLauncher: () => void;

  // Multi-topic inspector
  pinnedTopics: PinnedTopic[];
  pinTopic: (t: Omit<PinnedTopic, "id">) => void;
  unpinTopic: (id: string) => void;
  clearPinned: () => void;

  // Selected target (UI state; data lives in the ['targets'] query).
  selectedTarget: Target | null;
  setSelectedTarget: (t: Target | null) => void;

  // Active audit session in the UI (selection; the list lives in ['sessions']).
  activeSessionId: string | null;
  setActiveSessionId: (id: string | null) => void;

  // Logs (kept in memory per session)
  logsBySession: Record<string, LogEntry[]>;
  appendLog: (sessionId: string, entry: LogEntry) => void;
  clearLogs: (sessionId: string) => void;

  // Progress reported by the worker’s LogEmitter.progress().
  // Latest value per session only, not a history. Rendered as a progress bar.
  progressBySession: Record<string, { fraction: number; stage: string }>;
  setProgress: (sessionId: string, fraction: number, stage: string) => void;
  clearProgress: (sessionId: string) => void;

  // Actividad global
  activityLogs: ActivityEntry[];
  activityCount: number;
  appendActivity: (entry: ActivityEntry) => void;
  clearActivity: () => void;

  // Global toasts — non-blocking success/error/info feedback.
  toasts: Toast[];
  pushToast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: string) => void;

  // Module to preselect on entering /audit (set by the command
  // palette ⌘K). AuditLauncher consumes and clears it on mount.
  pendingModule: string | null;
  setPendingModule: (name: string | null) => void;

  // Pending prefill on entering /audit (set by the "Launch" action on a
  // kill-chain suggestion). Carries a module + params; AuditLauncher
  // applies it on mount and clears it.
  pendingPrefill: { module: string; params: Record<string, unknown> } | null;
  setPendingPrefill: (p: { module: string; params: Record<string, unknown> } | null) => void;

  // Operator session. "unknown" while /auth/status is checked at
  // startup; App.tsx does not mount the shell until this state resolves. A 401 on
  // any request (client.ts interceptor) also changes it to "anonymous",
  // so losing the session mid-use (expired cookie, password
  // changed in another tab) returns to login instead of
  // leaving the UI half-working and showing repeated error toasts.
  authStatus: "unknown" | "authenticated" | "anonymous";
  usingDefaultPassword: boolean;
  setAuthStatus: (authenticated: boolean, usingDefaultPassword?: boolean) => void;

  // Mobile navigation drawer (< sm, 640px): Sidebar becomes an off-canvas
  // overlay, hidden by default and toggled by the TopBar hamburger button.
  // Has no effect on desktop (Sidebar ignores this above sm).
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
}

export interface Toast {
  id: string;
  message: string;
  tone: "success" | "error" | "info";
  /** ms before auto-dismiss. 0 = remains until clicked. */
  timeout?: number;
}

export const useStore = create<RosarioStore>((set) => ({
  resetKey: 0,
  bumpResetKey: () => set((s) => ({ resetKey: s.resetKey + 1 })),

  activeCampaign: null,
  setActiveCampaign: (c) => set({ activeCampaign: c }),

  launcherDismissed: false,
  dismissLauncher: () => set({ launcherDismissed: true }),

  pinnedTopics: [],
  pinTopic: (t) =>
    set((s) => ({
      pinnedTopics: s.pinnedTopics.some(
        (p) => p.targetId === t.targetId && p.topic === t.topic
      )
        ? s.pinnedTopics
        : [...s.pinnedTopics, { ...t, id: crypto.randomUUID() }],
    })),
  unpinTopic: (id) => set((s) => ({ pinnedTopics: s.pinnedTopics.filter((p) => p.id !== id) })),
  clearPinned: () => set({ pinnedTopics: [] }),

  selectedTarget: null,
  setSelectedTarget: (t) => set({ selectedTarget: t }),

  activeSessionId: null,
  setActiveSessionId: (id) => set({ activeSessionId: id }),

  logsBySession: {},
  appendLog: (sessionId, entry) =>
    set((s) => {
      const cur = s.logsBySession[sessionId] ?? [];
      const next = [...cur, entry];
      let bySession = {
        ...s.logsBySession,
        // Per-session cap of 2,000 entries to avoid OOM in long sessions
        [sessionId]: next.length > 2000 ? next.slice(-2000) : next,
      };
      // Cap the number of distinct tracked sessions, not just the size of each
      // one): `clearLogs` is deliberately not called when a session ends (the
      // user should still be able to view the final log of a completed audit
      // ), so without this cap `logsBySession` grows without limit
      // throughout the SPA lifetime. Purge the oldest sessions (in insertion
      // order) when the cap is exceeded, keeping the most recent ones.
      const keys = Object.keys(bySession);
      const MAX_TRACKED_SESSIONS = 30;
      if (keys.length > MAX_TRACKED_SESSIONS) {
        const toEvict = keys.slice(0, keys.length - MAX_TRACKED_SESSIONS);
        bySession = { ...bySession };
        for (const k of toEvict) delete bySession[k];
      }
      return { logsBySession: bySession };
    }),
  clearLogs: (sessionId) =>
    set((s) => {
      const next = { ...s.logsBySession };
      delete next[sessionId];
      return { logsBySession: next };
    }),

  progressBySession: {},
  setProgress: (sessionId, fraction, stage) =>
    set((s) => ({
      progressBySession: { ...s.progressBySession, [sessionId]: { fraction, stage } },
    })),
  clearProgress: (sessionId) =>
    set((s) => {
      const next = { ...s.progressBySession };
      delete next[sessionId];
      return { progressBySession: next };
    }),

  activityLogs: [],
  activityCount: 0,
  appendActivity: (entry) =>
    set((s) => {
      const logs = s.activityLogs.slice(-499);
      logs.push(entry);
      return { activityLogs: logs, activityCount: s.activityCount + 1 };
    }),
  clearActivity: () => set({ activityLogs: [] }),

  toasts: [],
  pushToast: (t) => {
    const id = crypto.randomUUID();
    set((s) => ({ toasts: [...s.toasts, { ...t, id }] }));
    const timeout = t.timeout ?? 4000;
    if (timeout > 0) {
      setTimeout(() => {
        useStore.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
      }, timeout);
    }
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  pendingModule: null,
  setPendingModule: (name) => set({ pendingModule: name }),

  pendingPrefill: null,
  setPendingPrefill: (p) => set({ pendingPrefill: p }),

  authStatus: "unknown",
  usingDefaultPassword: false,
  setAuthStatus: (authenticated, usingDefaultPassword) =>
    set({
      authStatus: authenticated ? "authenticated" : "anonymous",
      usingDefaultPassword: usingDefaultPassword ?? false,
      ...(!authenticated && {
        activeCampaign: null, launcherDismissed: false, selectedTarget: null,
        activeSessionId: null, logsBySession: {}, progressBySession: {},
        activityLogs: [], activityCount: 0, pinnedTopics: [], pendingModule: null, pendingPrefill: null,
        mobileNavOpen: false, toasts: [],
      }),
    }),

  mobileNavOpen: false,
  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),
}));
