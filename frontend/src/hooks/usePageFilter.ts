import { useState } from "react";
import { useStore } from "../store";

// Session-only filters. Discard values on a campaign change, reset or sign-out.
const filters = new Map<string, string>();
const unsubscribe = useStore.subscribe((next, prev) => {
  if (
    next.activeCampaign?.id !== prev.activeCampaign?.id ||
    next.resetKey !== prev.resetKey ||
    next.authStatus !== prev.authStatus
  )
    filters.clear();
});

if (import.meta.hot) import.meta.hot.dispose(unsubscribe);

export function usePageFilter<T extends string = string>(key: string, initial: T) {
  const scope = useStore((s) => [s.activeCampaign?.id, s.resetKey, s.authStatus].join("/"));
  const [state, setState] = useState(() => ({
    scope,
    value: (filters.get(key) as T | undefined) ?? initial,
  }));
  function update(value: T) {
    filters.set(key, value);
    setState({ scope, value });
  }
  return [scope === state.scope ? state.value : initial, update] as const;
}
