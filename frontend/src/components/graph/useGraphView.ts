import { useMemo } from "react";
import type { ComputationGraph } from "../../api/types";
import type { SeverityMap } from "../../api/targets";
import { buildFlow, filterAndCluster } from "./graphLayout";
import { namespaceOf } from "./nodeCards";
import type { useGraphPreferences } from "./useGraphPreferences";
import { useRouting } from "./useRouting";

interface Options {
  graph: ComputationGraph | null;
  severity: SeverityMap | null;
  searchQuery: string;
  selectedId?: string;
  hoveredId: string | null;
  isolated: boolean;
  settings: ReturnType<typeof useGraphPreferences>;
}

export function useGraphView({ graph, severity, searchQuery, selectedId, hoveredId, isolated, settings }: Options) {
  const { vertical, entityVis, expandedNs, hideRosario, groupByNs, severityFilter, namespace, fullscreen } = settings;
  const flow = useMemo(
    () => (graph ? buildFlow({ graph, severity, searchQuery }) : { nodes: [], edges: [] }),
    [graph, severity, searchQuery],
  );

  // Apply entity-type filters + namespace clustering.
  const namespaces = useMemo(
    () => Array.from(new Set(flow.nodes.map((n) => namespaceOf(String(n.data.label))))).sort(),
    [flow],
  );
  const ungrouped = useMemo(
    () => filterAndCluster({ flow, entityVis, groupByNs: false, expandedNs, hideRosario, severityFilter, namespace }),
    [flow, entityVis, expandedNs, hideRosario, severityFilter, namespace],
  );
  const listIds = useMemo(() => new Set(ungrouped.nodes.map((n) => n.id)), [ungrouped]);
  const visibleFlow = useMemo(
    () => (groupByNs ? filterAndCluster({ flow: ungrouped, entityVis, groupByNs, expandedNs }) : ungrouped),
    [ungrouped, entityVis, groupByNs, expandedNs],
  );

  const related = useMemo(() => {
    const byId = new Map(visibleFlow.nodes.map((n) => [n.id, n]));
    return visibleFlow.edges.flatMap((e) => {
      if (e.target !== selectedId && e.source !== selectedId) return [];
      const incoming = e.target === selectedId;
      const node = byId.get(incoming ? e.source : e.target);
      return node ? [{ node, incoming }] : [];
    });
  }, [visibleFlow, selectedId]);
  const subgraph = useMemo(() => {
    if (!isolated || !selectedId) return visibleFlow;
    const ids = new Set([selectedId, ...related.map((r) => r.node.id)]);
    return {
      nodes: visibleFlow.nodes.filter((n) => ids.has(n.id)),
      edges: visibleFlow.edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
    };
  }, [isolated, selectedId, related, visibleFlow]);
  const filteredFlow = useRouting(subgraph, vertical);
  // Focus: neighbors of the hovered node (preferred) or the node selected by click.
  // Automatic highlighting on click removes surrounding clutter without needing to
  // keep the pointer over the node.
  const focusId = hoveredId && filteredFlow.nodes.some((n) => n.id === hoveredId) ? hoveredId : selectedId;
  const neighbors = useMemo(() => {
    if (!focusId) return null;
    const ns = new Set<string>([focusId]);
    for (const e of filteredFlow.edges) {
      if (e.source === focusId) ns.add(e.target);
      if (e.target === focusId) ns.add(e.source);
    }
    return ns;
  }, [focusId, filteredFlow.edges]);

  // Apply dynamic hover/selection dimming to the filtered flow.
  // In full screen, disable animated edges; React Flow’s SVG dash
  // animation is the most expensive part of panning/zooming large graphs.
  const renderedFlow = useMemo(() => {
    const base = !neighbors
      ? { ...filteredFlow }
      : {
          nodes: filteredFlow.nodes.map((n) => ({
            ...n,
            data: { ...n.data, dimmed: !neighbors.has(n.id) || (n.data as { dimmed?: boolean })?.dimmed },
          })),
          edges: filteredFlow.edges.map((e) => ({
            ...e,
            style: {
              ...e.style,
              opacity: neighbors.has(e.source) && neighbors.has(e.target) ? 1 : 0.08,
            },
          })),
        };
    if (selectedId) base.nodes = base.nodes.map((n) => ({ ...n, selected: n.id === selectedId }));
    if (!fullscreen) return base;
    return {
      ...base,
      edges: base.edges.map((e) => (e.animated ? { ...e, animated: false } : e)),
    };
  }, [filteredFlow, neighbors, fullscreen, selectedId]);

  return { namespaces, listIds, visibleFlow, related, filteredFlow, renderedFlow };
}
