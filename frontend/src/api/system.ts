import type { AxiosRequestConfig } from "axios";
import { api } from "./client";

export interface NetworkInterface {
  name: string;
  ip: string;
  prefix: number;
  network: string;
  ipv4?: string;
  cidr?: string;
  is_default?: boolean;
}

export interface WorkerInfo {
  name: string;
  status: "online" | "offline";
  ros_version: "1" | "2" | null;
  queues: string[];
}

export interface DiskUsage {
  path: string;
  total_bytes: number;
  used_bytes: number;
  free_bytes: number;
  percent: number;
}

export interface SystemResources {
  cpu: {
    /** CPU usage between two /proc/stat samples. The first reading is null. */
    percent: number | null;
    count: number;
    load_avg: [number, number, number] | null;
  };
  memory: {
    total_bytes: number;
    available_bytes: number;
    used_bytes: number;
    percent: number;
  };
  swap: {
    total_bytes: number;
    used_bytes: number;
    percent: number;
  };
  disks: DiskUsage[];
  timestamp: number;
}

export interface SystemInfo {
  workers: WorkerInfo[];
  interfaces: NetworkInterface[];
  resources?: SystemResources;
}

export const systemApi = {
  info: (config?: AxiosRequestConfig) =>
    api.get<SystemInfo>("/api/v1/system/info", config).then(({ data }) => {
      // The API returns {} while host metrics are unavailable.
      const r = data.resources;
      if (!r?.cpu || !r.memory || !r.swap || !Array.isArray(r.disks)) {
        return { ...data, resources: undefined };
      }
      return data;
    }),
};
