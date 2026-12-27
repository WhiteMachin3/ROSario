import type { AxiosRequestConfig } from "axios";
import { api } from "./client";
import type { AuditCreate, AuditSession, GraphDiff } from "./types";

/** Module manifest as exposed by the backend (structural source of truth). */
export interface ModuleManifest {
  name: string;
  ros_version: string;
  phase: string;
  description: string;
  required_params: string[];
  optional_params: string[];
  default_duration?: number;
  queue?: string;
}

export const auditsApi = {
  create: (body: AuditCreate, config?: AxiosRequestConfig) =>
    api.post<AuditSession>("/api/v1/audits", body, config).then((r) => r.data),

  list: (config?: AxiosRequestConfig) =>
    api.get<AuditSession[]>("/api/v1/audits", config).then((r) => r.data),

  modules: (config?: AxiosRequestConfig) =>
    api.get<{ modules: ModuleManifest[] }>("/api/v1/audits/modules", config).then((r) => r.data.modules),

  get: (id: string) => api.get<AuditSession>(`/api/v1/audits/${id}`).then((r) => r.data),

  cancel: (id: string) => api.post(`/api/v1/audits/${id}/cancel`),

  /** Revert a reversible attack. */
  revert: (sessionId: string) => api.post(`/api/v1/audits/${sessionId}/revert`).then((r) => r.data),

  /** Graph diff from before and after the module. */
  graphDiff: (sessionId: string) =>
    api.get<GraphDiff>(`/api/v1/audits/${sessionId}/graph-diff`).then((r) => r.data),

  pcapUrl: (sessionId: string) => `/api/v1/audits/${sessionId}/pcap`,
  bagUrl: (sessionId: string) => `/api/v1/audits/${sessionId}/bag`,
  logsUrl: (sessionId: string, format: "json" | "txt" = "txt") =>
    `/api/v1/audits/${sessionId}/logs?format=${format}`,
};
