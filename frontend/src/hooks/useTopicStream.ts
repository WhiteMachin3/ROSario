import { useEffect, useRef, useState } from "react";
import { topicsApi, type TopicMessage, type TopicStreamFrame } from "../api/topics";
import { WS_BASE } from "../api/client";

export interface TopicStreamStats {
  count: number;
  lastSeq: number;
  msgPerSec: number;
  lastMessage: TopicMessage | null;
  status: "connecting" | "streaming" | "ended" | "error";
  error?: string;
}

/**
 * Subscribe to a topic over WebSocket and buffer live messages.
 *
 * Requests a backend subscription, opens the WebSocket, and collects message,
 * sequence, and rate statistics. Coalesce renders with requestAnimationFrame
 * to avoid overwhelming React on high-frequency topics. Cancel the subscription
 * on unmount unless it has already ended (avoids a redundant revoke).
 */
export function useTopicStream(
  targetId: string,
  topic: string,
  messageType: string,
): TopicStreamStats {
  const [stats, setStats] = useState<TopicStreamStats>({
    count: 0,
    lastSeq: -1,
    msgPerSec: 0,
    lastMessage: null,
    status: "connecting",
  });
  const counterRef = useRef({ count: 0, windowStart: Date.now(), windowCount: 0 });
  const pendingRef = useRef<{ msg: TopicMessage; rate: number } | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let subscriptionId: string | null = null;
    let ended = false;  // Flag to avoid redundant cancel() after "end"

    // Backend cap: subscription `duration_seconds` ranges from 1 to 600s
    // (`backend/app/routers/topics.py`). A lower fixed value would end the stream
    // early and appear to cut off after a few messages on a low-frequency topic.
    // Automatically reconnect on the duration "end" sentinel while this
    // component remains mounted, providing a continuous stream without asking
    // the user to reopen the panel.
    const DURATION_SECONDS = 600;

    async function connect() {
      try {
        const sub = await topicsApi.subscribe({
          target_id: targetId,
          topic,
          message_type: messageType,
          duration_seconds: DURATION_SECONDS,
        });
        if (!active) {
          topicsApi.cancel(sub.subscription_id);
          return;
        }
        subscriptionId = sub.subscription_id;
        ended = false;
        ws = new WebSocket(`${WS_BASE}/ws/topics/${sub.subscription_id}`);

        ws.onopen = () => setStats((s) => ({ ...s, status: "streaming" }));

        ws.onmessage = (event) => {
          try {
            const raw: TopicStreamFrame = JSON.parse(event.data);
            // Stream sentinel (end/error): top-level object with NO `payload`.
            // A real TopicMessage ALWAYS includes `payload`.
            if (!("payload" in raw)) {
              if (raw._kind === "end") {
                ended = true;
                if (active) { connect(); } else { setStats((s) => ({ ...s, status: "ended" })); }
                return;
              }
              if (raw._kind === "error") {
                ended = true;
                ws?.close();
                setStats((s) => ({ ...s, status: "error", error: String(raw.error ?? "error") }));
                return;
              }
              return; // unknown sentinel: ignore instead of treating it as a message
            }
            const msg: TopicMessage = raw;
            // Serialization error for THIS message (nested in payload): do not
            // end the stream (the worker already falls back to "generic" in most
            // of cases — this only applies to genuinely unrecoverable failures
            // for ONE message). Continue treating it as a normal message so
            // PayloadRenderer can display it (with its own error fallback) in
            // stead of setting the entire stream to status="error" and stopping the subscription.
            counterRef.current.count += 1;
            counterRef.current.windowCount += 1;
            const now = Date.now();
            const elapsed = (now - counterRef.current.windowStart) / 1000;
            let rate = 0;
            if (elapsed >= 1.0) {
              rate = counterRef.current.windowCount / elapsed;
              counterRef.current.windowStart = now;
              counterRef.current.windowCount = 0;
            }
            pendingRef.current = { msg, rate };
            if (rafRef.current === null) {
              rafRef.current = requestAnimationFrame(() => {
                rafRef.current = null;
                const p = pendingRef.current;
                if (!p) return;
                setStats((s) => ({
                  ...s,
                  count: counterRef.current.count,
                  lastSeq: p.msg.seq,
                  msgPerSec: p.rate > 0 ? p.rate : s.msgPerSec,
                  lastMessage: p.msg,
                }));
              });
            }
          } catch { /* ignore malformed frames */ }
        };

        ws.onerror = () => setStats((s) => ({ ...s, status: "error", error: "WebSocket error" }));
        ws.onclose = () => {
          // Unexpected close (not preceded by the "end" sentinel): this is a real
          // disconnect; do not renew, to avoid looping against a down target.
          if (active && !ended) setStats((s) => (s.status === "streaming" ? { ...s, status: "ended" } : s));
        };
      } catch (e) {
        if (active) setStats((s) => ({ ...s, status: "error", error: e instanceof Error ? e.message : "subscribe failed" }));
      }
    }

    connect();

    return () => {
      active = false;
      ws?.close();
      // Cancel only if the subscription did not end on its own (avoids revoking
      // for an already completed task and a redundant publish to Redis).
      if (subscriptionId && !ended) topicsApi.cancel(subscriptionId);
      if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    };
  }, [targetId, topic, messageType]);

  return stats;
}
