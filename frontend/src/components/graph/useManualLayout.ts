import { useCallback, useMemo, useState } from "react";
import type { NodeChange, XYPosition } from "@xyflow/react";
import { CARD_WIDTH, cardHeight, type Flow } from "./routing";

interface Manual {
  key: string;
  positions: Map<string, XYPosition>;
}

// Keep pointer adjustments local to a single topology. ELK bend points are
// valid for untouched edges only. Reset restores the exact original routes.
export function useManualLayout(flow: Flow, key: string) {
  const [manual, setManual] = useState<Manual>();
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const moves = changes.filter((c) => c.type === "position" && c.position);
      if (!moves.length) return;
      setManual((prev) => {
        const positions = new Map(prev?.key === key ? prev.positions : undefined);
        for (const move of moves) {
          if (move.type !== "position" || !move.position) continue;
          const { id, position } = move;
          const node = flow.nodes.find((n) => n.id === id);
          if (!node) continue;
          const overlaps =
            !move.dragging &&
            flow.nodes.some((other) => {
              if (other.id === id) return false;
              const p = positions.get(other.id) ?? other.position;
              return (
                Math.abs(position.x - p.x) < CARD_WIDTH + 8 &&
                position.y < p.y + cardHeight(other) + 8 &&
                p.y < position.y + cardHeight(node) + 8
              );
            });
          if (overlaps) positions.delete(id);
          else positions.set(id, position);
        }
        return { key, positions };
      });
    },
    [flow.nodes, key],
  );
  const positions = manual?.key === key ? manual.positions : undefined;
  const adjusted = useMemo(() => {
    if (!positions?.size) return flow;
    return {
      nodes: flow.nodes.map((n) => (positions.has(n.id) ? { ...n, position: positions.get(n.id)! } : n)),
      edges: flow.edges.map((e) =>
        positions.has(e.source) || positions.has(e.target) ? { ...e, type: "smoothstep" } : e,
      ),
    };
  }, [flow, positions]);
  return { ...adjusted, onNodesChange, reset: positions?.size ? () => setManual(undefined) : undefined };
}
