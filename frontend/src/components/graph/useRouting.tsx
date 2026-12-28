import { useEffect, useMemo, useState } from "react";
import { BaseEdge, type EdgeProps, type Node } from "@xyflow/react";
import ELK, { type ElkPoint } from "elkjs/lib/elk-api";
import workerUrl from "elkjs/lib/elk-worker.min.js?url";
import { cardHeight, CARD_WIDTH, geometry, layoutInput, type Flow, type Geometry } from "./routing";
import { applyDagreLayout } from "./graphLayout";

function RoutedEdge({ id, data, style, markerEnd }: EdgeProps) {
  const points = data?.points as ElkPoint[];
  return (
    <BaseEdge
      id={id}
      path={points.map(({ x, y }, i) => (i ? "L" : "M") + x + "," + y).join(" ")}
      style={style}
      markerEnd={markerEnd}
    />
  );
}
export const edgeTypes = { routed: RoutedEdge };

// Only topology changes require a worker. Search, severity and hover keep geometry.
export function useRouting(flow: Flow, vertical: boolean) {
  const key = useMemo(
    () =>
      JSON.stringify([
        vertical,
        flow.nodes.map((n) => [n.id, n.type]),
        flow.edges.map((e) => [e.id, e.source, e.target]),
      ]),
    [flow, vertical],
  );
  const [result, setResult] = useState<{ key: string; layout: Geometry | null }>();
  useEffect(() => {
    const [down, nodes, edges]: [boolean, string[][], string[][]] = JSON.parse(key);
    if (!nodes.length) return;
    let active = true;
    let engine: InstanceType<typeof ELK> | undefined;
    // Module loading may fail before ELK can reject its layout promise.
    const fallback = () => {
      if (active) {
        active = false;
        engine?.terminateWorker();
        setResult({ key, layout: null });
      }
    };
    const timeout = window.setTimeout(fallback, 30000);
    async function run() {
      try {
        engine = new ELK({
          workerFactory: () => {
            const worker = new Worker(workerUrl);
            worker.addEventListener("error", fallback, { once: true });
            return worker;
          },
        });
        const input = layoutInput(
          {
            nodes: nodes.map(([id, type]) => ({ id, type, position: { x: 0, y: 0 }, data: {} })),
            edges: edges.map(([id, source, target]) => ({ id, source, target })),
          },
          down,
        );
        const layout = geometry(await engine.layout(input));
        if (active) setResult({ key, layout });
      } catch {
        fallback();
      } finally {
        clearTimeout(timeout);
      }
    }
    void run();
    return () => {
      clearTimeout(timeout);
      if (active) engine?.terminateWorker();
      active = false;
    };
  }, [key]);
  return useMemo(() => {
    if (!flow.nodes.length) return { ...flow, loading: false, key };
    if (result?.key !== key) return { nodes: [], edges: [], loading: true, key };
    const layout = result.layout;
    if (!layout)
      return { nodes: applyDagreLayout(flow.nodes, flow.edges), edges: flow.edges, key, loading: false };
    return {
      key,
      loading: false,
      nodes: flow.nodes.map(
        (n): Node => ({
          ...n,
          width: CARD_WIDTH,
          height: cardHeight(n),
          position: layout.positions.get(n.id) ?? n.position,
          data: { ...n.data, vertical },
        }),
      ),
      edges: flow.edges.map((e) =>
        layout.paths.has(e.id)
          ? { ...e, type: "routed", animated: false, data: { points: layout.paths.get(e.id) } }
          : e,
      ),
    };
  }, [flow, key, result, vertical]);
}
