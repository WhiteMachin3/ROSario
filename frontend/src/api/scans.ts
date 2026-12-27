import { api } from "./client";
import type { Scan, ScanWithTargets } from "./types";

export interface NetworkInterface {
  name: string;
  ip?: string;
  prefix?: number;
  network?: string;
  ipv4: string;
  cidr: string;
  is_default: boolean;
}

export const scansApi = {
  create: (cidr: string, iface: string = "eth0", safeMode = false) =>
    api.post<Scan>("/api/v1/scans", { cidr, interface: iface, safe_mode: safeMode }).then((r) => r.data),

  list: () => api.get<Scan[]>("/api/v1/scans").then((r) => r.data),

  get: (id: string) => api.get<ScanWithTargets>(`/api/v1/scans/${id}`).then((r) => r.data),

  delete: (id: string) => api.delete(`/api/v1/scans/${id}`),

  listInterfaces: () =>
    api
      .get<{ interfaces: NetworkInterface[] }>("/api/v1/scans/interfaces")
      .then((r) => r.data.interfaces),
};
