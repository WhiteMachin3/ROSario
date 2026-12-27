import { api } from "./client";
import type { Campaign, CampaignCreate, CampaignPatch } from "./types";

export const campaignsApi = {
  list: (signal?: AbortSignal) => api.get<Campaign[]>("/api/v1/campaigns", { signal }).then((r) => r.data),
  active: () => api.get<Campaign>("/api/v1/campaigns/active").then((r) => r.data),
  get: (id: string) => api.get<Campaign>(`/api/v1/campaigns/${id}`).then((r) => r.data),
  create: (body: CampaignCreate) =>
    api.post<Campaign>("/api/v1/campaigns", body).then((r) => r.data),
  patch: (id: string, body: CampaignPatch) =>
    api.patch<Campaign>(`/api/v1/campaigns/${id}`, body).then((r) => r.data),
  activate: (id: string) =>
    api.post<Campaign>(`/api/v1/campaigns/${id}/activate`).then((r) => r.data),
  close: (id: string) =>
    api.post<Campaign>(`/api/v1/campaigns/${id}/close`).then((r) => r.data),
  delete: (id: string) =>
    api.delete<{ status: string; deleted: CampaignDeleteCounts }>(
      `/api/v1/campaigns/${id}`
    ).then((r) => r.data),
  revertAll: (id: string) =>
    api.post<RevertAllResult>(`/api/v1/campaigns/${id}/revert-all`).then((r) => r.data),
};

export interface RevertAllResult {
  campaign_id: string;
  reverted_count: number;
  reverted_session_ids: string[];
  skipped: { session_id: string; module_name: string; reason: string }[];
  failed: { session_id: string; module_name: string; reason: string }[];
}

export interface CampaignDeleteCounts {
  scans: number;
  audits: number;
  reports: number;
  targets: number;
  revoked_tasks: number;
}
