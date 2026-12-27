import { useLanguage } from "../i18n";
import { graphControls, interpolate } from "../i18n/catalog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  ReactFlow, Background, Controls,
  type Node, type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { toPng } from "html-to-image";
import { RefreshCw, Swords, Search, Download, X, Maximize } from "lucide-react";
import { targetsApi, type SeverityMap } from "../api/targets";
import { useStore } from "../store";
import TopicInspector from "../components/topics/TopicInspector";
import GraphListView from "../components/graph/GraphListView";
import type { ComputationGraph, Target } from "../api/types";
// Graph components (node cards, layout, and panels) in separate modules:
import { NODE_TYPES, type EntityKind, KIND_COLOR, namespaceOf } from "../components/graph/nodeCards";
import { buildFlow, filterAndCluster, diffGraphs, isGraphDiffEmpty, summarizeGraphDiff } from "../components/graph/graphLayout";
import { TargetPicker, DetailDrawer, StatsOverlay, Legend } from "../components/graph/panels";
import { SegmentedControl } from "../components/ui";

// ── Main page ─────────────────────────────────────────────────────────────────

export default function GraphPage() {
  const { language, text } = useLanguage();
  const { targetId: paramId } = useParams();
  const navigate = useNavigate();
  const entityLabels: Record<EntityKind, string> = {
    ros: text.graphNodesFilter,
    topic: text.graphTopicsFilter,
    service: text.graphServicesFilter,
    action: text.graphActionsFilter,
  };

  const selectedTarget = useStore((s) => s.selectedTarget);
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const resetKey = useStore((s) => s.resetKey);
  const pinTopic = useStore((s) => s.pinTopic);

  const [allTargets, setAllTargets] = useState<Target[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(true);
  const [graph, setGraph] = useState<ComputationGraph | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedNode, setSelectedNode] = useState<Node | null>(null);
  const [inspecting, setInspecting] = useState<{ topic: string; type: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [severity, setSeverity] = useState<SeverityMap | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [probingService, setProbingService] = useState<string | null>(null);
  // Entity filters + namespace clustering — persisted in localStorage
  const [entityVis, setEntityVis] = useState<Record<EntityKind, boolean>>(() => {
    try {
      const raw = localStorage.getItem("rosario:graph:entityVis");
      if (raw) return { ros: true, topic: true, service: true, action: true, ...JSON.parse(raw) };
    } catch { /* ignore */ }
    return { ros: true, topic: true, service: true, action: true };
  });
  const [groupByNs, setGroupByNs] = useState<boolean>(() => {
    try { return localStorage.getItem("rosario:graph:groupByNs") === "1"; } catch { return false; }
  });
  // Hide temporary ROS nodes created by ROSario modules
  // while an attack runs; real topics and services are unaffected.
  const [hideRosario, setHideRosario] = useState<boolean>(() => {
    try { return localStorage.getItem("rosario:graph:hideRosario") === "1"; } catch { return false; }
  });
  // Auto-refresh: reread the persisted graph every AUTO_REFRESH_INTERVAL_MS
  // (without starting another recon — that is what "Refresh" does) and notify if it changed
  // since the last read. Off by default; this is opt-in, not continuous polling
  // that surprises users when the page opens.
  const [autoRefresh, setAutoRefresh] = useState<boolean>(() => {
    try { return localStorage.getItem("rosario:graph:autoRefresh") === "1"; } catch { return false; }
  });
  const [expandedNs, setExpandedNs] = useState<Set<string>>(new Set());
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  // Alternative to the canvas: namespace list/tree for quick analysis.
  const [viewMode, setViewMode] = useState<"graph" | "list">(() => {
    try { return (localStorage.getItem("rosario:graph:viewMode") as "graph" | "list") ?? "graph"; }
    catch { return "graph"; }
  });
  useEffect(() => {
    try { localStorage.setItem("rosario:graph:viewMode", viewMode); } catch { /* ignore */ }
  }, [viewMode]);
  useEffect(() => {
    try { localStorage.setItem("rosario:graph:entityVis", JSON.stringify(entityVis)); } catch { /* ignore */ }
  }, [entityVis]);
  useEffect(() => {
    try { localStorage.setItem("rosario:graph:groupByNs", groupByNs ? "1" : "0"); } catch { /* ignore */ }
  }, [groupByNs]);
  useEffect(() => {
    try { localStorage.setItem("rosario:graph:hideRosario", hideRosario ? "1" : "0"); } catch { /* ignore */ }
  }, [hideRosario]);
  useEffect(() => {
    try { localStorage.setItem("rosario:graph:autoRefresh", autoRefresh ? "1" : "0"); } catch { /* ignore */ }
  }, [autoRefresh]);

  // Full screen: ESC exits; lock body scrolling while active.
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFullscreen(false); };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [fullscreen]);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoRefreshRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flowWrapperRef = useRef<HTMLDivElement>(null);
  const flowInstanceRef = useRef<ReactFlowInstance | null>(null);
  // Latest graph read, used to diff against the next one (auto-refresh
  // and manual refresh). Ref, not state: the interval needs the
  // latest value without being recreated on every `graph` change.
  const graphRef = useRef<ComputationGraph | null>(null);
  useEffect(() => { graphRef.current = graph; }, [graph]);

  const AUTO_REFRESH_INTERVAL_MS = 15000;

  const effectiveId = paramId ?? selectedTarget?.id ?? null;

  useEffect(() => {
    setTargetsLoading(true);
    targetsApi.list().then(setAllTargets).finally(() => setTargetsLoading(false));
  }, [resetKey]);

  useEffect(() => {
    if (!effectiveId) { setGraph(null); setSeverity(null); return; }
    // New target: do not diff against the previous target graph.
    graphRef.current = null;
    setGraphLoading(true);
    setSelectedNode(null);
    Promise.all([
      targetsApi.get(effectiveId),
      targetsApi.severityMap(effectiveId).catch(() => null),
    ]).then(([t, sev]) => {
      setSelectedTarget(t);
      setGraph(t.graph_json ?? null);
      setSeverity(sev);
      setGraphLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveId, resetKey]);

  // Show a toast if the graph changed since the last known read —
  // ignores "rosario_*" nodes by default (see `diffGraphs`): their appearance
  // or disappear during an injection attack is expected noise,
  // is not a real robot change.
  const notifyGraphDiff = useCallback((ip: string, prev: ComputationGraph | null, next: ComputationGraph) => {
    if (!prev) return;
    const diff = diffGraphs(prev, next);
    if (isGraphDiffEmpty(diff)) return;
    useStore.getState().pushToast({ message: interpolate(text.graphUpdated, { target: ip, summary: summarizeGraphDiff(diff, language) }), tone: "info" });
  }, [language, text]);

  // Reread the persisted graph (without starting new reconnaissance) — used by
  // periodic auto-refresh. Failures are silent; a failed tick must not
  // interrupting polling or showing an intrusive error.
  const pollGraphOnce = useCallback(async () => {
    if (!effectiveId) return;
    try {
      const [t, sev] = await Promise.all([
        targetsApi.get(effectiveId),
        targetsApi.severityMap(effectiveId).catch(() => null),
      ]);
      const newGraph = t.graph_json ?? null;
      if (newGraph) notifyGraphDiff(t.ip, graphRef.current, newGraph);
      setSelectedTarget(t);
      setGraph(newGraph);
      setSeverity(sev);
    } catch {
      /* silent — retry on the next tick */
    }
  }, [effectiveId, notifyGraphDiff, setSelectedTarget]);

  useEffect(() => {
    if (!autoRefresh || !effectiveId) {
      if (autoRefreshRef.current) { clearInterval(autoRefreshRef.current); autoRefreshRef.current = null; }
      return;
    }
    autoRefreshRef.current = setInterval(pollGraphOnce, AUTO_REFRESH_INTERVAL_MS);
    return () => {
      if (autoRefreshRef.current) { clearInterval(autoRefreshRef.current); autoRefreshRef.current = null; }
    };
  }, [autoRefresh, effectiveId, pollGraphOnce]);

  // Check on demand whether a service still exists (without invoking it)
  // and update its local `last_seen_at` immediately, without waiting for a
  // full recon — same pattern as target liveness.
  const handleProbeService = useCallback(async (serviceName: string) => {
    if (!effectiveId) return;
    setProbingService(serviceName);
    try {
      const result = await targetsApi.probeService(effectiveId, serviceName);
      if (result.exists) {
        setGraph((g) => {
          if (!g) return g;
          return {
            ...g,
            services: g.services.map((s) =>
              s.name === serviceName ? { ...s, last_seen_at: result.checked_at } : s
            ),
          };
        });
        useStore.getState().pushToast({ message: interpolate(text.serviceProbeExists, { service: serviceName }), tone: "success" });
      } else {
        useStore.getState().pushToast({ message: interpolate(text.serviceProbeGone, { service: serviceName }), tone: "error" });
      }
    } catch {
      useStore.getState().pushToast({ message: text.serviceProbeFailed, tone: "error" });
    } finally {
      setProbingService(null);
    }
  }, [effectiveId, text]);

  const handleSelectTarget = useCallback((t: Target) => {
    setSelectedTarget(t);
    setSelectedNode(null);
    navigate(`/graph/${t.id}`, { replace: true });
  }, [navigate, setSelectedTarget]);

  const handleRefresh = useCallback(async () => {
    if (!effectiveId) return;
    setRefreshing(true);
    setSelectedNode(null);
    await targetsApi.refreshGraph(effectiveId);
    let attempts = 0;
    pollRef.current = setInterval(async () => {
      attempts++;
      const [t, sev] = await Promise.all([
        targetsApi.get(effectiveId),
        targetsApi.severityMap(effectiveId).catch(() => null),
      ]);
      if (t.graph_json || attempts >= 10) {
        clearInterval(pollRef.current!);
        pollRef.current = null;
        const newGraph = t.graph_json ?? null;
        if (newGraph) notifyGraphDiff(t.ip, graphRef.current, newGraph);
        setSelectedTarget(t);
        setGraph(newGraph);
        setSeverity(sev);
        setRefreshing(false);
      }
    }, 3000);
  }, [effectiveId, notifyGraphDiff, setSelectedTarget]);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  const flow = useMemo(
    () => (graph ? buildFlow({ graph, severity, searchQuery }) : { nodes: [], edges: [] }),
    [graph, severity, searchQuery],
  );

  // Apply entity-type filters + namespace clustering.
  const filteredFlow = useMemo(
    () => filterAndCluster({ flow, entityVis, groupByNs, expandedNs, hideRosario }),
    [flow, entityVis, groupByNs, expandedNs, hideRosario],
  );

  // Focus: neighbors of the hovered node (preferred) or the node selected by click.
  // Automatic highlighting on click removes surrounding clutter without needing to
  // keep the pointer over the node.
  const focusId = hoveredId ?? selectedNode?.id ?? null;
  const neighbors = useMemo(() => {
    if (!focusId) return null;
    const ns = new Set<string>([focusId]);
    for (const e of filteredFlow.edges) {
      if (e.source === focusId) ns.add(e.target);
      if (e.target === focusId) ns.add(e.source);
    }
    return ns;
  }, [focusId, filteredFlow.edges]);

  // Deferred selection (from list view) + cleanup of stale selection.
  // - If a pending ID now appears in the filtered flow → select it.
  // - If the selected node no longer exists (hidden by a filter/cluster),
  //   clear the selection so DetailDrawer does not show a phantom node.
  useEffect(() => {
    if (pendingSelectId) {
      const n = filteredFlow.nodes.find((x) => x.id === pendingSelectId);
      if (n) {
        setSelectedNode(n);
        setPendingSelectId(null);
        return;
      }
    }
    if (selectedNode && !filteredFlow.nodes.some((x) => x.id === selectedNode.id)) {
      setSelectedNode(null);
    }
  }, [filteredFlow, pendingSelectId, selectedNode]);

  // Apply dynamic hover/selection dimming to the filtered flow.
  // In full screen, disable animated edges; React Flow’s SVG dash
  // animation is the most expensive part of panning/zooming large graphs.
  const renderedFlow = useMemo(() => {
    const base = !neighbors
      ? filteredFlow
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
    if (!fullscreen) return base;
    return {
      ...base,
      edges: base.edges.map((e) => (e.animated ? { ...e, animated: false } : e)),
    };
  }, [filteredFlow, neighbors, fullscreen]);

  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    // Click a cluster → expand/collapse that namespace.
    if (node.type === "cluster-node") {
      const key = (node.data as { _clusterKey?: string })?._clusterKey;
      if (key) {
        setExpandedNs((prev) => {
          const next = new Set(prev);
          if (next.has(key)) next.delete(key); else next.add(key);
          return next;
        });
      }
      return;
    }
    setSelectedNode((prev) => (prev?.id === node.id ? null : node));
    setInspecting(null);
  }, []);
  const onPaneClick = useCallback(() => setSelectedNode(null), []);
  const onNodeMouseEnter = useCallback((_: React.MouseEvent, node: Node) => setHoveredId(node.id), []);
  const onNodeMouseLeave = useCallback(() => setHoveredId(null), []);

  // Refit (fit the ENTIRE graph) when the SET of visible nodes changes
  // — initial load, search, entity filters, group by namespace.
  // Deliberately excludes `selectedNode`: selecting a node must not
  // refit the whole graph (which felt like "zooming back" every
  // click) — see the effect below, which only pans to the node instead
  // selected without changing zoom. Two passes: for large graphs, the
  // first measurement happens before React Flow finishes positioning
  // all nodes → the second corrects it. minZoom=0.05 fits graphs
  // with many nodes without clipping them.
  useEffect(() => {
    // Only in graph mode: in list mode ReactFlow is unmounted and the ref
    // would point to a stale instance (fitView would do nothing or throw).
    if (viewMode !== "graph") return;
    const inst = flowInstanceRef.current;
    if (!inst) return;
    const opts = { padding: 0.15, duration: 250, minZoom: 0.05, maxZoom: 1.5 };
    const t1 = setTimeout(() => inst.fitView(opts), 50);
    const t2 = setTimeout(() => inst.fitView(opts), 350);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [viewMode, searchQuery, graph, entityVis, groupByNs, expandedNs]);

  // When selecting a node (opens DetailDrawer, reducing the width
  // visible on the canvas), pan to it WITHOUT changing zoom — unlike
  // from fitView (which fits the whole graph, "zooming back" with
  // on each click), this only prevents the selected node from being hidden behind the
  // drawer, preserving the user’s current zoom level.
  useEffect(() => {
    if (viewMode !== "graph" || !selectedNode) return;
    const inst = flowInstanceRef.current;
    if (!inst) return;
    const t = setTimeout(() => {
      const n = inst.getInternalNode(selectedNode.id);
      if (!n) return;
      const cx = n.internals.positionAbsolute.x + (n.measured.width ?? 0) / 2;
      const cy = n.internals.positionAbsolute.y + (n.measured.height ?? 0) / 2;
      inst.setCenter(cx, cy, { zoom: inst.getZoom(), duration: 250 });
    }, 60);
    return () => clearTimeout(t);
  }, [viewMode, selectedNode]);

  // Export graph as PNG
  const handleExport = useCallback(async () => {
    if (!flowWrapperRef.current || exporting) return;
    setExporting(true);
    try {
      // Find react-flow’s internal viewport to capture only the graph
      const viewport = flowWrapperRef.current.querySelector(".react-flow") as HTMLElement;
      if (!viewport) return;
      const dataUrl = await toPng(viewport, {
        backgroundColor: "#0d1117",
        pixelRatio: 2,
        filter: (node) => {
          // Do not capture Controls (UI overlay)
          if (!(node instanceof HTMLElement)) return true;
          if (node.classList?.contains("react-flow__controls")) return false;
          return true;
        },
      });
      const link = document.createElement("a");
      const slug = selectedTarget?.ip?.replace(/\./g, "_") ?? "graph";
      link.download = `rosario-graph-${slug}-${Date.now()}.png`;
      link.href = dataUrl;
      link.click();
    } catch (e) {
      console.error("[export]", e);
      useStore.getState().pushToast({
        message: text.graphExportError,
        tone: "error",
      });
    } finally {
      setExporting(false);
    }
  }, [exporting, selectedTarget, text.graphExportError]);

  return (
    <div className={
      fullscreen
        ? "fixed inset-0 z-50 bg-surface-900 p-3 flex flex-col gap-3"
        : "flex flex-col gap-4 h-full"
    }>
      {/* Target picker — hidden in fullscreen to maximize canvas area */}
      {!fullscreen && (
      <div className="bg-surface-800 border border-surface-600 rounded-lg p-3">
        <div className="flex items-center justify-between mb-2 gap-3 flex-wrap">
          <p className="text-xs text-gray-400 font-semibold uppercase tracking-widest">{text.target}</p>
          {selectedTarget && (
            <div className="flex items-center gap-2 flex-wrap">
              {/* Target security score 0–100 */}
              {severity?.security_score != null && (() => {
                const sc = severity.security_score;
                const cls =
                  sc >= 80 ? "bg-green-900/60 text-green-300 border-green-700"
                  : sc >= 60 ? "bg-yellow-900/60 text-yellow-300 border-yellow-700"
                  : sc >= 30 ? "bg-orange-900/60 text-orange-300 border-orange-700"
                  : "bg-red-900/70 text-red-300 border-red-700";
                return (
                  <span
                    className={`px-2 py-1 rounded border text-xs font-bold ${cls}`}
                    title="Security score (0–100): 100 − 30·crit − 15·high − 5·med − 1·low"
                  >
                    Score {sc}/100
                  </span>
                );
              })()}
              {/* Search */}
              {graph && (
                <div className="relative">
                  <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={text.graphSearch}
                    className="bg-surface-900 border border-surface-600 rounded pl-7 pr-2 py-1 text-xs w-36 sm:w-56 focus:outline-none focus:border-brand-500"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery("")}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              )}
              <button
                onClick={handleRefresh}
                disabled={refreshing}
                className="flex items-center gap-1 text-xs text-brand-500 hover:underline disabled:opacity-50"
              >
                <RefreshCw size={11} className={refreshing ? "animate-spin" : ""} />
                {refreshing ? text.launching : text.refresh}
              </button>
              <button
                onClick={() => setAutoRefresh((v) => !v)}
                className={`flex items-center gap-1 text-xs px-2 py-1 rounded border transition-colors ${
                  autoRefresh
                    ? "border-brand-600 text-brand-300 bg-brand-950/30"
                    : "border-surface-600 text-gray-400 hover:text-gray-200"
                }`}
                title={
                  autoRefresh
                    ? interpolate(text.graphAutoRefreshActive, { seconds: String(AUTO_REFRESH_INTERVAL_MS / 1000) })
                    : text.graphAutoRefresh
                }
              >
                <span className={`w-1.5 h-1.5 rounded-full ${autoRefresh ? "bg-brand-400 animate-pulse" : "bg-gray-600"}`} />
                Auto
              </button>
              {graph && viewMode === "graph" && (
                <button
                  onClick={handleExport}
                  disabled={exporting}
                  className="flex items-center gap-1 text-xs text-gray-300 hover:text-white border border-surface-600 hover:border-gray-400 px-2 py-1 rounded disabled:opacity-50"
                  title={text.graphDownload}
                >
                  <Download size={11} />
                  {exporting ? "..." : "PNG"}
                </button>
              )}
              <button
                onClick={() => { setSelectedTarget(selectedTarget); navigate("/audit"); }}
                className="flex items-center gap-1 text-xs text-red-400 hover:underline"
              >
                <Swords size={11} /> Atacar
              </button>
            </div>
          )}
        </div>
        <TargetPicker
          targets={allTargets}
          selectedId={effectiveId}
          onSelect={handleSelectTarget}
          loading={targetsLoading}
        />
      </div>
      )}

      {/* View toolbar: graph/list toggle + filters + group by namespace. */}
      {graph && (
        <div className="flex items-center gap-3 flex-wrap text-xs bg-surface-800/60 border border-surface-700 rounded-lg px-3 py-2">
          {/* View mode toggle — list is an alternative to the canvas for quick analysis */}
          <SegmentedControl
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: "graph", label: text.graphShort },
              { value: "list", label: text.targetListView },
            ]}
          />
          {/* Canvas-only controls: not applicable in list mode (the list view
              has its own structure by namespace, severity, and counts). */}
          {viewMode === "graph" && (
          <>
          <span className="text-gray-700">·</span>
          <span className="text-gray-500 uppercase tracking-widest text-[10px] font-semibold">{text.graphVisibility}</span>
          {(Object.keys(entityLabels) as EntityKind[]).map((k) => {
            const on = entityVis[k];
            return (
              <button
                key={k}
                type="button"
                onClick={() => setEntityVis((s) => ({ ...s, [k]: !s[k] }))}
                className={`px-2 py-0.5 rounded border transition-colors ${
                  on ? KIND_COLOR[k] : "border-surface-600 text-gray-600 line-through"
                }`}
                title={interpolate(on ? text.graphFilterHide : text.graphFilterShow, { name: entityLabels[k] })}
              >
                {entityLabels[k]}
              </button>
            );
          })}
          <span className="text-gray-700">·</span>
          <button
            type="button"
            onClick={() => setGroupByNs((v) => !v)}
            className={`px-2 py-0.5 rounded border transition-colors ${
              groupByNs ? "border-purple-700 text-purple-300 bg-purple-950/30" : "border-surface-600 text-gray-400 hover:text-gray-200"
            }`}
            title={text.graphGroupHint}
          >
            {text.graphGroup}
          </button>
          {groupByNs && expandedNs.size > 0 && (
            <button
              type="button"
              onClick={() => setExpandedNs(new Set())}
              className="px-2 py-0.5 rounded border border-surface-600 text-gray-400 hover:text-gray-200"
              title={text.graphCollapseHint}
            >
              {interpolate(text.graphCollapse, { count: String(expandedNs.size) })}
            </button>
          )}
          <span className="text-gray-700">·</span>
          <button
            type="button"
            onClick={() => setHideRosario((v) => !v)}
            className={`px-2 py-0.5 rounded border transition-colors ${
              hideRosario ? "border-amber-700 text-amber-300 bg-amber-950/30" : "border-surface-600 text-gray-400 hover:text-gray-200"
            }`}
            title={text.rosarioNodesHint}
          >
            {hideRosario ? text.hideRosarioOn : text.hideRosario}
          </button>
          <span className="text-gray-700">·</span>
          <span className="text-gray-500">
            {interpolate(text.graphSize, { nodes: String(renderedFlow.nodes.length), edges: String(renderedFlow.edges.length) })}
          </span>
          </>
          )}
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            className="flex items-center gap-1 px-2 py-0.5 rounded border border-surface-600 text-gray-300 hover:text-white hover:border-gray-400"
            title={fullscreen ? text.exitFullscreenHint : text.fullscreen}
          >
            {fullscreen ? <><X size={12} /> {text.exitFullscreen}</> : <><Maximize size={12} /> {text.fullscreen}</>}
          </button>
        </div>
      )}

      {/* Graph canvas + drawer.
          Viewport-based min-height: guarantees ≥480px on small screens and uses
          nearly all available height on large monitors (TopBar + padding
          + + picker ≈ 220px). Without this, graphs with many nodes after deep recon
          were rendered in a container that was too short, so fitView shrank them
          until they became unreadable or moved outside the visible area. */}
      <div className={
        fullscreen
          ? "flex-1 flex border border-surface-600 rounded-lg overflow-hidden bg-surface-800"
          : "flex-1 min-h-[480px] lg:min-h-[calc(100vh-220px)] flex border border-surface-600 rounded-lg overflow-hidden bg-surface-800"
      }>
        <div ref={flowWrapperRef} className="relative flex-1">
          {graphLoading && (
            <div className="absolute inset-0 flex items-center justify-center text-gray-500 text-sm z-10 bg-surface-800/80">
              {text.graphLoading}
            </div>
          )}
          {!graphLoading && !graph && effectiveId && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10">
              <p className="text-gray-500 text-sm">{text.emptyGraph}</p>
              <button
                onClick={handleRefresh}
                disabled={refreshing}
                className="text-xs text-brand-500 hover:underline disabled:opacity-50"
              >
                {refreshing ? text.launching : text.runRecon}
              </button>
            </div>
          )}
          {!graphLoading && !effectiveId && (
            <div className="absolute inset-0 flex items-center justify-center text-gray-500 text-sm z-10">
              {text.selectGraphTarget}
            </div>
          )}
          {!graphLoading && graph && viewMode === "list" && (
            <GraphListView
              graph={graph}
              severity={severity}
              searchQuery={searchQuery}
              onSelectItem={(it) => {
                // Clicking a list item → opens the DetailDrawer for that
                // node/topic/service without leaving list view (the drawer
                // does not depend on the canvas). The node may be hidden by a
                // type filter or collapsed into a cluster: ensure it is
                // make it visible first so the deferred selection
                // found — still required even when the canvas is not visible,
                // because it must appear if the user switches to "Graph" afterward.
                const id =
                  it.kind === "node"    ? it.name :
                  it.kind === "topic"   ? `topic:${it.name}` :
                  it.kind === "service" ? `svc:${it.name}` :
                                          `act:${it.name}`;
                // 1) Ensure the entity family is visible.
                const graphKind: EntityKind = it.kind === "node" ? "ros" : it.kind as EntityKind;
                setEntityVis((s) => (s[graphKind] ? s : { ...s, [graphKind]: true }));
                // 2) Expand it if it is inside a collapsed cluster.
                if (groupByNs && (it.kind === "topic" || it.kind === "service")) {
                  const ns = namespaceOf(it.name);
                  if (ns !== "/") {
                    const key = `${it.kind}::${ns}`;
                    setExpandedNs((prev) => prev.has(key) ? prev : new Set(prev).add(key));
                  }
                }
                // 3) Defer selection: the node will appear after rerender with the
                //    applied filters; an effect selects it when it becomes available.
                setPendingSelectId(id);
              }}
            />
          )}
          {!graphLoading && graph && viewMode === "graph" && (
            <>
              <ReactFlow
                ariaLabelConfig={graphControls(language)}
                nodes={renderedFlow.nodes}
                edges={renderedFlow.edges}
                nodeTypes={NODE_TYPES}
                onInit={(inst) => { flowInstanceRef.current = inst; }}
                onNodeClick={onNodeClick}
                onPaneClick={onPaneClick}
                onNodeMouseEnter={onNodeMouseEnter}
                onNodeMouseLeave={onNodeMouseLeave}
                fitView
                fitViewOptions={{ padding: 0.15, minZoom: 0.05, maxZoom: 1.5 }}
                minZoom={0.05}
                maxZoom={2.5}
                proOptions={{ hideAttribution: true }}
                defaultEdgeOptions={{ type: "smoothstep" }}
              >
                <Background color="#30363d" gap={20} size={1} />
                <Controls showInteractive={false} />
              </ReactFlow>
              <StatsOverlay graph={graph} severity={severity} />
              <Legend />
            </>
          )}
        </div>

        {/* Side drawer instead of overlay */}
        {selectedNode && graph && (
          <DetailDrawer
            node={selectedNode}
            graph={graph}
            severity={severity}
            target={selectedTarget}
            onInspect={(topic, type) => setInspecting({ topic, type })}
            onClose={() => setSelectedNode(null)}
            onPin={(topic, type) => {
              pinTopic({ targetId: effectiveId!, topic, messageType: type });
              setSelectedNode(null);
              navigate("/inspect");
            }}
            onProbeService={handleProbeService}
            probingService={probingService}
          />
        )}
      </div>

      {inspecting && effectiveId && (
        <TopicInspector
          targetId={effectiveId}
          topic={inspecting.topic}
          messageType={inspecting.type}
          onClose={() => setInspecting(null)}
          onPin={() => {
            pinTopic({ targetId: effectiveId, topic: inspecting.topic, messageType: inspecting.type });
            setInspecting(null);
            navigate("/inspect");
          }}
        />
      )}
    </div>
  );
}
