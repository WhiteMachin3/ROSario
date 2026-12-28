import { Overview, nodeColor } from "./Overview";
import { useEffect, useRef } from "react";
import { Controls, MiniMap, Panel, useReactFlow, useStore } from "@xyflow/react";
import { useLanguage } from "../../i18n";

export function CanvasTools({
  reset,
  layoutKey,
  selected,
  fullscreen,
  zoomRequest,
}: {
  reset?: () => void;
  layoutKey: string;
  selected?: string;
  fullscreen: boolean;
  zoomRequest?: { id: string };
}) {
  const flow = useReactFlow();
  const applied = useRef<typeof zoomRequest>(undefined);
  const zoom = useStore((s) => Math.round(s.transform[2] * 100));
  const detail = zoom < 45 ? "overview" : zoom < 90 ? "normal" : "full";
  const root = useStore((s) => s.domNode);
  useEffect(() => {
    if (root) root.dataset.detail = detail;
  }, [root, detail]);
  const { text } = useLanguage();
  useEffect(() => {
    if (!selected || !flow.viewportInitialized) return;
    const frame = requestAnimationFrame(() => {
      const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220;
      const node = flow.getNode(selected);
      if (node) {
        const bounds = flow.getNodesBounds([node]);
        const enlarge = zoomRequest?.id === selected && zoomRequest !== applied.current;
        applied.current = zoomRequest;
        // Keep a visible card under the pointer between clicks. Only pan when
        // the drawer would obscure it, or when navigation requests a close-up.
        const { x, y, zoom } = flow.getViewport();
        if (
          !enlarge &&
          root &&
          zoom >= 0.18 &&
          x + bounds.x * zoom >= 0 &&
          y + bounds.y * zoom >= 0 &&
          x + (bounds.x + bounds.width) * zoom <= root.clientWidth &&
          y + (bounds.y + bounds.height) * zoom <= root.clientHeight
        )
          return;
        void flow.setCenter(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, {
          zoom: enlarge ? 1.4 : flow.getZoom() < 0.18 ? 0.85 : flow.getZoom(),
          duration,
        });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [layoutKey, selected, flow, fullscreen, zoomRequest, root]);
  return (
    <>
      <Overview />
      <Controls showInteractive={false} fitViewOptions={{ padding: 0.1, maxZoom: 1.35 }} />
      <Panel
        position="bottom-left"
        className="!ml-16 rounded-lg border border-surface-500 bg-surface-800 px-2 py-1 text-xs font-mono"
      >
        {zoom}%
        {reset && (
          <button
            className="ml-2 text-brand-300 hover:underline"
            onClick={() => {
              reset();
              requestAnimationFrame(() => void flow.fitView({ padding: 0.1, maxZoom: 1.35 }));
            }}
          >
            {text.graphRearrange}
          </button>
        )}
      </Panel>
      <MiniMap
        ariaLabel={text.graphMap}
        pannable
        zoomable
        className="hidden md:block"
        style={{ width: 152, height: 96 }}
        maskColor="#090e17a8"
        maskStrokeColor="#67e8f9"
        nodeColor={nodeColor}
      />
    </>
  );
}
