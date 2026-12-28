import {usePageFilter} from "../hooks/usePageFilter";
import LoadError from "../components/ui/LoadError";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { useMemo, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Search, X, Check, ChevronRight, FileText, Undo2, GitCompare, Crosshair, Trash2, Lock, Radio, Database } from "lucide-react";
import { reportsApi } from "../api/reports";
import { auditsApi } from "../api/audits";
import { useAnnotationEdits } from "../hooks/useAnnotationEdits";
import type { AnnotationStatus } from "../api/annotations";
import { useReports, useServerCache, useTargets, qk } from "../hooks/queries";
import { useStore } from "../store";
import type { AuditReport, Finding, GraphDiff, SuggestedAttack } from "../api/types";
import { Card, SeverityBadge, type Severity, SEVERITY_BG, SEVERITY_RANK, CopyButton, SkeletonList, Chip } from "../components/ui";
import { mitreName, mitreUrl, isIcsTechnique, cvssBadgeClass } from "../data/mitre";

function MitreBadge({ id }: { id: string }) {
  return (
    <a
      href={mitreUrl(id)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={mitreName(id)}
      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold hover:underline ${
        isIcsTechnique(id)
          ? "bg-purple-900/60 text-purple-300"
          : "bg-blue-900/60 text-blue-300"
      }`}
    >
      {id}
    </a>
  );
}

function CvssBadge({ score, vector }: { score: number; vector?: string | null }) {
  return (
    <span
      title={vector ?? `CVSS ${score.toFixed(1)}`}
      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${cvssBadgeClass(score)}`}
    >
      CVSS {score.toFixed(1)}
    </span>
  );
}

const ANN_STATUS: Record<string, { chip: string }> = {
  new:            { chip: "bg-surface-600 text-gray-300" },
  verified:       { chip: "bg-blue-900 text-blue-300" },
  false_positive: { chip: "bg-red-900 text-red-300" },
  accepted_risk:  { chip: "bg-amber-900 text-amber-300" },
  in_remediation: { chip: "bg-purple-900 text-purple-300" },
  fixed:          { chip: "bg-green-900 text-green-300" },
};
const ANN_ORDER: AnnotationStatus[] = ["new", "verified", "false_positive", "accepted_risk", "in_remediation", "fixed"];

function AnnotationEditor({ f }: { f: Finding }) {
  const { text } = useLanguage();
  const { pending, save } = useAnnotationEdits();
  const [draft, setDraft] = useState<string | null>(null);
  const hash = f.finding_hash;
  if (!hash) return null;
  const saving = hash in pending;
  const status = pending[hash] ?? f.annotation?.status ?? "new";
  const note = draft ?? f.annotation?.note ?? "";

  return (
    <div className="mt-2 border border-surface-600 bg-surface-800/60 rounded p-2 space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-gray-500 uppercase tracking-wider">{text.triage}</span>
        <select
          value={status}
          onChange={(e) => save(hash, { status: e.target.value as AnnotationStatus })}
          className="bg-surface-900 border border-surface-600 rounded px-1.5 py-1 text-xs text-gray-200 focus:outline-none focus:border-brand-500"
          aria-label={text.triageStatus}
        >
          {ANN_ORDER.map((s) => <option key={s} value={s}>{text[s]}</option>)}
        </select>
        {saving && <span className="text-[10px] text-gray-500">{text.saving}</span>}
      </div>
      <input
        value={note}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { if (draft !== null && (saving || note !== (f.annotation?.note ?? ""))) save(hash, { note }); }}
        placeholder={text.optionalNote}
        className="w-full bg-surface-900 border border-surface-600 rounded px-2 py-1 text-xs text-gray-200 focus:outline-none focus:border-brand-500"
        aria-label={text.findingNote}
      />
    </div>
  );
}

function DiffList({ label, items, tone }: { label: string; items: string[]; tone: "add" | "del" | "mod" }) {
  if (!items.length) return null;
  const cls = tone === "add" ? "text-green-400" : tone === "del" ? "text-red-400" : "text-yellow-400";
  const sign = tone === "add" ? "+" : tone === "del" ? "−" : "~";
  return (
    <div className="text-[11px]">
      <span className="text-gray-500">{label}:</span>{" "}
      {items.map((it) => (
        <span key={it} className={`font-mono ${cls} mr-2`}>{sign} {it}</span>
      ))}
    </div>
  );
}

function GraphDiffPanel({ diff }: { diff: GraphDiff }) {
  const { text, language } = useLanguage();
  const d = diff.diff;
  const formatCount = new Intl.NumberFormat(language).format;
  const range = ({ before, after }: { before: number; after: number }) =>
    `${formatCount(before)} → ${formatCount(after)}`;
  const empty = !d.nodes_added.length && !d.nodes_removed.length && !d.topics_added.length &&
    !d.topics_removed.length && !d.topics_modified.length && !d.services_added.length && !d.services_removed.length;
  return (
    <div className="space-y-1 bg-surface-900/60 rounded p-2">
      <p className="text-[10px] text-gray-500">
        {interpolate(text.graphCounts, { nodes: range(d.counts.nodes), topics: range(d.counts.topics), services: range(d.counts.services) })}
      </p>
      {empty && <p className="text-[11px] text-gray-500 italic">{text.graphNoChange}</p>}
      <DiffList label={text.graphNodes} items={d.nodes_added} tone="add" />
      <DiffList label={text.graphNodes} items={d.nodes_removed} tone="del" />
      <DiffList label={text.graphTopics} items={d.topics_added} tone="add" />
      <DiffList label={text.graphTopics} items={d.topics_removed} tone="del" />
      <DiffList label={text.graphChangedTopics} items={d.topics_modified} tone="mod" />
      <DiffList label={text.graphServices} items={d.services_added} tone="add" />
      <DiffList label={text.graphServices} items={d.services_removed} tone="del" />
    </div>
  );
}

function ReportActions({ report }: { report: AuditReport }) {
  const { text } = useLanguage();
  const qc = useServerCache();
  const pushToast = useStore((s) => s.pushToast);
  const [diff, setDiff] = useState<GraphDiff | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [reverting, setReverting] = useState(false);

  if (!report.revertable && !report.reverted && !report.has_graph_diff) return null;

  async function doRevert() {
    setReverting(true);
    try {
      await auditsApi.revert(report.session_id);
      qc.invalidateQueries({ queryKey: ["reports"] });
      qc.invalidateQueries({ queryKey: ["sessions"] });
    } catch (error) {
      // Preserve the server detail when available.
      const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      pushToast({
        message: detail || text.restoreWarning,
        tone: "error",
      });
    } finally {
      setReverting(false);
    }
  }
  async function toggleDiff() {
    if (diff) { setDiff(null); return; }
    setLoadingDiff(true);
    try { setDiff(await auditsApi.graphDiff(report.session_id)); }
    catch { pushToast({ message: text.comparisonError, tone: "error" }); }
    finally { setLoadingDiff(false); }
  }

  return (
    <div className="flex flex-col gap-2 border border-surface-600 rounded p-2 bg-surface-800/40">
      <div className="flex items-center gap-2 flex-wrap">
        {report.revertable && (
          <button
            onClick={doRevert}
            disabled={reverting}
            className="inline-flex items-center gap-1 text-xs text-red-300 border border-red-800 hover:border-red-600 bg-red-500/10 px-2 py-1 rounded disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-brand-500/60"
            title={text.restoreStateHint}
          >
            <Undo2 size={12} /> {reverting ? text.stateRestoring : text.restoreState}
          </button>
        )}
        {report.reverted && (
          <span className="inline-flex items-center gap-1 text-xs text-green-300 bg-green-900/40 px-2 py-1 rounded">
            <Check size={12} /> {text.stateRestored}
          </span>
        )}
        {report.has_graph_diff && (
          <button
            onClick={toggleDiff}
            className="inline-flex items-center gap-1 text-xs text-brand-400 border border-brand-800 hover:border-brand-600 bg-brand-500/10 px-2 py-1 rounded focus:outline-none focus:ring-2 focus:ring-brand-500/60"
            title={text.graphComparisonHint}
            aria-expanded={Boolean(diff)}
          >
            <GitCompare size={12} /> {diff ? text.hideGraphComparison : text.graphComparison}
          </button>
        )}
      </div>
      {loadingDiff && <span className="text-[11px] text-gray-500">{text.loadingComparison}</span>}
      {diff && <GraphDiffPanel diff={diff} />}
    </div>
  );
}

function suggestionReasonText(s: SuggestedAttack, text: ReturnType<typeof useLanguage>["text"]): string {
  const key = s.reason_key;
  const template = key ? text[key as keyof typeof text] : undefined;
  if (!template) return s.reason;
  const entity = s.reason_entity ?? String(s.params.topic ?? s.params.service_name ?? "");
  return template.replace("{entity}", entity);
}

// Next kill-chain steps: proposals derived from reconnaissance. Each
// one pre-fills the AuditLauncher (module + params) — suggests, does not execute.
function SuggestedAttacks({ report }: { report: AuditReport }) {
  const { text } = useLanguage();
  const navigate = useNavigate();
  const { data: targets = [] } = useTargets();
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const setPendingPrefill = useStore((s) => s.setPendingPrefill);
  const pushToast = useStore((s) => s.pushToast);

  const suggestions = report.suggested_attacks ?? [];
  if (suggestions.length === 0) return null;

  function launch(s: SuggestedAttack) {
    const target = targets.find((t) => t.id === report.target_id);
    if (!target) {
      pushToast({ message: text.targetUnavailableRerunRecon, tone: "error" });
      return;
    }
    setSelectedTarget(target);
    setPendingPrefill({ module: s.module_name, params: s.params });
    navigate("/audit");
  }

  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold text-brand-400 flex items-center gap-1.5">
        <Crosshair size={13} /> {text.reportSuggestedNextSteps} ({suggestions.length})
        <span className="text-[10px] font-normal text-gray-500">{text.suggestedAttackChain}</span>
      </h3>
      <div className="space-y-1.5">
        {suggestions.map((s, i) => (
          <div
            key={i}
            className="flex items-start gap-3 border border-surface-600 rounded p-2.5 bg-surface-800/40"
          >
            <SeverityBadge severity={s.severity as Severity} />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-mono text-gray-200">{s.module_name}</p>
              <p className="text-[11px] text-gray-400 leading-snug mt-0.5">{suggestionReasonText(s, text)}</p>
              {Object.keys(s.params).length > 0 && (
                <p className="text-[10px] text-gray-500 font-mono mt-1 truncate">
                  {Object.entries(s.params).map(([k, v]) => `${k}=${v}`).join(" · ")}
                </p>
              )}
            </div>
            <button
              onClick={() => launch(s)}
              className="shrink-0 inline-flex items-center gap-1 text-xs text-brand-300 border border-brand-700 hover:border-brand-500 bg-brand-500/10 px-2.5 py-1 rounded focus:outline-none focus:ring-2 focus:ring-brand-500/60"
              title={text.prefillLaunchHint}
            >
              <Crosshair size={12} /> {text.launch}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function FindingCard({ f }: { f: Finding }) {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);
  const techniques = f.mitre_techniques ?? [];
  const hasMeta = techniques.length > 0 || f.cvss_score != null;
  const annStatus = f.annotation?.status && f.annotation.status !== "new" ? f.annotation.status : null;
  return (
    <div className="border border-surface-600 rounded p-3 space-y-1">
      <button
        onClick={() => setOpen((x) => !x)}
        className="w-full text-left flex items-center gap-2 focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded"
        aria-expanded={open}
      >
        <SeverityBadge severity={f.severity as Severity} />
        <span className="text-sm text-gray-200">{f.title}</span>
        {annStatus && (
          <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 ${ANN_STATUS[annStatus]?.chip ?? ""}`}>
            {ANN_ORDER.includes(annStatus as AnnotationStatus) ? text[annStatus as AnnotationStatus] : annStatus}
          </span>
        )}
        <ChevronRight
          size={14}
          className={`ml-auto text-gray-500 transition-transform ${open ? "rotate-90" : ""}`}
        />
      </button>
      {hasMeta && (
        <div className="flex flex-wrap items-center gap-1">
          {f.cvss_score != null && <CvssBadge score={f.cvss_score} vector={f.cvss_vector} />}
          {techniques.map((t) => (
            <MitreBadge key={t} id={t} />
          ))}
        </div>
      )}
      {open && (
        <div className="pt-2 space-y-1 text-xs">
          <p className="text-gray-300">{f.description}</p>
          {f.evidence && (
            <div className="relative group">
              <pre className="bg-surface-900 text-green-400 p-2 rounded overflow-x-auto text-[10px]">
                {f.evidence}
              </pre>
              <CopyButton
                value={f.evidence}
                label={text.copyEvidence}
                className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 bg-surface-800/80 rounded p-0.5"
              />
            </div>
          )}
          {f.remediation && (
            <div className="mt-2 border border-green-900/60 bg-green-950/30 rounded p-2 space-y-1">
              <p className="text-green-300 font-semibold">
                {text.remediation} · {f.remediation.title}
              </p>
              {f.remediation.steps?.length > 0 && (
                <ol className="list-decimal list-inside space-y-0.5 text-gray-300">
                  {f.remediation.steps.map((s, i) => (
                    <li key={i} className="font-mono text-[10px]">{s}</li>
                  ))}
                </ol>
              )}
              {f.remediation.references?.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {f.remediation.references.map((r) => (
                    <a
                      key={r}
                      href={r}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[10px] text-brand-400 hover:underline break-all"
                    >
                      {r}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
          <AnnotationEditor key={f.finding_hash} f={f} />
        </div>
      )}
    </div>
  );
}

const SEVERITY_FILTERS: ("all" | Severity)[] = ["all", "critical", "high", "medium", "low", "info"];

export default function ReportsPage() {
  const { text, language } = useLanguage();
  const { data: reports = [], isLoading: loading, isError, refetch } = useReports();
  const activeCampaign = useStore((s) => s.activeCampaign);
  const pushToast = useStore((s) => s.pushToast);
  const [search, setSearch] = usePageFilter<string>("ReportsPage.query","");
  const [groupBy, setGroupBy] = usePageFilter<"none" | "module" | "severity" | "target">("reports.group","none");
  // Mask recognized network addresses only in exported documents.
  const [anonExport, setAnonExport] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [downloadingCampaign, setDownloadingCampaign] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<string | null>(null);
  const [downloadingArtifact, setDownloadingArtifact] = useState<"pcap" | "bag" | "logs" | null>(null);
  const queryClient = useQueryClient();

  async function performDownloadCampaignReport() {
    if (!activeCampaign) return;
    setDownloadingCampaign(true);
    try {
      await reportsApi.downloadCampaign(activeCampaign.id, anonExport);
    } catch {
      pushToast({ message: text.campaignError, tone: "error" });
    } finally {
      setDownloadingCampaign(false);
    }
  }

  async function performExportReport(r: AuditReport, fmt: "pdf" | "md" | "html" | "json") {
    setExportingFmt(fmt);
    try {
      await reportsApi.downloadReport(r.id, fmt, anonExport);
    } catch {
      pushToast({ message: text.exportError, tone: "error" });
    } finally {
      setExportingFmt(null);
    }
  }

  async function performDownloadArtifact(sessionId: string, kind: "pcap" | "bag" | "logs") {
    setDownloadingArtifact(kind);
    try {
      const url =
        kind === "pcap" ? auditsApi.pcapUrl(sessionId) :
        kind === "bag"  ? auditsApi.bagUrl(sessionId) :
        auditsApi.logsUrl(sessionId, "txt");
      const ext = kind === "pcap" ? "pcap" : kind === "bag" ? "bag" : "txt";
      await reportsApi.download(url, `${kind}_${sessionId.slice(0, 8)}.${ext}`);
    } catch {
      pushToast({ message: text.downloadError, tone: "error" });
    } finally {
      setDownloadingArtifact(null);
    }
  }

  // Keep the report selection and filters in the URL for sharing and reloads.
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = (searchParams.get("sev") as "all" | Severity) || "all";
  const targetFilter = searchParams.get("target") || "all";
  const selectedId = searchParams.get("report");

  function patchParams(patch: Record<string, string | null>) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === "" || v === "all") next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true }
    );
  }
  const setFilter = (s: "all" | Severity) => patchParams({ sev: s });
  const setTargetFilter = (t: string) => patchParams({ target: t });
  const setSelected = (r: AuditReport | null) => patchParams({ report: r ? r.id : null });

  async function handleDeleteReport(r: AuditReport) {
    if (!window.confirm(interpolate(text.deleteWarning, {
      name: r.module_name || text.thisModule, id: r.id.slice(0, 8),
    }))) {
      return;
    }
    setDeleting(true);
    try {
      await reportsApi.delete(r.id);
      queryClient.setQueryData<AuditReport[]>(qk.reports, (old) => (old ?? []).filter((x) => x.id !== r.id));
      if (selectedId === r.id) setSelected(null);
    } catch {
      // Keep the selection so the user can try again.
    } finally {
      setDeleting(false);
    }
  }

  const selected = useMemo(
    () => reports.find((r) => r.id === selectedId) ?? null,
    [reports, selectedId]
  );

  // Count reports at each severity for the filter controls.
  const severityCounts = useMemo(() => {
    const c: Record<string, number> = { all: reports.length };
    for (const r of reports) c[r.severity] = (c[r.severity] ?? 0) + 1;
    return c;
  }, [reports]);

  // Count reports for targets with an ID. Older reports still appear under All.
  const targetsPresent = useMemo(() => {
    const map = new Map<string, { id: string; ip: string; count: number }>();
    for (const r of reports) {
      if (!r.target_id) continue;
      const cur = map.get(r.target_id);
      if (cur) cur.count++;
      else map.set(r.target_id, { id: r.target_id, ip: r.target_ip || r.target_id.slice(0, 8), count: 1 });
    }
    return [...map.values()].sort((a, b) => a.ip.localeCompare(b.ip));
  }, [reports]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports.filter((r) => {
      if (filter !== "all" && r.severity !== filter) return false;
      if (targetFilter !== "all" && r.target_id !== targetFilter) return false;
      if (!q) return true;
      return (
        r.module_name?.toLowerCase().includes(q) ||
        r.summary?.toLowerCase().includes(q) ||
        r.target_ip?.toLowerCase().includes(q) ||
        r.id.toLowerCase().startsWith(q)
      );
    });
  }, [reports, filter, targetFilter, search]);

  // Show the newest report in each consecutive group with the same module,
  // target, severity and summary. The count includes all records in that group.
  const dedupeKey = (r: AuditReport) => `${r.module_name}|${r.target_id}|${r.severity}|${r.summary}`;
  const { items: dedupedByTime, dupCounts } = useMemo(() => {
    const sorted = [...filtered].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    const out: AuditReport[] = [];
    const counts: Record<string, number> = {};
    let prevKey: string | null = null;
    for (const r of sorted) {
      const k = dedupeKey(r);
      if (k === prevKey && out.length > 0) {
        const lastId = out[out.length - 1].id;
        counts[lastId] = (counts[lastId] ?? 1) + 1;
        continue;
      }
      out.push(r);
      prevKey = k;
    }
    return { items: out, dupCounts: counts };
  }, [filtered]);

  // Keep descending severity order within each display group.
  const grouped = useMemo(() => {
    if (groupBy === "none") {
      return [{ label: "", items: dedupedByTime }];
    }
    const buckets = new Map<string, AuditReport[]>();
    for (const r of filtered) {
      const key =
        groupBy === "module"   ? (r.module_name || "—") :
        groupBy === "severity" ? r.severity :
        /* target */              (r.target_ip || r.target_id || "—");
      const arr = buckets.get(key) ?? [];
      arr.push(r);
      buckets.set(key, arr);
    }
    return [...buckets.entries()]
      .map(([label, items]) => ({
        label,
        items: items.sort((a, b) => SEVERITY_RANK[b.severity as Severity] - SEVERITY_RANK[a.severity as Severity]),
      }))
      .sort((a, b) => {
        if (groupBy === "severity") {
          return SEVERITY_RANK[b.label as Severity] - SEVERITY_RANK[a.label as Severity];
        }
        return a.label.localeCompare(b.label);
      });
  }, [filtered, groupBy, dedupedByTime]);

  if (isError) return <LoadError retry={refetch}/>;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* Reports list */}
      <div className="lg:col-span-1 space-y-3">
        {/* Consolidated campaign report */}
        {activeCampaign && reports.length > 0 && (
          <button
            onClick={performDownloadCampaignReport}
            disabled={downloadingCampaign}
            aria-label={text.campaignDownload}
            title={text.campaignHint}
            className="flex items-center justify-center gap-2 w-full bg-brand-700 hover:bg-brand-600 text-white text-sm font-medium px-3 py-2 rounded-lg transition-colors disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-brand-500/60"
          >
            <FileText size={15} /> {downloadingCampaign ? text.generating : text.campaignPdf}
          </button>
        )}

        {/* Search */}
        <div className="relative">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={text.searchHint}
            className="w-full bg-surface-800 border border-surface-600 rounded pl-7 pr-7 py-1.5 text-xs focus:outline-none focus:border-brand-500"
            aria-label={text.searchReports}
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              aria-label={text.clearSearch}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-200"
            >
              <X size={12} />
            </button>
          )}
        </div>

        {/* Severity filters */}
        <div className="flex gap-1.5 flex-wrap">
          {SEVERITY_FILTERS.map((s) => {
            const count = severityCounts[s] ?? 0;
            return (
              <Chip
                key={s}
                active={filter === s}
                disabled={count === 0 && s !== "all"}
                onClick={() => setFilter(s)}
              >
                {s === "all" ? text.all : text[s]} <span className="text-gray-500">{count}</span>
              </Chip>
            );
          })}
        </div>

        {/* Show target filters when reports cover at least two targets. */}
        {targetsPresent.length > 1 && (
          <div className="flex gap-1 flex-wrap">
            <button
              onClick={() => setTargetFilter("all")}
              className={`text-[11px] px-2 py-1 rounded border transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500/60 ${
                targetFilter === "all"
                  ? "border-brand-500 text-brand-400 bg-brand-500/10"
                  : "border-surface-600 text-gray-400 hover:border-gray-500"
              }`}
            >
              {text.allHosts} <span className="text-gray-500 ml-0.5">{reports.length}</span>
            </button>
            {targetsPresent.map((t) => (
              <button
                key={t.id}
                onClick={() => setTargetFilter(t.id)}
                className={`text-[11px] px-2 py-1 rounded border transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500/60 ${
                  targetFilter === t.id
                    ? "border-brand-500 text-brand-400 bg-brand-500/10"
                    : "border-surface-600 text-gray-400 hover:border-gray-500"
                }`}
                title={t.id}
              >
                <span className="font-mono text-green-400">{t.ip}</span>
                <span className="text-gray-500 ml-1">{t.count}</span>
              </button>
            ))}
          </div>
        )}

        {/* Grouping */}
        <div className="flex flex-wrap items-center gap-2 text-[10px] text-gray-500">
          <span>{text.groupBy}</span>
          {(["none", "module", "severity", "target"] as const).map((g) => (
            <button
              key={g}
              onClick={() => setGroupBy(g)}
              className={`px-1.5 py-0.5 rounded ${
                groupBy === g ? "text-brand-400" : "hover:text-gray-300"
              } focus:outline-none focus:ring-1 focus:ring-brand-500/60`}
            >
              {text[g]}
            </button>
          ))}
        </div>

        {/* Grouped reports */}
        <div className="space-y-3">
          {loading && reports.length === 0 && <SkeletonList rows={6} />}
          {grouped.map((g) => (
            <div key={g.label || "all"}>
              {g.label && (
                <div className="text-[10px] text-gray-500 uppercase tracking-wider mb-1 px-1 flex items-center gap-2">
                  {groupBy === "severity" ? (
                    <SeverityBadge severity={g.label as Severity} />
                  ) : (
                    <span className="font-mono text-brand-400">{g.label}</span>
                  )}
                  <span className="text-gray-500">· {g.items.length}</span>
                </div>
              )}
              <div className="space-y-1.5">
                {g.items.map((r) => (
                  <div
                    key={r.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelected(r)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelected(r); }}
                    className={`w-full text-left p-2.5 rounded border transition-colors text-xs cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500/60 group ${
                      selected?.id === r.id
                        ? "border-brand-500 bg-surface-700"
                        : "border-surface-600 hover:border-gray-500"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <SeverityBadge severity={r.severity as Severity} />
                      {r.module_name && (
                        <span className="font-mono text-brand-400 truncate">{r.module_name}</span>
                      )}
                      {dupCounts[r.id] > 1 && (
                        <span
                          className="text-[10px] px-1 rounded bg-surface-700 text-gray-400 shrink-0"
                          title={interpolate(text.duplicates, { count: dupCounts[r.id].toLocaleString(language) })}
                        >
                          ×{dupCounts[r.id]}
                        </span>
                      )}
                      <button
                        onClick={(e) => { e.stopPropagation(); handleDeleteReport(r); }}
                        aria-label={text.deleteReport}
                        title={text.deleteHint}
                        className="ml-auto shrink-0 text-gray-500 hover:text-red-400 opacity-0 group-hover:opacity-100 p-0.5 focus:outline-none focus:opacity-100"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <p className="text-gray-300 line-clamp-2">{r.summary}</p>
                    <p className="text-gray-500 text-[10px] mt-0.5 flex items-center gap-2">
                      <span>{r.id.slice(0, 8)}</span>
                      {r.target_ip && (
                        <span className="font-mono text-green-700">→ {r.target_ip}</span>
                      )}
                      <span className="ml-auto shrink-0">{new Date(r.created_at).toLocaleString(language)}</span>
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!loading && filtered.length === 0 && (
            <Card padding="p-4" className="text-center">
              <p className="text-xs text-gray-500">
                {reports.length === 0
                  ? text.emptyReports
                  : text.noMatches}
              </p>
            </Card>
          )}
        </div>
      </div>

      {/* Report details */}
      <div className="lg:col-span-2">
        {!selected ? (
          <Card padding="p-8" className="text-center">
            <p className="text-gray-500 text-sm">{text.chooseReport}</p>
          </Card>
        ) : (
          <Card className="space-y-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0 flex-1 basis-64">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded text-xs font-bold ${SEVERITY_BG[selected.severity as Severity]}`}
                  >
                    {(text[selected.severity as Severity] ?? selected.severity).toUpperCase()}
                  </span>
                  {selected.module_name && (
                    <span className="text-xs text-brand-400 font-mono inline-flex items-center gap-1 group">
                      {selected.module_name}
                      <CopyButton value={selected.module_name} label={text.copyModule} className="opacity-0 group-hover:opacity-100" size={11} />
                    </span>
                  )}
                  <span className="text-xs text-gray-500 font-mono">{selected.id.slice(0, 8)}</span>
                  <span className="text-xs text-gray-500">{new Date(selected.created_at).toLocaleString(language)}</span>
                  {selected.target_ip && (
                    <span
                      className="text-xs font-mono text-green-400 cursor-pointer hover:underline"
                      title={text.filterTarget}
                      onClick={() => setTargetFilter(selected.target_id)}
                    >
                      → {selected.target_ip}
                    </span>
                  )}
                  {!selected.success && (
                    <span className="text-[10px] px-1.5 py-0.5 bg-red-950 text-red-400 rounded">{text.failedResult.toUpperCase()}</span>
                  )}
                </div>
                <p className="text-sm text-gray-200">{selected.summary}</p>
              </div>
              <div className="flex items-center gap-3 max-w-full flex-wrap">
                <span className="text-[11px] text-gray-500 whitespace-nowrap">{text.exportLabel}</span>
                {([["pdf", "PDF"], ["md", "Markdown"], ["html", "HTML"], ["json", "JSON"]] as const).map(([fmt, label]) => (
                  <button
                    key={fmt}
                    onClick={() => performExportReport(selected, fmt)}
                    disabled={exportingFmt === fmt}
                    aria-label={interpolate(anonExport ? text.exportMasked : text.exportAs, { format: label })}
                    className="text-xs text-brand-500 hover:underline whitespace-nowrap disabled:opacity-50 disabled:no-underline focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded"
                  >
                    {exportingFmt === fmt ? "…" : label}
                  </button>
                ))}
                <span title={text.maskHint}>
                  <Chip active={anonExport} onClick={() => setAnonExport((v) => !v)}>
                    {anonExport ? <span className="inline-flex items-center gap-1"><Lock size={10} /> {text.masked}</span> : text.mask}
                  </Chip>
                </span>
                <button
                  onClick={() => handleDeleteReport(selected)}
                  disabled={deleting}
                  title={text.deleteHint}
                  aria-label={text.deleteReport}
                  className="text-gray-500 hover:text-red-400 disabled:opacity-40 p-1 focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded"
                >
                  <Trash2 size={14} />
                </button>
                {selected.pcap_available && (
                  <button
                    onClick={() => performDownloadArtifact(selected.session_id, "pcap")}
                    disabled={downloadingArtifact === "pcap"}
                    aria-label={text.downloadPcap}
                    className="inline-flex items-center gap-1 text-xs text-purple-400 hover:underline whitespace-nowrap disabled:opacity-50 disabled:no-underline focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded"
                    title={text.downloadPcap}
                  >
                    <Radio size={12} /> {downloadingArtifact === "pcap" ? text.downloadingArtifact : "PCAP"}
                  </button>
                )}
                {selected.bag_available && (
                  <button
                    onClick={() => performDownloadArtifact(selected.session_id, "bag")}
                    disabled={downloadingArtifact === "bag"}
                    aria-label={text.downloadBag}
                    className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline whitespace-nowrap disabled:opacity-50 disabled:no-underline focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded"
                    title={text.downloadBagHint}
                  >
                    <Database size={12} /> {downloadingArtifact === "bag" ? text.downloadingArtifact : text.downloadBag}
                  </button>
                )}
                <button
                  onClick={() => performDownloadArtifact(selected.session_id, "logs")}
                  disabled={downloadingArtifact === "logs"}
                  aria-label={text.downloadLogs}
                  className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:underline whitespace-nowrap disabled:opacity-50 disabled:no-underline focus:outline-none focus:ring-2 focus:ring-brand-500/60 rounded"
                  title={text.downloadLogs}
                >
                  <FileText size={12} /> {downloadingArtifact === "logs" ? text.downloadingArtifact : "Logs"}
                </button>
              </div>
            </div>

            <ReportActions report={selected} />

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-gray-400">
                {text.findings.toUpperCase()} ({selected.findings.length.toLocaleString(language)})
              </h3>
              {selected.findings.map((f, i) => (
                <FindingCard key={i} f={f} />
              ))}
              {selected.findings.length === 0 && (
                <p className="text-xs text-gray-500">{text.noFindings}</p>
              )}
            </div>

            <SuggestedAttacks report={selected} />

            {selected.error_message && (
              <div>
                <h3 className="text-xs font-semibold text-red-400 mb-1">ERROR</h3>
                <pre className="bg-red-950/40 border border-red-900 text-red-300 p-2 rounded text-[10px] overflow-x-auto">
                  {selected.error_message}
                </pre>
              </div>
            )}

            {selected.raw_output && (
              <div>
                <h3 className="text-xs font-semibold text-gray-400 mb-2 flex items-center gap-2">
                  {text.rawOutput.toUpperCase()}
                  <CopyButton value={selected.raw_output} label={text.copyOutput} size={11} />
                </h3>
                <pre className="bg-surface-900 text-green-400 p-3 rounded text-[10px] overflow-x-auto max-h-48">
                  {selected.raw_output}
                </pre>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
