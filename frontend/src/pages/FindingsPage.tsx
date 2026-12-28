import {usePageFilter} from "../hooks/usePageFilter";
import LoadError from "../components/ui/LoadError";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ShieldAlert, Search, X, ChevronRight, ChevronDown, ArrowRight } from "lucide-react";
import { useFindings } from "../hooks/queries";
import { SEVERITY_BG, SEVERITY_RANK, type Severity, SkeletonList, EmptyState, Chip } from "../components/ui";

const SEV_FILTERS: ("all" | Severity)[] = ["all", "critical", "high", "medium", "low", "info"];

export default function FindingsPage() {
  const { text, language } = useLanguage();
  const navigate = useNavigate();
  const { data: findings = [], isLoading, isError, refetch } = useFindings();
  const [search, setSearch] = usePageFilter<string>("FindingsPage.query","");
  const [sevFilter, setSevFilter] = usePageFilter<"all" | Severity>("findings.severity","all");
  const [moduleFilter, setModuleFilter] = usePageFilter<string>("findings.module","all");
  const [open, setOpen] = useState<string | null>(null);

  const modules = useMemo(
    () => [...new Set(findings.flatMap((f) => f.affected.map((a) => a.module)))].sort(),
    [findings],
  );

  const sevCounts = useMemo(() => {
    const c: Record<string, number> = { all: findings.length };
    for (const f of findings) c[f.severity] = (c[f.severity] ?? 0) + 1;
    return c;
  }, [findings]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return findings.filter((f) => {
      if (sevFilter !== "all" && f.severity !== sevFilter) return false;
      if (moduleFilter !== "all" && !f.affected.some((a) => a.module === moduleFilter)) return false;
      if (!q) return true;
      return f.title.toLowerCase().includes(q) || f.affected.some((a) => a.target_ip.toLowerCase().includes(q));
    });
  }, [findings, search, sevFilter, moduleFilter]);

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="flex items-center gap-2">
        <ShieldAlert size={20} className="text-brand-400" />
        <h1 className="text-lg font-semibold text-gray-100">{text.findings}</h1>
        <span className="text-xs text-gray-500">({interpolate(findings.length === 1 ? text.findingOne : text.findingMany, { count: findings.length.toLocaleString(language) })})</span>
      </div>
      <p className="text-xs text-gray-500">
        {text.findingHelp}
      </p>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={text.findingSearch}
            className="bg-surface-800 border border-surface-600 rounded pl-7 pr-7 py-1.5 text-xs focus:outline-none focus:border-brand-500 w-64"
            aria-label={text.searchFindings}
          />
          {search && (
            <button onClick={() => setSearch("")} aria-label={text.clearSearch} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-200">
              <X size={12} />
            </button>
          )}
        </div>
        <div className="flex gap-1.5 flex-wrap">
          {SEV_FILTERS.map((s) => {
            const count = sevCounts[s] ?? 0;
            return (
              <Chip
                key={s}
                active={sevFilter === s}
                disabled={count === 0 && s !== "all"}
                onClick={() => setSevFilter(s)}
              >
                {s === "all" ? text.all : text[s]} <span className="text-gray-400">{count}</span>
              </Chip>
            );
          })}
        </div>
        {modules.length > 0 && (
          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="bg-surface-800 border border-surface-600 rounded px-2 py-1.5 text-xs text-gray-300 focus:outline-none focus:border-brand-500"
            aria-label={text.moduleFilter}
          >
            <option value="all">{text.allModules}</option>
            {modules.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        )}
      </div>

      {isError ? <LoadError retry={refetch}/> : isLoading ? (
        <SkeletonList rows={6} />
      ) : filtered.length === 0 ? (
        findings.length === 0 ? (
          <EmptyState
            icon={<ShieldAlert size={22} />}
            title={text.noCampaignFindings}
            description={text.triageHelp}
          />
        ) : (
          <p className="text-xs text-gray-500">{text.noMatchingFindings}</p>
        )
      ) : (
        <div className="space-y-2">
          {filtered
            .slice()
            .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || b.occurrences - a.occurrences)
            .map((f) => {
              const id = `${f.severity}:${f.title}`;
              const isOpen = open === id;
              return (
                <div key={id} className="rounded-lg border border-surface-600 bg-surface-800/50 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : id)}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left hover:bg-surface-700/40"
                    aria-expanded={isOpen}
                  >
                    <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 ${SEVERITY_BG[f.severity]}`}>
                      {(text[f.severity] ?? f.severity).toUpperCase()}
                    </span>
                    <span className="flex-1 min-w-0 text-sm text-gray-100 truncate">{f.title}</span>
                    <span className="text-[11px] text-gray-500 text-right max-w-[42%]">
                      {interpolate(f.target_count === 1 ? text.hostOne : text.hostMany, {
                        count: f.target_count.toLocaleString(language),
                      })} · {f.occurrences.toLocaleString(language)}×
                    </span>
                    {isOpen ? <ChevronDown size={15} className="text-gray-500 shrink-0" /> : <ChevronRight size={15} className="text-gray-500 shrink-0" />}
                  </button>
                  {isOpen && (
                    <div className="border-t border-surface-700 divide-y divide-surface-700/60">
                      {f.affected.map((a) => (
                        <button
                          key={`${a.report_id}`}
                          type="button"
                          onClick={() => navigate(`/reports?report=${a.report_id}`)}
                          className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-xs hover:bg-surface-700/40 group"
                          title={text.openReport}
                        >
                          <span className="font-mono text-green-400">{a.target_ip}</span>
                          <span className="text-gray-500">·</span>
                          <span className="font-mono text-brand-300">{a.module}</span>
                          <ArrowRight size={12} className="ml-auto text-gray-500 group-hover:text-brand-400" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}
    </div>
  );
}
