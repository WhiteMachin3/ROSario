import { useMemo, useState } from "react";
import { Search, Clock, ChevronDown, Cpu } from "lucide-react";
import { MODULE_CATALOG } from "../../components/audit/ModuleSelector";
import { moduleDocFor } from "../../data/moduleDocs";
import { physRiskOf, PHYS_RISK_META } from "../../data/physRisk";
import { useModules } from "../../hooks/queries";
import { Callout, Code } from "../../components/docs/DocPrimitives";
import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { localizedModule } from "../../i18n/modules";

/**
 * Documentation — Catalog module reference (hybrid mode).
 *
 * Combines three sources: the curated frontend catalog (MODULE_CATALOG: label,
 * description, phase, risk, required parameters), the LIVE backend manifest
 * (required/optional parameters, duration — the structural source of truth), and
 * MODULE_DOCS (how it works and what it produces). Searchable and filterable.
 */

const PHASES = ["recon", "exploit", "post"] as const;
type Phase = (typeof PHASES)[number];

const phaseAccent: Record<Phase, string> = {
  recon: "text-blue-400",
  exploit: "text-yellow-400",
  post: "text-red-400",
};
const riskBadge: Record<string, string> = {
  critical: "bg-red-900 text-red-300",
  high: "bg-orange-900 text-orange-300",
  medium: "bg-yellow-900 text-yellow-200",
  low: "bg-surface-600 text-gray-400",
};
const rosTag: Record<string, string> = {
  "1": "bg-purple-900 text-purple-300",
  "2": "bg-cyan-900 text-cyan-300",
  any: "bg-surface-600 text-gray-400",
};

export default function ModuleReference() {
  const { language, text } = useLanguage();
  const phaseLabel: Record<Phase, string> = {
    recon: text.phaseRecon,
    exploit: text.phaseExploit,
    post: text.phasePost,
  };
  const riskLabel: Record<string, string> = {
    critical: text.critical,
    high: text.high,
    medium: text.medium,
    low: text.low,
  };
  const { data: manifests } = useModules();
  const [query, setQuery] = useState("");
  const [phaseFilter, setPhaseFilter] = useState<Phase | "all">("all");
  const [rosFilter, setRosFilter] = useState<"all" | "1" | "2" | "any">("all");
  const [openName, setOpenName] = useState<string | null>(null);

  // Index the manifest by name to merge the structural source of truth.
  const manifestByName = useMemo(() => {
    const m = new Map<string, NonNullable<typeof manifests>[number]>();
    (manifests ?? []).forEach((x) => m.set(x.name, x));
    return m;
  }, [manifests]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MODULE_CATALOG.filter((m) => {
      if (phaseFilter !== "all" && m.phase !== phaseFilter) return false;
      if (rosFilter !== "all" && m.ros !== rosFilter) return false;
      if (!q) return true;
      const copy = localizedModule(m, language);
      const doc = moduleDocFor(m.name, language);
      return (
        m.name.toLowerCase().includes(q) ||
        copy.label.toLowerCase().includes(q) ||
        copy.description.toLowerCase().includes(q) ||
        (doc?.how ?? "").toLowerCase().includes(q) ||
        (doc?.produces ?? "").toLowerCase().includes(q)
      );
    });
  }, [query, phaseFilter, rosFilter, language]);

  const byPhase = useMemo(() => {
    const groups: Record<Phase, typeof MODULE_CATALOG> = { recon: [], exploit: [], post: [] };
    for (const m of filtered) groups[m.phase as Phase].push(m);
    return groups;
  }, [filtered]);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h2 className="text-lg font-semibold text-gray-100">{text.docsModules}</h2>
        <p className="text-sm text-gray-400">
          {interpolate(text.moduleReferenceIntro, { count: String(MODULE_CATALOG.length) })}
        </p>
        <p className="text-xs text-gray-500">
          {text.moduleRiskIntro}{" "}
          <span className={`px-1 rounded border ${PHYS_RISK_META[0].badge}`}>N0</span> {text.riskLevelN0} ·{" "}
          <span className={`px-1 rounded border ${PHYS_RISK_META[1].badge}`}>N1</span> {text.riskLevelN1} ·{" "}
          <span className={`px-1 rounded border ${PHYS_RISK_META[2].badge}`}>N2</span> {text.riskLevelN2} ·{" "}
          <span className={`px-1 rounded border ${PHYS_RISK_META[3].badge}`}>N3</span> {text.riskLevelN3}.{" "}
          {text.moduleRiskScaleTail}
        </p>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2 sticky top-0 z-10 bg-surface-900/95 backdrop-blur py-2 -my-2">
        <div className="relative">
          <Search size={12} className="absolute left-2.5 top-2.5 text-gray-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={text.searchModuleTechnique}
            className="pl-7 pr-2 py-1.5 text-xs bg-surface-800 border border-surface-600 rounded text-gray-200 focus:border-brand-500 focus:outline-none w-64"
          />
        </div>
        <FilterGroup
          value={phaseFilter}
          onChange={(v) => setPhaseFilter(v as Phase | "all")}
          options={[["all", text.all], ["recon", phaseLabel.recon], ["exploit", phaseLabel.exploit], ["post", phaseLabel.post]]}
        />
        <FilterGroup
          value={rosFilter}
          onChange={(v) => setRosFilter(v as "all" | "1" | "2" | "any")}
          options={[["all", "ROS *"], ["1", "ROS 1"], ["2", "ROS 2"], ["any", "1+2"]]}
        />
        <span className="text-[11px] text-gray-500 ml-auto">{interpolate(text.moduleCount, { count: String(filtered.length) })}</span>
      </div>

      {filtered.length === 0 && (
        <p className="text-xs text-gray-500">{text.noModuleMatches}</p>
      )}

      {PHASES.map((phase) =>
        byPhase[phase].length === 0 ? null : (
          <div key={phase} className="space-y-2">
            <h3 className={`text-[11px] font-bold uppercase tracking-widest ${phaseAccent[phase]}`}>
              {phaseLabel[phase]} <span className="text-gray-600 font-normal">({byPhase[phase].length})</span>
            </h3>
            <div className="space-y-2">
              {byPhase[phase].map((m) => {
                const doc = moduleDocFor(m.name, language);
                const copy = localizedModule(m, language);
                const manifest = manifestByName.get(m.name);
                const isOpen = openName === m.name;
                return (
                  <div key={m.name} className="rounded-lg border border-surface-600 bg-surface-800/50 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setOpenName(isOpen ? null : m.name)}
                      className="w-full flex items-start gap-2.5 px-3.5 py-2.5 text-left hover:bg-surface-700/40"
                      aria-expanded={isOpen}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-sm text-gray-100">{copy.label}</span>
                          <code className="font-mono text-[11px] text-brand-300">{m.name}</code>
                        </div>
                        <p className="text-xs text-gray-400 mt-0.5 line-clamp-1">{copy.description}</p>
                      </div>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 border ${PHYS_RISK_META[physRiskOf(m.name)].badge}`}
                        title={text[`riskLevelN${physRiskOf(m.name)}` as "riskLevelN0" | "riskLevelN1" | "riskLevelN2" | "riskLevelN3"]}
                      >
                        {text[`riskShortN${physRiskOf(m.name)}` as "riskShortN0" | "riskShortN1" | "riskShortN2" | "riskShortN3"]}
                      </span>
                      <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 ${rosTag[m.ros]}`}>
                        ROS{m.ros === "any" ? "1+2" : m.ros}
                      </span>
                      <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 ${riskBadge[m.risk]}`}>
                        {riskLabel[m.risk] ?? m.risk}
                      </span>
                      <ChevronDown size={15} className={`text-gray-500 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                    </button>

                    {isOpen && (
                      <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-surface-700 text-sm">
                        <p className="text-gray-300">{copy.description}</p>

                        <div className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${PHYS_RISK_META[physRiskOf(m.name)].badge}`}>
                          <span className="font-bold shrink-0">{text[`riskLevelN${physRiskOf(m.name)}` as "riskLevelN0" | "riskLevelN1" | "riskLevelN2" | "riskLevelN3"]}:</span>
                          <span className="opacity-90">{copy.description}</span>
                        </div>

                        {doc && (
                          <div className="grid sm:grid-cols-2 gap-3">
                            <DetailBox title={text.howItWorks}>{doc.how}</DetailBox>
                            <DetailBox title={text.whatItProduces}>{doc.produces}</DetailBox>
                          </div>
                        )}

                        {doc?.note && <Callout tone="info">{doc.note}</Callout>}

                        {/* Backend structural source of truth */}
                        <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-xs text-gray-400">
                          <span className="inline-flex items-center gap-1.5">
                            <Cpu size={12} className="text-gray-500" /> {text.queue}: <Code>{manifest?.queue ?? (m.ros === "1" ? "ros1" : m.ros === "2" ? "ros2" : "—")}</Code>
                          </span>
                          {manifest?.default_duration != null && (
                            <span className="inline-flex items-center gap-1.5">
                              <Clock size={12} className="text-gray-500" /> {text.defaultDuration} {manifest.default_duration}s
                            </span>
                          )}
                        </div>

                        <ParamsRow
                          label={text.requiredParameters}
                          params={manifest?.required_params}
                          empty={text.noParameters}
                        />
                        <ParamsRow
                          label={text.optionalParameters}
                          params={manifest?.optional_params}
                          empty={text.noParameters}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )
      )}
    </div>
  );
}

function FilterGroup({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="flex items-center border border-surface-600 rounded overflow-hidden text-xs">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={`px-2 py-1.5 ${value === v ? "bg-brand-700 text-white" : "text-gray-400 hover:text-gray-200"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function DetailBox({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-surface-600 bg-surface-800/60 px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500 mb-1">{title}</p>
      <p className="text-sm text-gray-300 leading-relaxed">{children}</p>
    </div>
  );
}

function ParamsRow({ label, params, empty }: { label: string; params?: string[]; empty: string }) {
  return (
    <div className="flex items-baseline gap-2 flex-wrap text-xs">
      <span className="text-gray-500 shrink-0">{label}:</span>
      {params && params.length > 0 ? (
        params.map((p) => (
          <code key={p} className="font-mono text-[11px] rounded bg-surface-700/80 px-1.5 py-0.5 text-brand-300">
            {p}
          </code>
        ))
      ) : (
        <span className="text-gray-600 italic">{empty}</span>
      )}
    </div>
  );
}
