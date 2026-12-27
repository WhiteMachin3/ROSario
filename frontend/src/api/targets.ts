import { api } from "./client";
import type { Target } from "./types";

type Severity = "info" | "low" | "medium" | "high" | "critical";

export interface SeverityMap {
  topics: Record<string, Severity>;
  services: Record<string, Severity>;
  nodes: Record<string, Severity>;
  overall: Severity | null;
  security_score?: number | null;  // 0–100, or null if the target has not been evaluated
}

export interface LivenessResult {
  reachable: boolean;
  checked_at: string;
  last_seen_at: string | null;
  rtt_ms: number | null;
  method: string | null;
}

export interface ServiceProbeResult {
  exists: boolean;
  error?: string;
  checked_at: string;
}

export const targetsApi = {
  list: () => api.get<Target[]>("/api/v1/targets").then((r) => r.data),
  get: (id: string) => api.get<Target>(`/api/v1/targets/${id}`).then((r) => r.data),
  refreshGraph: (id: string) =>
    api.post<{ task_id: string }>(`/api/v1/targets/${id}/graph-refresh`).then((r) => r.data),
  severityMap: (id: string) =>
    api.get<SeverityMap>(`/api/v1/targets/${id}/severity_map`).then((r) => r.data),
  checkLiveness: (id: string) =>
    api.post<LivenessResult>(`/api/v1/targets/${id}/liveness`).then((r) => r.data),
  setWatch: (id: string, enabled: boolean) =>
    api
      .patch<{ watch_enabled: boolean }>(`/api/v1/targets/${id}/watch`, { enabled })
      .then((r) => r.data),
  probeService: (id: string, serviceName: string) =>
    api
      .post<ServiceProbeResult>(`/api/v1/targets/${id}/services/probe`, { service_name: serviceName })
      .then((r) => r.data),
};
