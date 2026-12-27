import { createContext, useContext, useEffect, useRef, useState } from "react";
import { annotationsApi, type AnnotationStatus } from "../api/annotations";
import { qk, useServerCache } from "./queries";

type Patch = Parameters<typeof annotationsApi.patch>[1];

export const AnnotationEditsContext = createContext<ReturnType<typeof useSessionEdits> | null>(null);

export function useAnnotationEdits() {
  const edits = useContext(AnnotationEditsContext);
  if (!edits) throw new Error("Missing AnnotationEditsProvider");
  return edits;
}

export function useSessionEdits() {
  const session = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    return () => controller.abort();
  }, []);

  const qc = useServerCache();
  const writes = useRef(new Map<string, Promise<void>>());
  const [pending, setPending] = useState<Record<string, AnnotationStatus | undefined>>({});

  function save(hash: string, patch: Patch) {
    const signal = session.current?.signal;
    if (!signal || signal.aborted) return Promise.resolve();
    // Preserve edit order for one finding without delaying unrelated cards.
    setPending((prev) => ({ ...prev, [hash]: patch.status ?? prev[hash] }));
    const previous = writes.current.get(hash) ?? Promise.resolve();
    const write = previous.then(async () => {
      if (signal.aborted) return;
      try {
        await annotationsApi.patch(hash, patch, signal);
      } catch {
        // The API interceptor reports the failure. Keep the last confirmed
        // server value in the cache and leave any draft in the editor.
        return;
      }
      if (signal.aborted) return;
      await Promise.all([
        qc.invalidateQueries({ queryKey: qk.reports }),
        ...(patch.status ? [qc.invalidateQueries({ queryKey: qk.findings })] : []),
      ]);
    }).finally(() => {
      if (writes.current.get(hash) !== write) return;
      writes.current.delete(hash);
      setPending((prev) => {
        const next = { ...prev };
        delete next[hash];
        return next;
      });
    });
    writes.current.set(hash, write);
    return write;
  }

  return { pending, save };
}
