import { useEffect, useState } from "react";
import { readPreference, savePreference } from "../../preferences";
import type { EntityKind } from "./nodeCards";

const prefix = "rosario:graph:";
const defaults: Record<EntityKind, boolean> = { ros: true, topic: true, service: true, action: true };

function initialVisibility() {
  const values = { ...defaults };
  try {
    const saved = JSON.parse(readPreference(prefix + "entityVis") ?? "null");
    for (const key of Object.keys(defaults) as EntityKind[]) {
      if (typeof saved?.[key] === "boolean") values[key] = saved[key];
    }
  } catch {
    /* Invalid preferences revert to the default. */
  }
  return values;
}

function useFlag(key: string) {
  const [enabled, setEnabled] = useState(() => readPreference(prefix + key) === "1");
  useEffect(() => savePreference(prefix + key, enabled ? "1" : "0"), [enabled, key]);
  return [enabled, setEnabled] as const;
}

export function useGraphPreferences() {
  const [vertical, setVertical] = useState(() => window.innerWidth < 640);
  const [severityFilter, setSeverityFilter] = useState("");
  const [namespace, setNamespace] = useState("");
  const [expandedNs, setExpandedNs] = useState<Set<string>>(new Set());
  const [fullscreen, setFullscreen] = useState(false);
  const [entityVis, setEntityVis] = useState(initialVisibility);
  const [groupByNs, setGroupByNs] = useFlag("groupByNs");
  const [autoRefresh, setAutoRefresh] = useFlag("autoRefresh");
  const [hideRosario, setHideRosario] = useFlag("hideRosario");
  const [viewMode, setViewMode] = useState<"graph" | "list">(() =>
    readPreference(prefix + "viewMode") === "list" ? "list" : "graph",
  );
  useEffect(() => savePreference(prefix + "entityVis", JSON.stringify(entityVis)), [entityVis]);
  useEffect(() => savePreference(prefix + "viewMode", viewMode), [viewMode]);
  return {
    vertical,
    setVertical,
    severityFilter,
    setSeverityFilter,
    namespace,
    setNamespace,
    expandedNs,
    setExpandedNs,
    fullscreen,
    setFullscreen,
    entityVis,
    setEntityVis,
    groupByNs,
    setGroupByNs,
    autoRefresh,
    setAutoRefresh,
    hideRosario,
    setHideRosario,
    viewMode,
    setViewMode,
  };
}
