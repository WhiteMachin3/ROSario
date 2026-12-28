import { useLayoutEffect, useRef } from "react";
import { useStore } from "@xyflow/react";
import type { ElkPoint } from "elkjs/lib/elk-api";
import { CARD_WIDTH, cardHeight } from "./routing";

const colors: Record<string, string> = {
  "ros-node": "#60a5fa",
  "topic-node": "#22d3ee",
  "service-node": "#a78bfa",
  "action-node": "#fbbf24",
};
export const nodeColor = (n: { type?: string }) => colors[n.type ?? ""] ?? "#94a3b8";

// At a few pixels per card, paint geometry once per frame. Keep the React Flow
// elements as the interaction and keyboard layer, with all original handlers.
export function Overview() {
  const ref = useRef<HTMLCanvasElement>(null);
  const nodes = useStore((s) => s.nodes);
  const edges = useStore((s) => s.edges);
  const transform = useStore((s) => s.transform);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const root = useStore((s) => s.domNode);
  const [x, y, z] = transform;
  const active = nodes.length >= 250 && z < 0.18 && edges.every((e) => e.type === "routed");
  useLayoutEffect(() => {
    if (!root || !active) return;
    root.classList.add("overview-active");
    return () => {
      root.classList.remove("overview-active");
    };
  }, [active, root]);
  useLayoutEffect(() => {
    if (!active) return;
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(z, 0, 0, z, x, y);
    ctx.lineWidth = 1 / z;
    for (const edge of edges) {
      const path = edge.data?.points as ElkPoint[];
      ctx.strokeStyle = String(edge.style?.stroke ?? "#64748b");
      ctx.globalAlpha = Number(edge.style?.opacity ?? 1) * 0.7;
      ctx.beginPath();
      for (const point of path) ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
    for (const node of nodes) {
      const { x: left, y: top } = node.position;
      const h = cardHeight(node);
      if (
        left * z + x > width ||
        top * z + y > height ||
        (left + CARD_WIDTH) * z + x < 0 ||
        (top + h) * z + y < 0
      )
        continue;
      ctx.globalAlpha = node.data.dimmed ? 0.25 : 1;
      ctx.fillStyle = nodeColor(node);
      ctx.fillRect(left, top, CARD_WIDTH, h);
      if (node.selected || node.data.severity || node.data.worstSeverity) {
        ctx.strokeStyle = node.selected ? "white" : "#fb7185";
        ctx.strokeRect(left, top, CARD_WIDTH, h);
      }
    }
  }, [active, nodes, edges, x, y, z, width, height]);
  return active ? (
    <canvas
      ref={ref}
      aria-hidden="true"
      width={width}
      height={height}
      className="absolute inset-0 pointer-events-none z-[1]"
    />
  ) : null;
}
