import { useEffect, useMemo, useState } from "react";
import ScanForm from "../components/scan/ScanForm";
import ScanResultTable from "../components/scan/ScanResultTable";
import { scansApi } from "../api/scans";
import { useStore } from "../store";
import { useScans, useServerCache, qk } from "../hooks/queries";
import type { Scan, ScanWithTargets } from "../api/types";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";

export default function ScanPage() {
  const { language, text } = useLanguage();
  const { data: scans = [] } = useScans();
  const qc = useServerCache();
  const resetKey = useStore((s) => s.resetKey);
  const [selectedScan, setSelectedScan] = useState<Scan | null>(null);
  const [detail, setDetail] = useState<ScanWithTargets | null>(null);

  const hasRunning = useMemo(
    () => scans.some((s) => s.status === "running" || s.status === "pending"),
    [scans]
  );

  // Reset / campaign change: clear the local selection (data is
  // refreshes the query when invalidated).
  useEffect(() => {
    setSelectedScan(null);
    setDetail(null);
  }, [resetKey]);

  // Re-fetch detail when the selected scan transitions to done (the list is
  // kept fresh by useScans with its refetchInterval).
  useEffect(() => {
    if (!selectedScan) return;
    const updated = scans.find((s) => s.id === selectedScan.id);
    if (updated?.status === "done" && (!detail || detail.status !== "done")) {
      scansApi.get(updated.id).then((full) => {
        setDetail(full);
        if (full.targets) qc.setQueryData(qk.targets, full.targets);
      });
    }
  }, [scans, selectedScan, detail, qc]);

  async function loadDetail(scan: Scan) {
    setSelectedScan(scan);
    setDetail(null);
    const full = await scansApi.get(scan.id);
    setDetail(full);
    if (full.targets) qc.setQueryData(qk.targets, full.targets);
  }

  return (
    <div className="space-y-6">
      <ScanForm />

      <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-gray-200">{text.scanHistory}</h2>
          {hasRunning && (
            <span className="text-xs text-yellow-400 animate-pulse">● {text.scanning}</span>
          )}
        </div>
        {scans.length === 0 && <p className="text-xs text-gray-500">{text.noScans}</p>}
        <div className="space-y-2">
          {scans.map((s) => (
            <button
              key={s.id}
              onClick={() => loadDetail(s)}
              className={`w-full text-left flex justify-between items-center px-3 py-2 rounded text-sm border transition-colors ${
                selectedScan?.id === s.id
                  ? "border-brand-500 bg-surface-700"
                  : "border-surface-600 hover:border-gray-500"
              }`}
            >
              <span className="font-mono text-green-400">{s.cidr}</span>
              <span
                className={`text-xs px-1.5 py-0.5 rounded ${
                  s.status === "done"
                    ? "bg-green-900 text-green-300"
                    : s.status === "running"
                    ? "bg-yellow-900 text-yellow-300"
                    : s.status === "failed"
                    ? "bg-red-900 text-red-300"
                    : "bg-surface-600 text-gray-400"
                }`}
              >
                {s.status === "done" ? text.statusDone
                  : s.status === "running" ? text.statusRunning
                  : s.status === "pending" ? text.statusPending
                  : text.statusFailed}
              </span>
              <span className="text-xs text-gray-500">{new Date(s.created_at).toLocaleString(language === "es" ? "es-ES" : "en-US")}</span>
            </button>
          ))}
        </div>
      </div>

      {detail && detail.targets && (
        <div className="bg-surface-800 border border-surface-600 rounded-lg p-4">
          <h2 className="text-sm font-semibold mb-2 text-gray-200">
            {text.scanTargets}: <span className="text-green-400">{detail.cidr}</span>
            <span className="ml-2 text-gray-500 font-normal">
              ({interpolate(text.targetsCount, { count: String(detail.targets.length) })})
            </span>
          </h2>
          <ScanResultTable targets={detail.targets} />
        </div>
      )}
    </div>
  );
}
