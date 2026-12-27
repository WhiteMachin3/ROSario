import { api } from "./client";
import type { PayloadEntry } from "./types";

export interface PayloadCreate {
  message_type: string;
  name: string;
  description?: string;
  payload: Record<string, unknown>;
}

export interface PayloadUpdate {
  name?: string;
  description?: string;
  payload?: Record<string, unknown>;
}

export const payloadsApi = {
  list: (message_type?: string) =>
    api.get<PayloadEntry[]>("/api/v1/payloads", {
      params: message_type ? { message_type } : undefined,
    }).then((r) => r.data),

  create: (body: PayloadCreate) =>
    api.post<PayloadEntry>("/api/v1/payloads", body).then((r) => r.data),

  update: (id: string, body: PayloadUpdate) =>
    api.patch<PayloadEntry>(`/api/v1/payloads/${id}`, body).then((r) => r.data),

  remove: (id: string) =>
    api.delete(`/api/v1/payloads/${id}`),
};
