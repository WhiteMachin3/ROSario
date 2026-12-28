import { useEffect, useMemo, useState } from "react";
import { Database, Search, Radio, Loader2, CheckCircle2, XCircle, Download } from "lucide-react";
import { bagsApi, type BagJob, type UploadResult } from "../api/bags";
import { auditsApi } from "../api/audits";
import { targetsApi } from "../api/targets";
import { useReports } from "../hooks/queries";
import { useStore } from "../store";
import { Card, EmptyState, SeverityBadge, Dropzone, type Severity } from "../components/ui";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";

const BAG_STEAL_MODULES = new Set(["ros1_bag_steal", "ros2_bag_steal"]);

function CapturedBagsSection() {
  const { language, text } = useLanguage();
  const { data: reports = [] } = useReports();
  const captured = useMemo(
    () =>
      reports
        .filter((r) => BAG_STEAL_MODULES.has(r.module_name || "") && r.bag_available)
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    [reports]
  );

  if (captured.length === 0) return null;

  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-gray-200">{interpolate(text.capturedByExfiltration, { count: String(captured.length) })}</h2>
      <div className="space-y-1.5">
        {captured.map((r) => (
          <div
            key={r.id}
            className="flex items-center gap-2 border border-surface-600 rounded-lg p-2.5 bg-surface-800/40 text-xs"
          >
            <SeverityBadge severity={r.severity as Severity} />
            <span className="font-mono text-brand-400 truncate">{r.module_name}</span>
            {r.target_ip && <span className="font-mono text-green-700">→ {r.target_ip}</span>}
            <span className="text-gray-500 ml-auto shrink-0">{new Date(r.created_at).toLocaleString(language === "es" ? "es-ES" : "en-US")}</span>
            <a
              href={auditsApi.bagUrl(r.session_id)}
              download
              title={text.downloadCapturedBag}
              className="shrink-0 text-emerald-400 hover:underline flex items-center gap-1"
            >
              <Download size={12} /> Bag
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}

function JobCard({ job }: { job: BagJob }) {
  const { text } = useLanguage();
  const r = job.result;
  const icon = job.status === "done" ? <CheckCircle2 size={14} className="text-green-400" />
    : job.status === "failed" ? <XCircle size={14} className="text-red-400" />
    : <Loader2 size={14} className="text-yellow-400 animate-spin" />;
  return (
    <div className="border border-surface-600 rounded-lg p-3 bg-surface-800/40">
      <div className="flex items-center gap-2">
        {job.mode === "analyze" ? <Search size={13} className="text-brand-400" /> : <Radio size={13} className="text-brand-400" />}
        <span className="text-sm font-mono text-gray-200 flex-1 truncate">{job.original_name}</span>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-700 text-gray-400">ROS {job.ros_version}</span>
        {icon}
      </div>
      {job.status === "failed" && (
        <p className="text-[11px] text-red-400 mt-2">{job.error_message || text.bagFailed}</p>
      )}
      {r && job.mode === "analyze" && (
        <div className="mt-2 space-y-2">
          <p className="text-[11px] text-gray-400">{r.summary}</p>
          {!!r.topics?.length && (
            <div className="flex flex-wrap gap-1">
              {r.topics.slice(0, 8).map((t) => (
                <span key={t.name} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-700 text-gray-400">
                  {t.name} · {t.count} · {t.hz}Hz
                </span>
              ))}
            </div>
          )}
          {!!r.findings?.length && (
            <div className="space-y-1">
              {r.findings.map((f, i) => (
                <div key={i} className="flex items-start gap-2 text-[11px]">
                  <SeverityBadge severity={f.severity as Severity} />
                  <span className="text-gray-300">{f.title}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {r && job.mode === "playback" && (
        <p className="text-[11px] text-gray-400 mt-2">
          {r.note || interpolate(text.bagPlayedBack, {
            published: String(r.published), topics: String(r.topics?.length ?? 0), loops: String(r.loops),
          })}
        </p>
      )}
    </div>
  );
}

/**
 * Offline analysis and network playback of uploaded rosbags.
 * Upload a .bag (ROS 1) / .db3 (ROS 2); analyze (graph + secrets + anomalies)
 * or replay it on the network as a fake robot.
 */
export default function BagPage() {
  const { text } = useLanguage();
  const pushToast = useStore((s) => s.pushToast);
  const [uploaded, setUploaded] = useState<UploadResult | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState<BagJob[]>([]);
  // Playback options
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [duration, setDuration] = useState(30);
  const [domain, setDomain] = useState(0);
  const [ros1Targets, setRos1Targets] = useState<{ id: string; ip: string }[]>([]);
  const [targetId, setTargetId] = useState("");

  const refresh = () => bagsApi.jobs().then(setJobs).catch(() => {});
  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    // ROS 1 has no "domain" — playback needs a real rosmaster to
    // publish to.
    if (uploaded?.ros_version !== "1") return;
    targetsApi.list()
      .then((ts) => setRos1Targets(
        ts.filter((t) => t.ros_version === "1" || t.ros_version === "1+2").map((t) => ({ id: t.id, ip: t.ip }))
      ))
      .catch(() => {});
  }, [uploaded]);
  const anyRunning = useMemo(() => jobs.some((j) => j.status === "running"), [jobs]);
  useEffect(() => {
    if (!anyRunning) return;
    const id = setInterval(refresh, 2000);
    return () => clearInterval(id);
  }, [anyRunning]);

  async function onFile(file: File) {
    setUploading(true);
    try {
      setUploaded(await bagsApi.upload(file));
      pushToast({ message: text.bagUploaded, tone: "success" });
    } catch {
      pushToast({ message: text.bagUploadError, tone: "error" });
    } finally { setUploading(false); }
  }

  async function analyze() {
    if (!uploaded) return;
    setBusy(true);
    try { await bagsApi.analyze(uploaded.filename, uploaded.original_name); refresh(); }
    finally { setBusy(false); }
  }
  async function playback() {
    if (!uploaded) return;
    if (uploaded.ros_version === "1" && !targetId) {
      pushToast({ message: text.ros1TargetRequired, tone: "error" });
      return;
    }
    setBusy(true);
    try {
      await bagsApi.playback(uploaded.filename, uploaded.original_name,
        {
          speed, loop, duration_seconds: duration, ros_domain_id: domain,
          ...(uploaded.ros_version === "1" ? { target_id: targetId } : {}),
        });
      refresh();
    } finally { setBusy(false); }
  }

  return (
    <div className="grid lg:grid-cols-3 gap-4 lg:h-full">
      <div className="lg:col-span-1 min-w-0 space-y-4">
        <Card>
          <h1 className="text-lg tracking-tight font-semibold text-gray-200 flex items-center gap-2 mb-1">
            <Database size={15} className="text-brand-400" /> {text.bags}
          </h1>
          <p className="text-sm leading-relaxed text-gray-400 mb-4">
            {text.bagsDescription}
          </p>

          {/* Design-system dropzone */}
          <DropzoneSlot uploading={uploading} onFile={onFile} uploaded={uploaded} />

          {uploaded && (
            <div className="mt-4 space-y-3">
              <button
                onClick={analyze}
                disabled={busy}
                className="w-full flex items-center justify-center gap-2 text-sm bg-brand-700 hover:bg-brand-600 disabled:opacity-40 text-white px-3 py-2 rounded-lg font-semibold"
              >
                <Search size={14} /> {text.analyzeOffline}
              </button>

              <div className="border-t border-surface-700 pt-3 space-y-2">
                <p className="text-[11px] text-gray-400 font-semibold">{text.networkPlayback}</p>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <label className="text-gray-400">{text.speed}
                    <input type="number" step="0.5" min="0.1" value={speed} onChange={(e) => setSpeed(+e.target.value)}
                      className="mt-1 w-full bg-surface-700 border border-surface-600 rounded-lg px-2 py-1 font-mono" />
                  </label>
                  <label className="text-gray-400">{text.durationSeconds}
                    <input type="number" min="1" value={duration} onChange={(e) => setDuration(+e.target.value)}
                      className="mt-1 w-full bg-surface-700 border border-surface-600 rounded-lg px-2 py-1 font-mono" />
                  </label>
                  {uploaded.ros_version === "1" ? (
                    <label className="col-span-2 text-gray-400">{text.ros1Target}
                      <select value={targetId} onChange={(e) => setTargetId(e.target.value)}
                        className="mt-1 w-full bg-surface-700 border border-surface-600 rounded-lg px-2 py-1 font-mono">
                        <option value="">{text.chooseTarget}</option>
                        {ros1Targets.map((t) => (
                          <option key={t.id} value={t.id}>{t.ip}</option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label className="text-gray-400">ROS_DOMAIN_ID
                      <input type="number" min="0" value={domain} onChange={(e) => setDomain(+e.target.value)}
                        className="mt-1 w-full bg-surface-700 border border-surface-600 rounded-lg px-2 py-1 font-mono" />
                    </label>
                  )}
                  <label className="flex items-end gap-2 text-gray-400">
                    <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> {text.loop}
                  </label>
                </div>
                <button
                  onClick={playback}
                  disabled={busy || (uploaded.ros_version === "1" && !targetId)}
                  className="w-full flex items-center justify-center gap-2 text-sm border border-brand-700 text-brand-300 hover:bg-brand-500/10 disabled:opacity-40 px-3 py-2 rounded-lg font-semibold"
                >
                  <Radio size={14} /> {text.networkPlayback}
                </button>
                <p className="text-[10px] text-yellow-600">
                  {text.playbackWarning}
                </p>
              </div>
            </div>
          )}
        </Card>
      </div>

      <div className="lg:col-span-2 min-w-0 space-y-4 overflow-y-auto">
        <CapturedBagsSection />

        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-200">{text.jobs}</h2>
          {anyRunning && <span className="text-xs text-yellow-400 animate-pulse">● {text.inProgress}</span>}
        </div>
        {jobs.length === 0 ? (
          <EmptyState icon={<Database size={22} />} title={text.noBagJobs}
            description={text.uploadBagPrompt} />
        ) : (
          jobs.map((j) => <JobCard key={j.id} job={j} />)
        )}
      </div>
    </div>
  );
}
function DropzoneSlot({ uploading, onFile, uploaded }: { uploading: boolean; onFile: (f: File) => void; uploaded: UploadResult | null }) {
  const { language, text } = useLanguage();
  if (uploading) {
    return <div className="rounded-xl border border-surface-600 bg-surface-900 p-7 text-center text-sm text-gray-400">{text.bagUploading}</div>;
  }
  return (
    <Dropzone
      accept=".bag,.db3,.tar.gz"
      onFile={onFile}
      title={uploaded ? `${uploaded.original_name} (${text.bagReplace})` : text.bagDropzone}
      hint={uploaded ? `ROS ${uploaded.ros_version} · ${new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(uploaded.size / 1048576)} MB` : text.bagMaxSize}
    />
  );
}
