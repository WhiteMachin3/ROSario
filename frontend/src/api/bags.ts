import { api } from "./client";

export interface BagTopic { name: string; type: string; count: number; hz: number }
export interface BagFinding { title: string; severity: string; description: string; evidence: string }

export interface BagResult {
  message_count?: number;
  duration_seconds?: number;
  topics?: BagTopic[];
  anomalies?: { topic: string; kind: string; detail: string }[];
  findings?: BagFinding[];
  severity?: string;
  summary?: string;
  truncated?: boolean;
  // playback
  published?: number;
  loops?: number;
  note?: string;
}

export interface BagJob {
  id: string;
  original_name: string;
  kind: "bag" | "db3";
  ros_version: "1" | "2";
  mode: "analyze" | "playback";
  status: "pending" | "running" | "done" | "failed";
  result: BagResult | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface UploadResult {
  filename: string;
  original_name: string;
  kind: "bag" | "db3";
  ros_version: "1" | "2";
  size: number;
}

export interface PlaybackOpts {
  speed?: number;
  loop?: boolean;
  duration_seconds?: number;
  ros_domain_id?: number;
  // Required only for ROS 1 bags: the rosmaster to publish to. Without it, ROS 1
  // playback would hang indefinitely because it did not know which master to
  // announce to. Ignored for ROS 2 bags, which use ros_domain_id.
  target_id?: string;
}

export const bagsApi = {
  upload: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    // The `api` instance defaults Content-Type to application/json. Without
    // disabling it here, axios detects the existing header and JSON-stringifies
    // FormData instead of sending multipart data (see axios/lib/defaults/index.js:
    // transformRequest passes FormData through only when Content-Type is not JSON).
    // The backend then received no actual `file` and returned 422 "field required"
    // even for a valid upload. `undefined` removes the header so the browser can
    // set the correct `multipart/form-data; boundary=...` value.
    return api
      .post<UploadResult>("/api/v1/bags/upload", fd, { headers: { "Content-Type": undefined } })
      .then((r) => r.data);
  },
  analyze: (filename: string, original_name: string) =>
    api.post<BagJob>("/api/v1/bags/analyze", { filename, original_name }).then((r) => r.data),
  playback: (filename: string, original_name: string, opts: PlaybackOpts) =>
    api.post<BagJob>("/api/v1/bags/playback", { filename, original_name, ...opts }).then((r) => r.data),
  jobs: () => api.get<BagJob[]>("/api/v1/bags/jobs").then((r) => r.data),
};
