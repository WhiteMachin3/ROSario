import { X, Maximize, ArrowRightLeft, ArrowUpDown } from "lucide-react";
import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { SegmentedControl, SEVERITY_ORDER } from "../ui";
import { type EntityKind, KIND_COLOR } from "./nodeCards";
import type { useGraphPreferences } from "./useGraphPreferences";

interface Props {
  settings: ReturnType<typeof useGraphPreferences>;
  nodes: number;
  edges: number;
  namespaces: string[];
}
export default function GraphToolbar({ settings, nodes, edges, namespaces }: Props) {
  const { text } = useLanguage();
  const {
    entityVis,
    setEntityVis,
    groupByNs,
    setGroupByNs,
    hideRosario,
    setHideRosario,
    viewMode,
    setViewMode,
    vertical,
    setVertical,
    severityFilter,
    setSeverityFilter,
    namespace,
    setNamespace,
    expandedNs,
    setExpandedNs,
    fullscreen,
    setFullscreen,
  } = settings;
  const entityLabels: Record<EntityKind, string> = {
    ros: text.graphNodesFilter,
    topic: text.graphTopicsFilter,
    service: text.graphServicesFilter,
    action: text.graphActionsFilter,
  };

  return (
    <div className="flex items-center gap-2 flex-wrap text-xs bg-surface-800/60 border border-surface-700 rounded-lg px-3 py-2">
      {/* View mode toggle — list is an alternative to the canvas for quick analysis */}
      <SegmentedControl
        value={viewMode}
        onChange={setViewMode}
        options={[
          { value: "graph", label: text.graphShort },
          { value: "list", label: text.targetListView },
        ]}
      />
      <span className="text-gray-700">·</span>
      <span className="text-gray-500 uppercase tracking-widest text-[10px] font-semibold">{text.graphVisibility}</span>
      {(Object.keys(entityLabels) as EntityKind[]).map((k) => {
        const on = entityVis[k];
        return (
          <button
            key={k}
            aria-pressed={on}
            type="button"
            onClick={() => setEntityVis((s) => ({ ...s, [k]: !s[k] }))}
            className={`px-2 py-0.5 rounded border transition-colors ${
              on ? KIND_COLOR[k] : "border-surface-600 text-gray-400 line-through"
            }`}
            title={interpolate(on ? text.graphFilterHide : text.graphFilterShow, { name: entityLabels[k] })}
          >
            {entityLabels[k]}
          </button>
        );
      })}
      <span className="text-gray-700">·</span>
      <select
        aria-label={text.severity}
        value={severityFilter}
        onChange={(e) => setSeverityFilter(e.target.value)}
        className="rounded border border-surface-500 bg-surface-900 px-2 py-1 text-gray-300"
      >
        <option value="">
          {text.severity} · {text.all}
        </option>
        {SEVERITY_ORDER.map((level) => (
          <option key={level} value={level}>
            {text[level]}
          </option>
        ))}
      </select>
      {(namespaces.length > 1 || namespace) && (
        <select
          aria-label={text.graphNamespace}
          value={namespace}
          onChange={(e) => setNamespace(e.target.value)}
          className="max-w-40 rounded border border-surface-500 bg-surface-900 px-2 py-1 text-gray-300"
        >
          <option value="">{text.graphNamespace}</option>
          {namespaces.map((ns) => (
            <option key={ns}>{ns}</option>
          ))}
        </select>
      )}
      {viewMode === "graph" && (
        <>
          <button
            type="button"
            aria-pressed={groupByNs}
            onClick={() => setGroupByNs((v) => !v)}
            className={`px-2 py-0.5 rounded border transition-colors ${
              groupByNs
                ? "border-purple-700 text-purple-300 bg-purple-950/30"
                : "border-surface-600 text-gray-400 hover:text-gray-200"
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
            aria-pressed={hideRosario}
            onClick={() => setHideRosario((v) => !v)}
            className={`px-2 py-0.5 rounded border transition-colors ${
              hideRosario
                ? "border-amber-700 text-amber-300 bg-amber-950/30"
                : "border-surface-600 text-gray-400 hover:text-gray-200"
            }`}
            title={text.rosarioNodesHint}
          >
            {hideRosario ? text.hideRosarioOn : text.hideRosario}
          </button>
          <span className="text-gray-700">·</span>
          <button
            type="button"
            className="rounded border border-surface-500 p-1 text-brand-300"
            onClick={() => setVertical((v) => !v)}
            aria-label={text.graphOrientation}
            title={text.graphOrientation}
          >
            {vertical ? <ArrowUpDown size={15} /> : <ArrowRightLeft size={15} />}
          </button>
          <span className="text-gray-500">
            {interpolate(text.graphSize, { nodes: String(nodes), edges: String(edges) })}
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
        {fullscreen ? (
          <>
            <X size={12} /> {text.exitFullscreen}
          </>
        ) : (
          <>
            <Maximize size={12} /> {text.fullscreen}
          </>
        )}
      </button>
    </div>
  );
}
