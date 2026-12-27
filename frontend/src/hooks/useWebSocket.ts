import { useEffect, useRef, useState } from "react";
import { WS_BASE } from "../api/client";
import { useStore } from "../store";
import type { LogEntry, ProgressEvent } from "../api/types";

export type WsStatus = "idle" | "connecting" | "open" | "closed" | "error";

// Upper limit for exponential reconnection backoff.
const MAX_BACKOFF_MS = 15000;

export function useWebSocket(sessionId: string | null) {
  const appendLog = useStore((s) => s.appendLog);
  const setProgress = useStore((s) => s.setProgress);
  const wsRef = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState<WsStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) { setStatus("idle"); return; }

    let disposed = false; // true when the effect is cleaned up: do not reconnect
    let attempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (disposed) return;
      setStatus("connecting");
      setError(null);
      const ws = new WebSocket(`${WS_BASE}/ws/logs/${sessionId}`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0; // reset backoff after a successful connection
        setStatus("open");
      };
      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as LogEntry | ProgressEvent;
          // The /ws/logs/{sid} channel mixes logs and progress events. They are
          // distinguished by `_kind === "progress"`. Progress events do NOT enter the
          // log panel (which would create visual noise); they only update the
          // progress bar shown below the status badge.
          if ((payload as ProgressEvent)._kind === "progress") {
            const p = payload as ProgressEvent;
            setProgress(sessionId, p.fraction, p.stage);
          } else {
            appendLog(sessionId, payload as LogEntry);
          }
        } catch {
          // unstructured message — ignore
        }
      };
      ws.onerror = () => {
        setStatus("error");
        setError("WebSocket error");
      };
      ws.onclose = (e) => {
        if (disposed) return; // close triggered by effect cleanup
        setStatus("closed");
        if (e.code !== 1000 && e.code !== 1005) setError(`closed (code ${e.code})`);
        // Reconnect with exponential backoff: handles Redis restarts or brief outages
        // network without needing to navigate away and back to restore the stream.
        const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt);
        attempt += 1;
        reconnectTimer = setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [sessionId, appendLog, setProgress]);

  return { wsRef, status, error };
}
