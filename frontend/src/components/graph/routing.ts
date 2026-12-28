import type { ElkNode, ElkPoint } from "elkjs/lib/elk-api";
import type { Node, Edge } from "@xyflow/react";

export type Flow = { nodes: Node[]; edges: Edge[] };
export type Geometry = { positions: Map<string, ElkPoint>; paths: Map<string, ElkPoint[]> };

export const CARD_WIDTH = 196;
export const cardHeight = (n: Pick<Node, "type">) => (n.type === "ros-node" ? 80 : 60);

export function layoutInput(flow: Flow, vertical: boolean): ElkNode {
  const ids = new Set(flow.nodes.map((n) => n.id));
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": vertical ? "DOWN" : "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.spacing.nodeNode": "32",
      "elk.layered.spacing.nodeNodeBetweenLayers": vertical ? "60" : "84",
    },
    children: flow.nodes.map(({ id, type }) => ({
      id,
      width: CARD_WIDTH,
      height: cardHeight({ type }),
      layoutOptions: { "elk.portConstraints": "FIXED_SIDE" },
      ports: ["in", "out"].map((kind, i) => ({
        id: kind + ":" + id,
        width: 0,
        height: 0,
        layoutOptions: { "elk.port.side": (vertical ? ["NORTH", "SOUTH"] : ["WEST", "EAST"])[i] },
      })),
    })),
    edges: flow.edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({
        id: e.id,
        sources: ["out:" + e.source],
        targets: ["in:" + e.target],
      })),
  };
}

export function geometry(result: ElkNode): Geometry {
  const positions = new Map<string, ElkPoint>();
  const paths = new Map<string, ElkPoint[]>();
  for (const n of result.children ?? []) positions.set(n.id, { x: n.x ?? 0, y: n.y ?? 0 });
  for (const e of result.edges ?? []) {
    const section = e.sections?.[0];
    if (section) paths.set(e.id, [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]);
  }
  return { positions, paths };
}
