import { useManualLayout } from "../components/graph/useManualLayout";
import { useGraphPreferences } from "../components/graph/useGraphPreferences";
import { useLanguage } from "../i18n";
import { graphControls, interpolate } from "../i18n/catalog";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ReactFlow, Background, type Node, type Viewport } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "../components/graph/graph.css";
import { CanvasTools } from "../components/graph/CanvasTools";
import { useGraphView } from "../components/graph/useGraphView";
import { edgeTypes } from "../components/graph/useRouting";
import { toPng, toSvg } from "html-to-image";
import { RefreshCw, Swords, Search, Download, X } from "lucide-react";
import { targetsApi, type SeverityMap } from "../api/targets";
import { useStore } from "../store";
import TopicInspector from "../components/topics/TopicInspector";
import GraphListView from "../components/graph/GraphListView";
import type { ComputationGraph, Target } from "../api/types";
// Graph components (node cards, layout, and panels) in separate modules:
import { NODE_TYPES, type EntityKind, namespaceOf } from "../components/graph/nodeCards";
import { diffGraphs, isGraphDiffEmpty, summarizeGraphDiff } from "../components/graph/graphLayout";
import { TargetPicker, DetailDrawer, StatsOverlay, Legend } from "../components/graph/panels";
import GraphToolbar from "../components/graph/GraphToolbar";

// ── Main page ─────────────────────────────────────────────────────────────────

export default function GraphPage() {
  const { language, text } = useLanguage();
  const { targetId: paramId } = useParams();
  const navigate = useNavigate();
  const selectedTarget = useStore((s) => s.selectedTarget);
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const resetKey = useStore((s) => s.resetKey);
  const pinTopic = useStore((s) => s.pinTopic);

  const [allTargets, setAllTargets] = useState<Target[]>([]);
  const [targetsLoading, setTargetsLoading] = useState(true);
  const [graph, setGraph] = useState<ComputationGraph | null>(null);
  const [isolated, setIsolated] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [graphLoading, setGraphLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedNode, setSelectedNode] = useState<Node | null>(null);
  const [inspecting, setInspecting] = useState<{ topic: string; type: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [severity, setSeverity] = useState<SeverityMap | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [probingService, setProbingService] = useState<string | null>(null);
  const settings = useGraphPreferences();
  const {
    setSeverityFilter,
    setNamespace,
    setExpandedNs,
    fullscreen,
    setFullscreen,
    setEntityVis,
    groupByNs,
    autoRefresh,
    setAutoRefresh,
    viewMode,
    setViewMode,
  } = settings;
  const [stale, setStale] = useState(false);
  const [reload, setReload] = useState(0);
  const [targetsError, setTargetsError] = useState(false);
  const generation = useRef(0);
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(null);
  // Full screen: ESC exits; lock body scrolling while active.
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [fullscreen, setFullscreen]);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoRefreshRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flowWrapperRef = useRef<HTMLDivElement>(null);
  const [zoomRequest, setZoomRequest] = useState<{ id: string }>();
  // Latest graph read, used to diff against the next one (auto-refresh
  // and manual refresh). Ref, not state: the interval needs the
  // latest value without being recreated on every `graph` change.
  const graphRef = useRef<ComputationGraph | null>(null);
  useEffect(() => {
    graphRef.current = graph;
  }, [graph]);

  const AUTO_REFRESH_INTERVAL_MS = 15000;

  const effectiveId = paramId ?? selectedTarget?.id ?? null;

  useEffect(() => {
    setTargetsLoading(true);
    setTargetsError(false);
    let active = true;
    targetsApi
      .list()
      .then((items) => {
        if (active) setAllTargets(items);
      })
      .catch(() => {
        if (active) {
          setAllTargets([]);
          setTargetsError(true);
        }
      })
      .finally(() => {
        if (active) setTargetsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [resetKey, reload]);

  useEffect(() => {
    let active = true;
    setHistory([]);
    setZoomRequest(undefined);
    setExpandedNs(new Set());
    setStale(false);
    setRefreshing(false);
    setNamespace("");
    setSeverityFilter("");
    setSearchQuery("");
    setPendingSelectId(null);
    setHoveredId(null);
    setIsolated(false);
    setLoadError(false);
    setSelectedNode(null);
    setInspecting(null);
    if (!effectiveId) {
      setGraphLoading(false);
      setGraph(null);
      setSeverity(null);
      return;
    }
    // New target: do not diff against the previous target graph.
    graphRef.current = null;
    setGraphLoading(true);
    setGraph(null);
    setSeverity(null);
    Promise.all([targetsApi.get(effectiveId), targetsApi.severityMap(effectiveId).catch(() => null)])
      .then(([t, sev]) => {
        if (!active) return;
        setSelectedTarget(t);
        setGraph(t.graph_json ?? null);
        setSeverity(sev);
      })
      .catch(() => {
        if (active) {
          setGraph(null);
          setSeverity(null);
          setLoadError(true);
        }
      })
      .finally(() => {
        if (active) setGraphLoading(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveId, resetKey, reload, setSelectedTarget, setExpandedNs, setSeverityFilter, setNamespace]);

  // Show a toast if the graph changed since the last known read —
  // ignores "rosario_*" nodes by default (see `diffGraphs`): their appearance
  // or disappear during an injection attack is expected noise,
  // is not a real robot change.
  const notifyGraphDiff = useCallback(
    (ip: string, prev: ComputationGraph | null, next: ComputationGraph) => {
      if (!prev) return;
      const diff = diffGraphs(prev, next);
      if (isGraphDiffEmpty(diff)) return;
      useStore.getState().pushToast({
        message: interpolate(text.graphUpdated, { target: ip, summary: summarizeGraphDiff(diff, language) }),
        tone: "info",
      });
    },
    [language, text],
  );

  // Reread the persisted graph (without starting new reconnaissance) — used by
  // periodic auto-refresh. Keep the last successful snapshot on errors.
  const pollGraphOnce = useCallback(async () => {
    if (!effectiveId) return;
    const request = generation.current;
    try {
      const [t, sev] = await Promise.all([
        targetsApi.get(effectiveId),
        targetsApi.severityMap(effectiveId).catch(() => null),
      ]);
      if (request !== generation.current) return;
      setStale(false);
      setLoadError(false);
      const newGraph = t.graph_json ?? null;
      if (newGraph) notifyGraphDiff(t.ip, graphRef.current, newGraph);
      setSelectedTarget(t);
      setGraph(newGraph);
      setSeverity(sev);
    } catch {
      if (request === generation.current) setStale(true);
    }
  }, [effectiveId, notifyGraphDiff, setSelectedTarget]);

  useEffect(() => {
    if (!autoRefresh || !effectiveId || refreshing || graphLoading) {
      if (autoRefreshRef.current) {
        clearInterval(autoRefreshRef.current);
        autoRefreshRef.current = null;
      }
      return;
    }
    autoRefreshRef.current = setInterval(pollGraphOnce, AUTO_REFRESH_INTERVAL_MS);
    return () => {
      if (autoRefreshRef.current) {
        clearInterval(autoRefreshRef.current);
        autoRefreshRef.current = null;
      }
    };
  }, [autoRefresh, effectiveId, pollGraphOnce, refreshing, graphLoading]);

  // Check on demand whether a service still exists (without invoking it)
  // and update its local `last_seen_at` immediately, without waiting for a
  // full recon — same pattern as target liveness.
  const handleProbeService = useCallback(
    async (serviceName: string) => {
      if (!effectiveId) return;
      setProbingService(serviceName);
      try {
        const result = await targetsApi.probeService(effectiveId, serviceName);
        if (result.exists) {
          setGraph((g) => {
            if (!g) return g;
            return {
              ...g,
              services: g.services.map((s) => (s.name === serviceName ? { ...s, last_seen_at: result.checked_at } : s)),
            };
          });
          useStore
            .getState()
            .pushToast({ message: interpolate(text.serviceProbeExists, { service: serviceName }), tone: "success" });
        } else {
          useStore
            .getState()
            .pushToast({ message: interpolate(text.serviceProbeGone, { service: serviceName }), tone: "error" });
        }
      } catch {
        useStore.getState().pushToast({ message: text.serviceProbeFailed, tone: "error" });
      } finally {
        setProbingService(null);
      }
    },
    [effectiveId, text],
  );

  const handleSelectTarget = useCallback(
    (t: Target) => {
      setSelectedTarget(t);
      setSelectedNode(null);
      navigate(`/graph/${t.id}`, { replace: true });
    },
    [navigate, setSelectedTarget],
  );

  const handleRefresh = useCallback(async () => {
    if (!effectiveId) return;
    setRefreshing(true);
    setSelectedNode(null);
    const request = ++generation.current;
    const failed = () => {
      if (request !== generation.current) return;
      if (pollRef.current) clearInterval(pollRef.current);
      setRefreshing(false);
      setStale(true);
    };
    try {
      await targetsApi.refreshGraph(effectiveId);
    } catch {
      failed();
      return;
    }
    if (request !== generation.current) return;
    let attempts = 0;
    pollRef.current = setInterval(async () => {
      attempts++;
      try {
        const [t, sev] = await Promise.all([
          targetsApi.get(effectiveId),
          targetsApi.severityMap(effectiveId).catch(() => null),
        ]);
        if (request !== generation.current) return;
        if (t.graph_json || attempts >= 10) {
          setStale(false);
          setLoadError(false);
          clearInterval(pollRef.current!);
          pollRef.current = null;
          const newGraph = t.graph_json ?? null;
          if (newGraph) notifyGraphDiff(t.ip, graphRef.current, newGraph);
          setSelectedTarget(t);
          setGraph(newGraph);
          setSeverity(sev);
          setRefreshing(false);
        }
      } catch {
        failed();
      }
    }, 3000);
  }, [effectiveId, notifyGraphDiff, setSelectedTarget]);

  useEffect(
    () => () => {
      generation.current++;
      if (pollRef.current) clearInterval(pollRef.current);
    },
    [effectiveId, resetKey, reload],
  );

  const selectedId = selectedNode?.id;
  // A new topology remounts React Flow while ELK calculates the routes.
  // Restore the camera only within the same target and visible filter set.
  const cameraScope = JSON.stringify([
    effectiveId,
    resetKey,
    settings.vertical,
    settings.entityVis,
    groupByNs,
    [...settings.expandedNs],
    settings.hideRosario,
    settings.namespace,
    settings.severityFilter,
    isolated ? selectedId : null,
  ]);
  const [camera, setCamera] = useState<{ scope: string; viewport: Viewport }>();
  const savedViewport = camera?.scope === cameraScope ? camera.viewport : undefined;
  const { namespaces, listIds, visibleFlow, related, filteredFlow, renderedFlow } = useGraphView({
    graph,
    severity,
    searchQuery,
    selectedId,
    hoveredId,
    isolated,
    settings,
  });
  const manual = useManualLayout(renderedFlow, [effectiveId, filteredFlow.key].join("|"));
  useEffect(() => {
    if (!selectedId) setIsolated(false);
  }, [selectedId]);
  const visit = useCallback(
    (node: Node) => {
      if (selectedId && node.id !== selectedId) setHistory((h) => [...h.slice(-29), selectedId]);
      setSelectedNode(node);
      setInspecting(null);
    },
    [selectedId],
  );

  // Deferred selection (from list view) + cleanup of stale selection.
  // - If a pending ID now appears in the filtered flow → select it.
  // - If the selected node no longer exists (hidden by a filter/cluster),
  //   clear the selection so DetailDrawer does not show a phantom node.
  useEffect(() => {
    if (filteredFlow.loading) return;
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

  const openNode = useCallback(
    (node: Node) => {
      // Click a cluster → expand/collapse that namespace.
      if (node.type === "cluster-node") {
        const key = (node.data as { _clusterKey?: string })?._clusterKey;
        if (key) {
          setExpandedNs((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
          });
        }
        return;
      }
      visit(node);
    },
    [visit, setExpandedNs],
  );
  const onPaneClick = useCallback(() => setSelectedNode(null), []);
  const onNodeMouseEnter = useCallback((_: React.MouseEvent, node: Node) => setHoveredId(node.id), []);
  const onNodeMouseLeave = useCallback(() => setHoveredId(null), []);

  const centerNode = (node: Node) => {
    setZoomRequest({ id: node.id });
  };

  const handleExport = useCallback(
    async (format: "png" | "svg") => {
      if (!flowWrapperRef.current || exporting) return;
      setExporting(true);
      try {
        // Find react-flow’s internal viewport to capture only the graph
        const viewport = flowWrapperRef.current.querySelector(".react-flow") as HTMLElement;
        if (!viewport) return;
        const dataUrl = await (format === "png" ? toPng : toSvg)(viewport, {
          backgroundColor: "#0b1220",
          pixelRatio: 2,
          filter: (node) => {
            // Do not capture Controls (UI overlay)
            if (!(node instanceof HTMLElement)) return true;
            if (node.classList?.contains("react-flow__panel")) return false;
            return true;
          },
        });
        const link = document.createElement("a");
        const slug = selectedTarget?.ip?.replace(/\./g, "_") ?? "graph";
        link.download = `rosario-graph-${slug}-${Date.now()}.${format}`;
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
    },
    [exporting, selectedTarget, text.graphExportError],
  );

  return (
    <div
      className={
        fullscreen ? "fixed inset-0 z-50 bg-surface-900 p-3 flex flex-col gap-3" : "flex flex-col gap-2 h-full"
      }
    >
      {/* Target picker — hidden in fullscreen to maximize canvas area */}
      {!fullscreen && (
        <div className="bg-surface-800 border border-surface-600 rounded-lg p-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex flex-wrap gap-3 items-center min-w-0">
              <p className="text-xs text-gray-400 font-semibold uppercase tracking-widest">{text.target}</p>
              {targetsError ? (
                <button className="text-rose-300 text-xs" onClick={() => setReload((r) => r + 1)}>
                  {text.dataUnavailable} {text.refresh}
                </button>
              ) : (
                <TargetPicker
                  targets={allTargets}
                  selectedId={effectiveId}
                  onSelect={handleSelectTarget}
                  loading={targetsLoading}
                />
              )}
            </div>
            {selectedTarget && selectedTarget.id === effectiveId && !loadError && !graphLoading && (
              <div className="flex items-center gap-2 flex-wrap">
                {/* Target security score 0–100 */}
                {severity?.security_score != null &&
                  (() => {
                    const sc = severity.security_score;
                    const cls =
                      sc >= 80
                        ? "bg-green-900/60 text-green-300 border-green-700"
                        : sc >= 60
                          ? "bg-yellow-900/60 text-yellow-300 border-yellow-700"
                          : sc >= 30
                            ? "bg-orange-900/60 text-orange-300 border-orange-700"
                            : "bg-red-900/70 text-red-300 border-red-700";
                    return (
                      <span className={`px-2 py-1 rounded border text-xs font-bold ${cls}`} title={text.graphScore}>
                        {text.graphScore} {sc}/100
                      </span>
                    );
                  })()}
                {/* Search */}
                {graph && (
                  <div className="relative">
                    <datalist id="graph-entities">
                      {filteredFlow.nodes.map((n) => (
                        <option key={n.id} value={String(n.data.label)} />
                      ))}
                    </datalist>
                    <Search
                      size={11}
                      className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      aria-label={text.graphSearch}
                      list="graph-entities"
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" || !searchQuery.trim()) return;
                        const match = filteredFlow.nodes.find((n) =>
                          String(n.data.label).toLowerCase().includes(searchQuery.toLowerCase()),
                        );
                        if (match) {
                          openNode(match);
                          centerNode(match);
                        }
                      }}
                      placeholder={text.graphSearch}
                      className="bg-surface-900 border border-surface-600 rounded pl-7 pr-2 py-1 text-xs w-36 sm:w-56 focus:outline-none focus:border-brand-500"
                    />
                    {searchQuery && (
                      <button
                        aria-label={text.clearSearch}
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
                  className="flex items-center gap-1 text-xs text-brand-300 hover:underline disabled:opacity-50"
                >
                  <RefreshCw size={11} className={refreshing ? "animate-spin" : ""} />
                  {refreshing ? text.launching : text.refresh}
                </button>
                <button
                  aria-pressed={autoRefresh}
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
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${autoRefresh ? "bg-brand-400 animate-pulse" : "bg-gray-600"}`}
                  />
                  Auto
                </button>
                {graph && viewMode === "graph" && (
                  <button
                    onClick={() => handleExport("png")}
                    disabled={exporting || filteredFlow.loading}
                    className="flex items-center gap-1 text-xs text-gray-300 hover:text-white border border-surface-600 hover:border-gray-400 px-2 py-1 rounded disabled:opacity-50"
                    title={text.graphDownload}
                  >
                    <Download size={11} />
                    {exporting ? "..." : "PNG"}
                  </button>
                )}
                {graph && viewMode === "graph" && (
                  <button
                    className="text-xs px-2 py-1 border border-surface-600 rounded text-gray-300"
                    disabled={exporting || filteredFlow.loading}
                    onClick={() => handleExport("svg")}
                  >
                    SVG
                  </button>
                )}
                <button
                  onClick={() => {
                    setSelectedTarget(selectedTarget);
                    navigate("/audit");
                  }}
                  className="flex items-center gap-1 text-xs text-red-400 hover:underline"
                >
                  <Swords size={11} /> {text.audits}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {graph && (
        <GraphToolbar
          settings={settings}
          nodes={renderedFlow.nodes.length}
          edges={renderedFlow.edges.length}
          namespaces={namespaces}
        />
      )}

      {graph && viewMode === "graph" && (
        <div className="hidden md:flex shrink-0 overflow-x-auto items-center justify-between gap-3 bg-surface-800 rounded-lg border border-surface-600 whitespace-nowrap">
          <StatsOverlay graph={graph} severity={severity} />
          <Legend />
        </div>
      )}
      <div className="relative flex flex-1 min-h-[360px] overflow-hidden rounded-xl border border-surface-600 bg-surface-800">
        <div ref={flowWrapperRef} className="graph-canvas relative flex min-w-0 flex-1 flex-col">
          {loadError && (
            <div role="alert" className="m-auto text-rose-300">
              <p>{text.graphLoadError}</p>
              <button className="mt-2 text-sm text-brand-300" onClick={() => setReload((r) => r + 1)}>
                {text.refresh}
              </button>
            </div>
          )}
          {stale && (
            <p role="status" className="text-xs px-3 py-1 text-amber-300">
              {text.graphStale}
            </p>
          )}
          {(graphLoading || (filteredFlow.loading && viewMode === "graph")) && (
            <div className="absolute inset-0 flex items-center justify-center text-gray-500 text-sm z-10 bg-surface-800/80">
              {text.graphLoading}
            </div>
          )}
          {!loadError && !graphLoading && !graph && effectiveId && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10">
              <p className="text-gray-500 text-sm">{text.emptyGraph}</p>
              <button
                onClick={handleRefresh}
                disabled={refreshing}
                className="text-xs text-brand-300 hover:underline disabled:opacity-50"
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
              visibleIds={listIds}
              selectedId={selectedId}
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
                  it.kind === "node"
                    ? it.name
                    : it.kind === "topic"
                      ? `topic:${it.name}`
                      : it.kind === "service"
                        ? `svc:${it.name}`
                        : `act:${it.name}`;
                // 1) Ensure the entity family is visible.
                const graphKind: EntityKind = it.kind === "node" ? "ros" : (it.kind as EntityKind);
                setEntityVis((s) => (s[graphKind] ? s : { ...s, [graphKind]: true }));
                // 2) Expand it if it is inside a collapsed cluster.
                if (groupByNs && (it.kind === "topic" || it.kind === "service")) {
                  const ns = namespaceOf(it.name);
                  if (ns !== "/") {
                    const key = `${it.kind}::${ns}`;
                    setExpandedNs((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
                  }
                }
                // 3) Defer selection: the node will appear after rerender with the
                //    applied filters; an effect selects it when it becomes available.
                setIsolated(false);
                setPendingSelectId(id);
              }}
            />
          )}
          {!graphLoading && graph && viewMode === "graph" && (
            <>
              {!filteredFlow.loading && !renderedFlow.nodes.length && (
                <p role="status" className="absolute inset-x-0 top-1/2 text-center text-gray-400">
                  {text.graphNoEntities}
                </p>
              )}
              {!filteredFlow.loading && (
                <ReactFlow
                  edgeTypes={edgeTypes}
                  onNodesChange={manual.onNodesChange}
                  nodesConnectable={false}
                  defaultViewport={savedViewport}
                  fitView={!savedViewport}
                  onMoveEnd={(_, viewport) => setCamera({ scope: cameraScope, viewport })}
                  fitViewOptions={{ padding: 0.1, maxZoom: 1.35 }}
                  zoomOnDoubleClick={false}
                  onNodeDoubleClick={(_, node) => {
                    if (node.type !== "cluster-node") {
                      visit(node);
                      centerNode(node);
                    }
                  }}
                  ariaLabelConfig={graphControls(language)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && e.target instanceof HTMLElement && e.target.matches(".react-flow__node")) {
                      const id = e.target.dataset.id;
                      const n = renderedFlow.nodes.find((n) => n.id === id);
                      if (n) openNode(n);
                    }
                  }}
                  nodes={manual.nodes}
                  edges={manual.edges}
                  nodeTypes={NODE_TYPES}
                  onNodeClick={(_, node) => openNode(node)}
                  onPaneClick={onPaneClick}
                  onNodeMouseEnter={onNodeMouseEnter}
                  onNodeMouseLeave={onNodeMouseLeave}
                  minZoom={0.02}
                  maxZoom={2.5}
                  proOptions={{ hideAttribution: true }}
                  defaultEdgeOptions={{ type: "smoothstep" }}
                >
                  {renderedFlow.nodes.length < 250 && <Background color="#364860" gap={20} size={1} />}
                  <CanvasTools
                    reset={manual.reset}
                    zoomRequest={zoomRequest}
                    layoutKey={filteredFlow.key}
                    selected={selectedNode?.id}
                    fullscreen={fullscreen}
                  />
                </ReactFlow>
              )}
            </>
          )}
        </div>

        {/* Side drawer instead of overlay */}
        {selectedNode && graph && (
          <DetailDrawer
            node={visibleFlow.nodes.find((n) => n.id === selectedId) ?? selectedNode}
            nav={{
              related,
              go: openNode,
              focused: isolated,
              toggleFocus: () => {
                setViewMode("graph");
                setIsolated((v) => !v);
              },
              center: () => {
                setViewMode("graph");
                centerNode(selectedNode);
              },
              back: history.length
                ? () => {
                    const previous = visibleFlow.nodes.find((n) => n.id === history[history.length - 1]);
                    setHistory((h) => h.slice(0, -1));
                    if (previous) setSelectedNode(previous);
                  }
                : undefined,
            }}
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
