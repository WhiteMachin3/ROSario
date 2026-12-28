import EntityFindings from "./EntityFindings";
import { useState, type ReactNode } from "react";
import type { Node } from "@xyflow/react";
import { useLanguage } from "../../i18n";
import { SegmentedControl } from "../ui";
import CopyButton from "../ui/CopyButton";

export interface Navigation {
  related: { node: Node; incoming: boolean }[];
  go: (node: Node) => void;
  back?: () => void;
  focused: boolean;
  toggleFocus: () => void;
  center: () => void;
}

export default function InspectorBody({
  node,
  nav,
  children,
  targetId,
  details,
}: {
  node: Node;
  targetId?: string;
  details: unknown;
  nav: Navigation;
  children: ReactNode;
}) {
  const { text } = useLanguage();
  const [tab, setTab] = useState("summary");
  const name = String(node.data.label ?? node.id);
  const serialized = JSON.stringify(details ?? { name }, null, 2);
  return (
    <>
      <div className="p-3 space-y-3 border-b border-surface-600">
        <div className="flex items-center justify-between gap-2 font-mono text-sm break-all">
          {name}
          <CopyButton value={name} size={15} />
        </div>
        <div className="flex flex-wrap gap-2 text-xs text-brand-300">
          {nav.back && <button onClick={nav.back}>← {text.graphPrevious}</button>}
          <button onClick={nav.center}>{text.graphCenter}</button>
          <button aria-pressed={nav.focused} onClick={nav.toggleFocus}>
            {nav.focused ? text.graphResetFocus : text.graphFocus}
          </button>
        </div>
        <SegmentedControl
          className="!grid grid-cols-2 w-full"
          value={tab}
          onChange={setTab}
          options={[
            { value: "summary", label: text.graphSummary },
            { value: "links", label: text.graphConnections + " (" + nav.related.length + ")" },
            { value: "data", label: text.graphData },
            { value: "findings", label: text.findings },
          ]}
        />
      </div>
      <div className="flex-1 overflow-auto p-3 text-xs">
        <div hidden={tab !== "summary"}>{children}</div>
        {tab === "links" && (
          <div className="space-y-1">
            {!nav.related.length && <p>{text.none}</p>}
            {nav.related.map(({ node: other, incoming }, i) => (
              <button
                key={i}
                onClick={() => nav.go(other)}
                className="block rounded-lg w-full px-3 py-2 bg-surface-700 hover:bg-surface-600 text-left break-all font-mono"
              >
                <span className="text-brand-300">{incoming ? "←" : "→"}</span>{" "}
                {String(other.data.label ?? other.id)}
              </button>
            ))}
          </div>
        )}
        {tab === "findings" && targetId && <EntityFindings targetId={targetId} name={name} />}
        {tab === "data" && (
          <div className="space-y-2">
            <CopyButton value={serialized} />
            <pre className="rounded-lg bg-surface-900 p-3 whitespace-pre-wrap break-all font-mono">
              {serialized}
            </pre>
          </div>
        )}
      </div>
    </>
  );
}
