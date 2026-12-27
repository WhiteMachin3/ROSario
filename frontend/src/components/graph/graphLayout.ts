// Pure graph construction and layout logic (no JSX or React state).
// Because they are pure functions, they can be reused and tested in isolation.
import { MarkerType, Position, type Node, type Edge } from "@xyflow/react";
import dagre from "@dagrejs/dagre";
import type { SeverityMap } from "../../api/targets";
import type { ComputationGraph } from "../../api/types";
import type { Language } from "../../i18n";
import {
  type Severity,
  SEV_RANK,
  SEV_NUM,
  namespaceOf,
  isRosarioName,
  type RosNodeData,
  type EntityKind,
  TYPE_TO_KIND,
  CLUSTERABLE,
  CLUSTER_THRESHOLD,
} from "./nodeCards";

// ── Dagre auto-layout ────────────────────────────────────────────────────

const NODE_WIDTH = 210;
const NODE_HEIGHT = 70;

/**
 * Known layout limitation: edges use `type: "smoothstep"` (React Flow) without
 * node-aware routing — dagre only chooses each node's rank/order and does not
 * calculate bend points that avoid intermediate cards. In very dense graphs,
 * an edge may visually cross a node that is neither its source nor target.
 * `resolveOverlaps` and the extra spacing below reduce the likelihood by
 * adding room, but do not eliminate it. The complete solution would be to
 * migrate to `elkjs` (`org.eclipse.elk.layered` with
 * `edgeRouting: ORTHOGONAL`), which supports node-aware bend points and better
 * crossing minimization — but this adds a dependency and requires rewriting
 * `applyDagreLayout` and revalidating all four use cases (normal graph,
 * namespace clustering, fullscreen, and search dimming). Documented, not
 * implemented.
 */

export function applyDagreLayout(nodes: Node[], edges: Edge[]): Node[] {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  // LR (left-to-right) reflects pub → topic → sub flow. Services branch
  // from their provider in the same direction. Parameters are tuned for graphs of
  // 20–60 nodes, as in a real robot (15–30 topics + 20–40 services).
  g.setGraph({
    rankdir: "LR",
    align: "UL",
    nodesep: 48,        // More vertical space; 28 left cards nearly touching.
    ranksep: 220,       // Horizontal gap between ranks (publisher | topic | subscriber); more room for edges to avoid intermediate nodes.
    edgesep: 28,
    marginx: 40,
    marginy: 40,
    ranker: "network-simplex",  // Reduces crossings better than tight-tree on dense graphs.
  });
  for (const n of nodes) {
    // Different heights by type ensure correct centering.
    g.setNode(n.id, { width: NODE_WIDTH, height: cardHeight(n) });
  }
  for (const e of edges) {
    g.setEdge(e.source, e.target);
  }
  dagre.layout(g);
  const laidOut = nodes.map((n) => {
    const p = g.node(n.id);
    const h = cardHeight(n);
    return {
      ...n,
      position: { x: p.x - NODE_WIDTH / 2, y: p.y - h / 2 },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
    };
  });
  return resolveOverlaps(spreadDenseRanks(laidOut));
}

/** Actual rendered card height for this node type (see nodeCards.tsx). */
function cardHeight(n: Node): number {
  if (n.type === "topic-node" || n.type === "service-node" || n.type === "cluster-node") return 50;
  return NODE_HEIGHT;
}

/**
 * Post-process the dagre layout: detect ranks (LR columns) with many nodes and
 * distribute them across 2 or 3 adjacent zigzag sub-columns. Without this, a
 * robot with 30 topics produced one very tall central column with overlapping
 * edges. Use a ±10px tolerance to consider nodes in the "same rank" (dagre may
 * return coordinates that are not perfectly aligned).
 */

export function spreadDenseRanks(nodes: Node[]): Node[] {
  const TOL = 10;
  const THRESHOLD_2COL = 7;    // >= 7 nodes → 2 sub-columns
  const THRESHOLD_3COL = 14;   // >= 14 nodes → 3 sub-columns
  const THRESHOLD_4COL = 21;   // >= 21 nodes → 4 sub-columns (real robot with 30+ topics)
  const OFFSET = 150;          // horizontal spacing between sub-columns; matches the new nodesep/edgesep

  // Group nodes by x, allowing for tolerance.
  const groups: Node[][] = [];
  const sorted = [...nodes].sort((a, b) => a.position.x - b.position.x);
  for (const n of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(last[0].position.x - n.position.x) <= TOL) {
      last.push(n);
    } else {
      groups.push([n]);
    }
  }

  for (const g of groups) {
    if (g.length < THRESHOLD_2COL) continue;
    g.sort((a, b) => a.position.y - b.position.y);
    const numCols = g.length >= THRESHOLD_4COL ? 4 : g.length >= THRESHOLD_3COL ? 3 : 2;
    const center = g[0].position.x;
    g.forEach((n, i) => {
      // Zigzag pattern: column 0 is at or near center; alternate left/right thereafter.
      const col = i % numCols;
      let dx = 0;
      if (numCols === 2) {
        dx = col === 0 ? -OFFSET / 2 : OFFSET / 2;
      } else if (numCols === 3) {
        dx = col === 0 ? 0 : col === 1 ? -OFFSET : OFFSET;
      } else {
        dx = col === 0 ? -OFFSET / 2 : col === 1 ? OFFSET / 2 : col === 2 ? -OFFSET * 1.5 : OFFSET * 1.5;
      }
      n.position = { x: center + dx, y: n.position.y };
    });
  }
  return nodes;
}

/**
 * Final deterministic pass: ensure no pair of nodes overlaps, regardless of
 * the output from dagre/spreadDenseRanks. Do not group only by x tolerance
 * (that detects nodes in the SAME column/rank); check actual bounding-box
 * overlap (x and y) for every pair. dagre places each connected graph
 * component INDEPENDENTLY: isolated nodes/services (with no edges, e.g. a
 * service with no inferred provider) form their own component, and dagre may
 * place them at coordinates that overlap another component. This is common
 * for a dense target with dozens of isolated services, not a rare edge case.
 *
 * Process nodes sorted by y (top to bottom); for each node, check all placed
 * nodes whose x ranges overlap (same card width, `NODE_WIDTH`) and push it
 * below the lowest one by `MIN_GAP`. Use each card's REAL height (50 for
 * topic/service, 70 for others), not a single constant. O(n²), trivial for
 * this project's graph sizes (verified up to 122 nodes).
 */

export function resolveOverlaps(nodes: Node[]): Node[] {
  const MIN_GAP = 48; // Must match `nodesep` in applyDagreLayout.

  const sorted = [...nodes].sort(
    (a, b) => a.position.y - b.position.y || a.position.x - b.position.x,
  );
  const placed: Node[] = [];
  for (const n of sorted) {
    const nx0 = n.position.x;
    const nx1 = nx0 + NODE_WIDTH;
    let minY = n.position.y;
    for (const p of placed) {
      const px0 = p.position.x;
      const px1 = px0 + NODE_WIDTH;
      if (nx0 >= px1 || px0 >= nx1) continue; // X ranges do not overlap
      const requiredY = p.position.y + cardHeight(p) + MIN_GAP;
      if (requiredY > minY) minY = requiredY;
    }
    if (minY > n.position.y) {
      n.position = { x: n.position.x, y: minY };
    }
    placed.push(n);
  }
  return nodes;
}

// ── Build graph: layout, services, severity overlay, namespace, and edges ──

export interface BuildArgs {
  graph: ComputationGraph;
  severity: SeverityMap | null;
  searchQuery: string;
}

export function buildFlow({ graph, severity, searchQuery }: BuildArgs): { nodes: Node[]; edges: Edge[] } {
  const pubSet = new Set(graph.topics.flatMap((t) => t.publishers));
  const subSet = new Set(graph.topics.flatMap((t) => t.subscribers));
  const svcProviders = new Set(graph.services.flatMap((s) => s.providers ?? []));
  // Action servers/clients: must be real ROS nodes or their edges
  // (server→action, action→client) would point to a nonexistent ID, and React Flow
  // would silently discard them (an action server that neither publishes nor
  // subscribes to anything would appear disconnected).
  const actionEndpoints = (graph.actions ?? []).flatMap((a) => [...a.servers, ...a.clients]);
  const allNodeNames = new Set<string>([
    ...graph.nodes.map((n) => n.name),
    ...pubSet, ...subSet, ...svcProviders, ...actionEndpoints,
  ]);

  // Heuristic for inferring service providers when reconnaissance does not
  // return them (a common ROS 2 case: `ros2 service list -t` does not expose the node
  // that provides them). A node’s standard services live in its namespace:
  //   /fake_navigator/describe_parameters → provider /fake_navigator
  //   /map_server/change_state            → provider /map_server
  // For services that do not match a known node (e.g. /robot/e_stop), leave them
  // orphaned — dagre will place them in their own rank.
  const nodeNamesSorted = [...allNodeNames].sort((a, b) => b.length - a.length);
  function inferServiceProvider(svcName: string): string | null {
    for (const n of nodeNamesSorted) {
      if (svcName.startsWith(n + "/")) return n;
    }
    return null;
  }

  const q = searchQuery.trim().toLowerCase();
  const matches = (name: string) => !q || name.toLowerCase().includes(q);

  // Determine dimming: when there is a query, non-matches are dimmed.
  // If a node matches, its neighbors are also focused.
  const focused = new Set<string>();
  if (q) {
    for (const t of graph.topics) {
      if (matches(t.name)) {
        focused.add(`topic:${t.name}`);
        t.publishers.forEach((p) => focused.add(p));
        t.subscribers.forEach((s) => focused.add(s));
      }
    }
    for (const n of graph.nodes) {
      if (matches(n.name)) {
        focused.add(n.name);
        n.publishes.forEach((tn) => focused.add(`topic:${tn}`));
        n.subscribes.forEach((tn) => focused.add(`topic:${tn}`));
      }
    }
    for (const s of graph.services) {
      if (matches(s.name)) {
        focused.add(`svc:${s.name}`);
        (s.providers ?? []).forEach((p) => focused.add(p));
      }
    }
  }

  const isDimmed = (id: string) => !!q && !focused.has(id);

  const nodes: Node[] = [];
  const edges: Edge[] = [];

  // ROS nodes
  for (const name of allNodeNames) {
    const isPub = pubSet.has(name);
    const isSub = subSet.has(name);
    const role: RosNodeData["role"] =
      isPub && isSub ? "mixed" : isPub ? "publisher" : isSub ? "subscriber" : "isolated";
    nodes.push({
      id: name,
      type: "ros-node",
      position: { x: 0, y: 0 },  // dagre lo calcula
      data: {
        label: name,
        role,
        severity: severity?.nodes?.[name],
        namespace: namespaceOf(name),
        dimmed: isDimmed(name),
        isRosario: isRosarioName(name),
      } as unknown as Record<string, unknown>,
    });
  }

  // Topics
  for (const t of graph.topics) {
    const id = `topic:${t.name}`;
    nodes.push({
      id,
      type: "topic-node",
      position: { x: 0, y: 0 },
      data: {
        label: t.name,
        msgType: t.type,
        severity: severity?.topics?.[t.name],
        namespace: namespaceOf(t.name),
        dimmed: isDimmed(id),
      } as unknown as Record<string, unknown>,
    });

    for (const pub of t.publishers) {
      const eid = `pub:${pub}→${t.name}`;
      const dim = isDimmed(pub) && isDimmed(id);
      edges.push({
        id: eid,
        source: pub,
        target: id,
        type: "smoothstep",
        animated: !!severity?.topics?.[t.name] && SEV_RANK[severity.topics[t.name]] >= 2,
        style: { stroke: "#22c55e", strokeWidth: 1.5, opacity: dim ? 0.15 : 1 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#22c55e", width: 14, height: 14 },
      });
    }
    for (const sub of t.subscribers) {
      const eid = `sub:${t.name}→${sub}`;
      const dim = isDimmed(sub) && isDimmed(id);
      edges.push({
        id: eid,
        source: id,
        target: sub,
        type: "smoothstep",
        animated: !!severity?.topics?.[t.name] && SEV_RANK[severity.topics[t.name]] >= 2,
        style: { stroke: "#3b82f6", strokeWidth: 1.5, opacity: dim ? 0.15 : 1 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#3b82f6", width: 14, height: 14 },
      });
    }
  }

  // Services
  for (const s of graph.services) {
    const id = `svc:${s.name}`;
    nodes.push({
      id,
      type: "service-node",
      position: { x: 0, y: 0 },
      data: {
        label: s.name,
        srvType: s.type,
        severity: severity?.services?.[s.name],
        namespace: namespaceOf(s.name),
        dimmed: isDimmed(id),
      } as unknown as Record<string, unknown>,
    });
    // Actual providers from reconnaissance or inferred by prefix
    let providers = s.providers ?? [];
    if (providers.length === 0) {
      const inferred = inferServiceProvider(s.name);
      if (inferred) providers = [inferred];
    }
    for (const prov of providers) {
      const eid = `svcprov:${prov}→${s.name}`;
      const dim = isDimmed(prov) && isDimmed(id);
      edges.push({
        id: eid,
        source: prov,
        target: id,
        type: "smoothstep",
        style: {
          stroke: "#f97316",
          strokeWidth: 1.2,
          strokeDasharray: "5,3",
          opacity: dim ? 0.15 : 1,
        },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#f97316", width: 12, height: 12 },
      });
    }
  }

  // Actions ROS 2 (no presentes en ROS 1). `ros2 action info` da servers+clients.
  for (const a of graph.actions ?? []) {
    const id = `act:${a.name}`;
    nodes.push({
      id,
      type: "action-node",
      position: { x: 0, y: 0 },
      data: {
        label: a.name,
        actionType: a.type,
        namespace: namespaceOf(a.name),
        dimmed: isDimmed(id),
      } as unknown as Record<string, unknown>,
    });
    for (const server of a.servers) {
      const eid = `actsrv:${server}→${a.name}`;
      const dim = isDimmed(server) && isDimmed(id);
      edges.push({
        id: eid,
        source: server,
        target: id,
        type: "smoothstep",
        style: { stroke: "#ec4899", strokeWidth: 1.3, strokeDasharray: "4,2", opacity: dim ? 0.15 : 1 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#ec4899", width: 12, height: 12 },
      });
    }
    for (const client of a.clients) {
      const eid = `actcli:${a.name}→${client}`;
      const dim = isDimmed(client) && isDimmed(id);
      edges.push({
        id: eid,
        source: id,
        target: client,
        type: "smoothstep",
        style: { stroke: "#f472b6", strokeWidth: 1.1, strokeDasharray: "2,3", opacity: dim ? 0.15 : 1 },
        markerEnd: { type: MarkerType.ArrowClosed, color: "#f472b6", width: 11, height: 11 },
      });
    }
  }

  return { nodes: applyDagreLayout(nodes, edges), edges };
}

// ── Filter by entity type + namespace clustering ───────────────────────────
// Pipeline: original flow → filter by entityVis → collapse namespaces (if toggle is on)
// → re-layout with dagre. The result is memoized separately from hover dimming.

export interface FilterArgs {
  flow: { nodes: Node[]; edges: Edge[] };
  entityVis: Record<EntityKind, boolean>;
  groupByNs: boolean;
  expandedNs: Set<string>;
  /** Hide ROS nodes created by ROSario modules (rospy/rclpy
   * "rosario_*" entities that appear while an injection/listening attack is in
   * progress) — do not filter real topics/services, only the tool’s ephemeral node and its edges.
    */
  hideRosario?: boolean;
}

export function filterAndCluster({ flow, entityVis, groupByNs, expandedNs, hideRosario }: FilterArgs): { nodes: Node[]; edges: Edge[] } {
  // Step 1: hide disabled types and ROSario nodes if the toggle is enabled.
  const visibleIds = new Set<string>();
  for (const n of flow.nodes) {
    const kind = TYPE_TO_KIND[n.type ?? ""];
    if (!kind || !entityVis[kind]) continue;
    if (hideRosario && kind === "ros" && (n.data as { isRosario?: boolean })?.isRosario) continue;
    visibleIds.add(n.id);
  }
  let nodes = flow.nodes.filter((n) => visibleIds.has(n.id));
  const edges = flow.edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target));

  if (!groupByNs) return { nodes: applyDagreLayout(nodes, edges), edges };

  // Step 2: clustering. Group clusterable nodes by (kind, namespace).
  // Replace each group ≥CLUSTER_THRESHOLD with a cluster node.
  const groups = new Map<string, { kind: EntityKind; ns: string; nodes: Node[] }>();
  for (const n of nodes) {
    const kind = TYPE_TO_KIND[n.type ?? ""];
    if (!kind || !CLUSTERABLE.includes(kind)) continue;
    const ns = (n.data as { namespace?: string })?.namespace ?? "/";
    if (ns === "/") continue;  // Do not group the root namespace (typically legitimate standalone nodes).
    const key = `${kind}::${ns}`;
    if (expandedNs.has(key)) continue;  // expandido manualmente
    let g = groups.get(key);
    if (!g) { g = { kind, ns, nodes: [] }; groups.set(key, g); }
    g.nodes.push(n);
  }

  // Deterministic cluster ID so React Flow does not remount on rerender.
  const clusterIdOf = (kind: EntityKind, ns: string) => `cluster::${kind}::${ns}`;
  const nodeIdToCluster = new Map<string, string>();
  const clusterNodes: Node[] = [];

  for (const [, g] of groups) {
    if (g.nodes.length < CLUSTER_THRESHOLD) continue;  // does not group singleton pairs (already simple)
    const cid = clusterIdOf(g.kind, g.ns);
    const key = `${g.kind}::${g.ns}`;
    // worst severity among children
    let worst: Severity | undefined;
    for (const child of g.nodes) {
      const sev = (child.data as { severity?: Severity })?.severity;
      if (sev && (!worst || SEV_NUM[sev] > SEV_NUM[worst])) worst = sev;
      nodeIdToCluster.set(child.id, cid);
    }
    clusterNodes.push({
      id: cid,
      type: "cluster-node",
      position: { x: 0, y: 0 },
      data: {
        label: `${g.ns}/*`,
        count: g.nodes.length,
        kinds: [g.kind],
        worstSeverity: worst,
        dimmed: false,
        // metadata for expansion
        _clusterKey: key,
      } as unknown as Record<string, unknown>,
    });
  }

  if (clusterNodes.length === 0) return { nodes: applyDagreLayout(nodes, edges), edges };

  // Step 3: replace nodes with their clusters and redirect edges.
  nodes = [
    ...nodes.filter((n) => !nodeIdToCluster.has(n.id)),
    ...clusterNodes,
  ];

  // Deduplicate edges (same src→dst after redirection to a collapsed cluster become one).
  const seen = new Set<string>();
  const newEdges: Edge[] = [];
  for (const e of edges) {
    const src = nodeIdToCluster.get(e.source) ?? e.source;
    const tgt = nodeIdToCluster.get(e.target) ?? e.target;
    if (src === tgt) continue;  // self-loop tras clustering, no aporta info
    const k = `${src}→${tgt}`;
    if (seen.has(k)) continue;
    seen.add(k);
    newEdges.push({ ...e, id: `cl:${k}`, source: src, target: tgt });
  }

  return { nodes: applyDagreLayout(nodes, newEdges), edges: newEdges };
}

// ── Diff between two graph snapshots (auto-refresh) ───────────────────────
// Compare node/topic/service names between two successive reads of the
// same target to report changes without depending on a new endpoint
// (the graph is already updated passively by each recon/audit/passive capture —
// this only detects client-side differences between two polls).

export interface GraphDiff {
  addedNodes: string[]; removedNodes: string[];
  addedTopics: string[]; removedTopics: string[];
  addedServices: string[]; removedServices: string[];
}

function setDiff(prev: Set<string>, next: Set<string>): { added: string[]; removed: string[] } {
  const added: string[] = [], removed: string[] = [];
  for (const x of next) if (!prev.has(x)) added.push(x);
  for (const x of prev) if (!next.has(x)) removed.push(x);
  return { added, removed };
}

/**
 * Diff two `ComputationGraph` snapshots for the same target. By default, ignore
 * "rosario_*" entities (ephemeral while an attack module is running — their
 * appearance/disappearance is not a real robot change and would add noise to
 * every poll during an active campaign) across nodes, topics, AND services.
 * Filtering only nodes is insufficient because some modules publish a new
 * topic instead of injecting into an existing one (`ros1_master_takeover` on
 * `/rosario_takeover_probe`, `ros1_xml_ssrf` on `/rosario_ssrf_probe`), and
 * that topic must also be excluded from the diff. The backend filters these
 * entities BEFORE persisting `graph_json` (`_strip_rosario_entities`); this
 * filter is defense in depth, not the primary mechanism.
 */
export function diffGraphs(
  prev: ComputationGraph | null,
  next: ComputationGraph,
  opts: { ignoreRosarioNodes?: boolean } = {},
): GraphDiff {
  const ignore = opts.ignoreRosarioNodes ?? true;
  const names = <T extends { name: string }>(items: T[] | undefined) => {
    const raw = (items ?? []).map((i) => i.name);
    return new Set(ignore ? raw.filter((n) => !isRosarioName(n)) : raw);
  };
  const { added: addedNodes, removed: removedNodes } = setDiff(names(prev?.nodes), names(next.nodes));
  const { added: addedTopics, removed: removedTopics } = setDiff(names(prev?.topics), names(next.topics));
  const { added: addedServices, removed: removedServices } = setDiff(names(prev?.services), names(next.services));
  return { addedNodes, removedNodes, addedTopics, removedTopics, addedServices, removedServices };
}

export function isGraphDiffEmpty(d: GraphDiff): boolean {
  return (
    d.addedNodes.length === 0 && d.removedNodes.length === 0 &&
    d.addedTopics.length === 0 && d.removedTopics.length === 0 &&
    d.addedServices.length === 0 && d.removedServices.length === 0
  );
}

/** Localized compact summary for graph change notifications. */
export function summarizeGraphDiff(d: GraphDiff, language: Language): string {
  const parts: string[] = [];
  const labels = language === "en"
    ? { nodes: "nodes", topics: "topics", services: "services" }
    : { nodes: "nodos", topics: "tópicos", services: "servicios" };
  const add = (count: number, label: string) => `+${new Intl.NumberFormat(language).format(count)} ${label}`;
  const remove = (count: number, label: string) => `−${new Intl.NumberFormat(language).format(count)} ${label}`;
  if (d.addedNodes.length) parts.push(add(d.addedNodes.length, labels.nodes));
  if (d.removedNodes.length) parts.push(remove(d.removedNodes.length, labels.nodes));
  if (d.addedTopics.length) parts.push(add(d.addedTopics.length, labels.topics));
  if (d.removedTopics.length) parts.push(remove(d.removedTopics.length, labels.topics));
  if (d.addedServices.length) parts.push(add(d.addedServices.length, labels.services));
  if (d.removedServices.length) parts.push(remove(d.removedServices.length, labels.services));
  return parts.join(" · ");
}
