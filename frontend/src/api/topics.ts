import { api } from "./client";

export interface TopicSubscribeRequest {
  target_id: string;
  topic: string;
  message_type: string;
  duration_seconds?: number;
  rate_hz?: number;
}

export interface TopicSubscribeResponse {
  subscription_id: string;
  ros_version: string;
  channel: string;
}

export interface TopicMessage {
  subscription_id: string;
  topic: string;
  timestamp: number;
  seq: number;
  payload: {
    // "error" here means a SERIALIZATION failure for one specific message (image not
    // decodable, malformed PointCloud2, etc.), nested in the normal envelope.
    _kind: "generic" | "image" | "laserscan" | "pointcloud" | "error";
    [key: string]: unknown;
  };
}

/** STREAM end/error signal (not an individual message): the backend/workers emit it
 * are published as a top-level object, NOT wrapped in `payload` — it never includes
 * the `payload` field (unlike TopicMessage). */
export interface TopicStreamSentinel {
  _kind: "end" | "error";
  received?: number;
  error?: string;
}

export type TopicStreamFrame = TopicMessage | TopicStreamSentinel;

export const topicsApi = {
  subscribe: (body: TopicSubscribeRequest) =>
    api.post<TopicSubscribeResponse>("/api/v1/topics/subscribe", body).then((r) => r.data),
  cancel: (subscriptionId: string) =>
    api.delete(`/api/v1/topics/subscribe/${subscriptionId}`).catch(() => {}),
};
