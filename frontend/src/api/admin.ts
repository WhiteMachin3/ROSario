import { api } from "./client";

export interface ResetResult {
  status: string;
  deleted: {
    scans: number;
    targets: number;
    audits: number;
    reports: number;
    campaigns: number;
    bag_jobs: number;
    playbook_runs: number;
    annotations: number;
    revoked_tasks: number;
    redis_keys_purged: number;
    pcaps_purged?: number;
    bags_purged?: number;
  };
}

export interface WorkerStats {
  name: string;
  status: "online" | "offline";
  ros_version: "1" | "2" | null;
  queues: string[];
  concurrency: number | null;
  processes: number[];
  active_tasks: number;
  scheduled_tasks: number;
  reserved_tasks: number;
  total_completed: Record<string, number>;
  pid: number | null;
  broker: string | null;
}

export interface RedisBreakdownEntry {
  pattern: string;
  count: number;
}

export interface RedisStats {
  used_memory_bytes: number;
  used_memory_human: string;
  maxmemory_bytes: number | null;
  keys_total: number;
  keys_with_ttl: number;
  avg_ttl_seconds: number;
  breakdown: Record<string, RedisBreakdownEntry>;
}

export interface OrphanSession {
  id: string;
  celery_task_id: string;
  celery_state: string;
  age_seconds: number;
  module_name?: string;
  cidr?: string;
}

export interface OrphanSessions {
  audits: OrphanSession[];
  scans: OrphanSession[];
  count: number;
}

export interface RecentError {
  timestamp: string;
  level: "warning" | "error";
  source: string;
  source_id: string;
  message: string;
}

export type PurgePatternLabel =
  | "celery_task_meta"
  | "logs_per_session"
  | "activity_history"
  | "topic_subscriptions";

export const adminApi = {
  reset: () =>
    api.post<ResetResult>("/api/v1/admin/reset").then((r) => r.data),

  workersStats: () =>
    api.get<{ workers: WorkerStats[]; error?: string }>("/api/v1/admin/workers/stats").then((r) => r.data),

  restartWorker: (name: string) =>
    api.post<{ status: string; worker: string }>(
      `/api/v1/admin/workers/${encodeURIComponent(name)}/restart`,
    ).then((r) => r.data),

  redisStats: () =>
    api.get<RedisStats>("/api/v1/admin/redis/stats").then((r) => r.data),

  redisPurge: (label: PurgePatternLabel) =>
    api.post<{ status: string; pattern: string; purged: number }>(
      `/api/v1/admin/redis/purge?pattern_label=${label}`,
    ).then((r) => r.data),

  orphanSessions: () =>
    api.get<OrphanSessions>("/api/v1/admin/orphan-sessions").then((r) => r.data),

  killOrphans: () =>
    api.post<{ status: string; affected: { audits: number; scans: number } }>(
      "/api/v1/admin/orphan-sessions/kill",
    ).then((r) => r.data),

  recentErrors: (limit = 20) =>
    api.get<{ events: RecentError[]; count: number }>(
      `/api/v1/admin/errors?limit=${limit}`,
    ).then((r) => r.data),
};
