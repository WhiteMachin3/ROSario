import { useEffect } from "react";
import { WS_BASE } from "../api/client";
import { useStore } from "../store";
import type { ActivityEntry } from "../api/types";

const RECONNECT_MS = 3000;

export function useActivityLog() {
  const appendActivity = useStore((s) => s.appendActivity);
  useEffect(() => {
    let socket: WebSocket;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    function connect() {
      if (disposed) return;
      const ws = new WebSocket(`${WS_BASE}/ws/activity`);
      socket = ws;
      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const entry: ActivityEntry = JSON.parse(event.data);
          if (typeof entry?.message === "string" && typeof entry.timestamp === "string"
              && typeof entry.source === "string") appendActivity(entry);
        } catch {
          // Ignore malformed frames.
        }
      };
      ws.onclose = () => {
        if (!disposed) retry = setTimeout(connect, RECONNECT_MS);
      };
      ws.onerror = () => ws.close();
    }

    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      socket.close();
    };
  }, [appendActivity]);
}
