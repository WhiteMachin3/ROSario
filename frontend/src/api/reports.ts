import type { AxiosRequestConfig } from "axios";
import { api } from "./client";
import type { AuditReport } from "./types";

/** A finding grouped by title and severity across the campaign. */
export interface AggregateFinding {
  title: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  occurrences: number;
  target_count: number;
  target_ips: string[];
}

/** One occurrence of a finding, linked to the affected target and report. */
export interface FindingOccurrence {
  target_ip: string;
  session_id: string;
  report_id: string;
  module: string;
}

/** A grouped finding with details for each occurrence. */
export interface DetailedFinding {
  title: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  occurrences: number;
  target_count: number;
  affected: FindingOccurrence[];
}

export const reportsApi = {
  downloadCampaign: (id: string, anonymize = false): Promise<void> =>
    reportsApi.download(
      `/api/v1/campaigns/${id}/report?format=pdf${anonymize ? "&anonymize=true" : ""}`,
      `campaign_${id.slice(0, 8)}${anonymize ? "_anon" : ""}.pdf`,
    ),

  downloadReport: (id: string, format: "pdf" | "md" | "html" | "json", anonymize = false): Promise<void> =>
    reportsApi.download(
      `/api/v1/reports/export/${id}?format=${format}${anonymize ? "&anonymize=true" : ""}`,
      `report_${id.slice(0, 8)}${anonymize ? "_anon" : ""}.${format}`,
    ),

  list: (severity?: string) =>
    api
      .get<AuditReport[]>("/api/v1/reports", { params: severity ? { severity } : {} })
      .then((r) => r.data),

  get: (id: string) => api.get<AuditReport>(`/api/v1/reports/${id}`).then((r) => r.data),

  bySession: (sessionId: string) =>
    api
      .get<AuditReport[]>("/api/v1/reports", { params: { session_id: sessionId } })
      .then((r) => r.data[0] ?? null),

  byTarget: (targetId: string) =>
    api.get<AuditReport[]>("/api/v1/reports", { params: { target_id: targetId } }).then((r) => r.data),

  /** Delete the report and the audit session that created it (irreversible). */
  delete: (id: string) => api.delete(`/api/v1/reports/${id}`).then(() => undefined),

  aggregate: (config?: AxiosRequestConfig) =>
    api
      .get<{ campaign_id: string; findings: AggregateFinding[] }>("/api/v1/reports/aggregate", config)
      .then((r) => r.data.findings),

  /** Vulnerability-centric view: deduplicated findings and affected hosts. */
  findings: (config?: AxiosRequestConfig) =>
    api
      .get<{ campaign_id: string; findings: DetailedFinding[] }>("/api/v1/findings", config)
      .then((r) => r.data.findings),

  /**
   * Download an export through XHR (instead of `<a download href=...>`) so the
   * UI can show a loading state. A large campaign PDF can take several seconds
   * to generate, while a plain `<a>` gives no feedback and appears unresponsive.
   */
  download: async (url: string, filename: string) => {
    const res = await api.get(url, { responseType: "blob" });
    const blobUrl = URL.createObjectURL(res.data as Blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(blobUrl);
  },
};
