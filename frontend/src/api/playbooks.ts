import { api } from "./client";
import type { Playbook, PlaybookDef, PlaybookRun, PlaybookWrite } from "./types";

export const playbooksApi = {
  list: () => api.get<Playbook[]>("/api/v1/playbooks").then((r) => r.data),
  def: (id: string) => api.get<PlaybookDef>(`/api/v1/playbooks/defs/${id}`).then((r) => r.data),
  create: (body: PlaybookWrite) =>
    api.post<Playbook>("/api/v1/playbooks", body).then((r) => r.data),
  update: (id: string, body: PlaybookWrite) =>
    api.patch<Playbook>(`/api/v1/playbooks/${id}`, body).then((r) => r.data),
  remove: (id: string) => api.delete(`/api/v1/playbooks/${id}`),
  run: (playbook_id: string, target_id: string, confirm_risk = false) =>
    api.post<PlaybookRun>("/api/v1/playbooks/run", { playbook_id, target_id, confirm_risk }).then((r) => r.data),
  runs: () => api.get<PlaybookRun[]>("/api/v1/playbooks/runs").then((r) => r.data),
  getRun: (id: string) => api.get<PlaybookRun>(`/api/v1/playbooks/runs/${id}`).then((r) => r.data),
};
