import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ListChecks } from "lucide-react";
import { useReports } from "../hooks/queries";
import { useAnnotationEdits } from "../hooks/useAnnotationEdits";
import type { AnnotationStatus } from "../api/annotations";
import { SeverityBadge, Chip, EmptyState, SkeletonList, type Severity, SEVERITY_RANK } from "../components/ui";

const COLUMNS: AnnotationStatus[] = [
  "new", "verified", "in_remediation", "accepted_risk", "fixed", "false_positive",
];

interface TriageCard {
  hash: string;
  title: string;
  severity: Severity;
  module: string;
  targetIp: string;
  reportId: string;
  status: AnnotationStatus;
}

const SEV_FILTERS: ("all" | Severity)[] = ["all", "critical", "high", "medium", "low", "info"];

export default function TriagePage() {
  const { text, language } = useLanguage();
  const { data: reports = [], isLoading } = useReports();
  const { pending, save } = useAnnotationEdits();
  const navigate = useNavigate();
  const [sevFilter, setSevFilter] = useState<"all" | Severity>("all");
  const [targetFilter, setTargetFilter] = useState("all");

  // Show one card per finding hash.
  const cards = useMemo(() => {
    const byHash = new Map<string, TriageCard>();
    for (const r of reports) {
      for (const f of r.findings) {
        const hash = f.finding_hash;
        if (!hash || byHash.has(hash)) continue;
        byHash.set(hash, {
          hash,
          title: f.title,
          severity: f.severity as Severity,
          module: r.module_name,
          targetIp: r.target_ip || r.target_id || "—",
          reportId: r.id,
          status: (f.annotation?.status as AnnotationStatus) ?? "new",
        });
      }
    }
    return [...byHash.values()];
  }, [reports]);

  const targets = useMemo(() => [...new Set(cards.map((c) => c.targetIp))].sort(), [cards]);

  const filtered = useMemo(
    () => cards.filter((c) =>
      (sevFilter === "all" || c.severity === sevFilter) &&
      (targetFilter === "all" || c.targetIp === targetFilter)),
    [cards, sevFilter, targetFilter],
  );

  const byColumn = useMemo(() => {
    const m: Record<string, TriageCard[]> = {};
    for (const col of COLUMNS) m[col] = [];
    for (const c of filtered) (m[pending[c.hash] ?? c.status] ??= []).push(c);
    for (const k of Object.keys(m)) {
      m[k].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    }
    return m;
  }, [filtered, pending]);

  function move(hash: string, to: AnnotationStatus) {
    const card = cards.find((c) => c.hash === hash);
    if (!card || (pending[hash] ?? card.status) === to) return;
    void save(hash, { status: to });
  }

  return (
    <div className="flex flex-col gap-4 h-full">
      <div className="bg-surface-800 border border-surface-600 rounded-lg p-3 flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-lg tracking-tight font-semibold text-gray-200 flex items-center gap-2">
            <ListChecks size={15} className="text-brand-400" /> {text.triageTitle}
          </h1>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {interpolate(cards.length === 1 ? text.triageOne : text.triageMany, {
              visible: filtered.length.toLocaleString(language), total: cards.length.toLocaleString(language),
            })}
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex gap-1.5 flex-wrap">
            {SEV_FILTERS.map((s) => (
              <Chip key={s} active={sevFilter === s} onClick={() => setSevFilter(s)}>
                {s === "all" ? text.all : text[s]}
              </Chip>
            ))}
          </div>
          {targets.length > 1 && (
            <select
              aria-label={text.target}
              value={targetFilter}
              onChange={(e) => setTargetFilter(e.target.value)}
              className="bg-surface-700 border border-surface-600 rounded-lg px-2 py-1 text-xs font-mono focus:outline-none focus:border-brand-500"
            >
              <option value="all">{text.allHosts}</option>
              {targets.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          )}
        </div>
      </div>

      {isLoading ? (
        <SkeletonList rows={6} />
      ) : cards.length === 0 ? (
        <EmptyState
          icon={<ListChecks size={22} />}
          title={text.triageEmpty}
          description={text.triageHelp}
        />
      ) : (
        // Scroll each column independently to keep adjacent drop targets visible.
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          {COLUMNS.map((col) => (
            <div
              key={col}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); move(e.dataTransfer.getData("text/plain"), col); }}
              className="bg-surface-900/40 border border-surface-700 rounded-lg p-2 flex flex-col gap-2 min-h-[120px] max-h-[50vh] lg:max-h-full overflow-y-auto"
            >
              <div className="flex items-center justify-between px-1">
                <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">{text[col]}</span>
                <span className="text-[10px] text-gray-500 bg-surface-700 rounded-full px-1.5">{byColumn[col].length}</span>
              </div>
              {byColumn[col].map((c) => (
                <div
                  key={c.hash}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", c.hash)}
                  onClick={() => navigate(`/reports?report=${c.reportId}`)}
                  className="bg-surface-800 border border-surface-600 rounded-lg p-2.5 cursor-grab active:cursor-grabbing hover:border-brand-700 transition-colors"
                  title={text.triageMove}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <SeverityBadge severity={c.severity} />
                  </div>
                  <p className="text-[11px] text-gray-200 leading-snug line-clamp-3">{c.title}</p>
                  <p className="text-[10px] text-gray-500 font-mono mt-1.5 truncate">{c.module} · {c.targetIp}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
