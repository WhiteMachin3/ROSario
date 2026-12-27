import { interpolate } from "../i18n/catalog";
import { useState, type FormEvent } from "react";
import {
  RefreshCw, RotateCcw, Trash2, Server, Database, Skull, AlertTriangle, Activity, KeyRound,
} from "lucide-react";
import { adminApi, type PurgePatternLabel } from "../api/admin";
import { authApi } from "../api/auth";
import { authError } from "../components/auth/authError";
import { useStore } from "../store";
import { Card, Button, Badge, ConfirmModal, Input } from "../components/ui";
import { adminQk, useAdminWorkers, useAdminRedis, useAdminOrphans, useAdminErrors, useServerCache } from "../hooks/queries";
import { minimumLength, useLanguage } from "../i18n";

function fmtSecs(n: number): string {
  if (n < 60) return `${n}s`;
  if (n < 3600) return `${Math.floor(n / 60)}m ${n % 60}s`;
  if (n < 86400) return `${Math.floor(n / 3600)}h ${Math.floor((n % 3600) / 60)}m`;
  return `${Math.floor(n / 86400)}d`;
}

function fmtBytes(n: number | null, language: string): string {
  if (n === null || n === 0 || !Number.isFinite(n)) return "—";
  const u = ["B", "KiB", "MiB", "GiB"];
  let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  const digits = v >= 100 ? 0 : 1;
  return `${v.toLocaleString(language, { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${u[i]}`;
}

export default function AdminPage() {
  const { text, language } = useLanguage();
  const number = (value: number) => value.toLocaleString(language);
  // The sidebar prefetches these independent queries on hover or focus.
  const qc = useServerCache();
  const wq = useAdminWorkers();
  const rq = useAdminRedis();
  const oq = useAdminOrphans();
  const eq = useAdminErrors();
  const workers = wq.data?.workers ?? [];
  const redis = rq.data ?? null;
  const orphans = oq.data ?? null;
  const errors = eq.data?.events ?? [];
  const loading = wq.isFetching || rq.isFetching || oq.isFetching || eq.isFetching;

  const [busy, setBusy] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ label: string; run: () => Promise<void> } | null>(null);
  const pushToast = useStore((s) => s.pushToast);

  const reload = () => {
    qc.invalidateQueries({ queryKey: adminQk.workers });
    qc.invalidateQueries({ queryKey: adminQk.redis });
    qc.invalidateQueries({ queryKey: adminQk.orphans });
    qc.invalidateQueries({ queryKey: adminQk.errors });
  };

  const restart = async (name: string) => {
    setBusy(`restart-${name}`);
    try {
      await adminApi.restartWorker(name);
      pushToast({ message: interpolate(text.restartDone, { name }), tone: "success" });
      reload();
    } catch (err) {
      pushToast({ message: interpolate(text.restartError, { name }), tone: "error" });
      console.error(err);
    } finally {
      setBusy(null);
    }
  };

  const purge = async (label: PurgePatternLabel) => {
    setBusy(`purge-${label}`);
    try {
      const res = await adminApi.redisPurge(label);
      pushToast({ message: interpolate(text.purgeDone, { count: number(res.purged), category: text[label] }), tone: "success" });
      reload();
    } catch (err) {
      pushToast({ message: interpolate(text.purgeError, { category: text[label] }), tone: "error" });
      console.error(err);
    } finally {
      setBusy(null);
    }
  };

  const killOrphans = async () => {
    setBusy("kill-orphans");
    try {
      const res = await adminApi.killOrphans();
      pushToast({
        message: interpolate(text.orphansFailed, { audits: number(res.affected.audits), scans: number(res.affected.scans) }),
        tone: "success",
      });
      reload();
    } catch (err) {
      pushToast({ message: text.orphansError, tone: "error" });
      console.error(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-gray-200 flex items-center gap-2">
          <Activity size={18} /> {text.admin}
        </h1>
        <Button variant="ghost" size="xs" onClick={reload} icon={<RefreshCw size={11} className={loading ? "animate-spin" : ""} />}>
          {text.refresh}
        </Button>
      </div>

      <ChangePasswordCard />

      {/* Workers */}
      <Card>
        <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
          <Server size={14} /> {text.workers} <span className="text-gray-500 text-xs font-normal">({workers.length})</span>
        </h2>
        {workers.length === 0 ? (
          <p className="text-xs text-gray-500 italic">{loading ? text.loading : text.noWorkers}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[10px] text-gray-500 uppercase tracking-wider">
                  <th className="text-left pb-1.5 pr-3">{text.name}</th>
                  <th className="text-left pb-1.5 pr-3">{text.status}</th>
                  <th className="text-left pb-1.5 pr-3">ROS</th>
                  <th className="text-left pb-1.5 pr-3">{text.queues}</th>
                  <th className="text-right pb-1.5 pr-3">{text.concurrency}</th>
                  <th className="text-right pb-1.5 pr-3">{text.activeTasks}</th>
                  <th className="text-right pb-1.5 pr-3">{text.reserved}</th>
                  <th className="text-right pb-1.5 pr-3">PID</th>
                  <th className="text-right pb-1.5">{text.action}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-700">
                {workers.map((w) => (
                  <tr key={w.name}>
                    <td className="py-1.5 pr-3 font-mono text-brand-400">{w.name}</td>
                    <td className="py-1.5 pr-3">
                      <Badge tone={w.status === "online" ? "success" : "danger"}>{text[w.status] ?? w.status}</Badge>
                    </td>
                    <td className="py-1.5 pr-3 text-gray-300">{w.ros_version ?? "—"}</td>
                    <td className="py-1.5 pr-3 font-mono text-gray-500">{w.queues.join(", ") || "—"}</td>
                    <td className="py-1.5 pr-3 text-right font-mono text-gray-200">{w.concurrency ?? "?"}</td>
                    <td className="py-1.5 pr-3 text-right font-mono">{w.active_tasks}</td>
                    <td className="py-1.5 pr-3 text-right font-mono text-gray-500">{w.reserved_tasks}</td>
                    <td className="py-1.5 pr-3 text-right font-mono text-gray-600">{w.pid ?? "?"}</td>
                    <td className="py-1.5 text-right">
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={busy === `restart-${w.name}`}
                        onClick={() => setConfirmAction({
                          label: interpolate(text.restartPrompt, { name: w.name }),
                          run: () => restart(w.name),
                        })}
                        icon={<RotateCcw size={10} />}
                      >
                        {text.restart}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Redis */}
      <Card>
        <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
          <Database size={14} /> Redis
        </h2>
        {!redis ? (
          <p className="text-xs text-gray-500 italic">{loading ? text.loading : text.redisOffline}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs mb-4">
              <div>
                <p className="text-[10px] text-gray-500 uppercase">{text.usedMemory}</p>
                <p className="font-mono text-lg text-gray-200">{redis.used_memory_human}</p>
                {redis.maxmemory_bytes && (
                  <p className="text-[10px] text-gray-600">{interpolate(text.memoryLimit, { size: fmtBytes(redis.maxmemory_bytes, language) })}</p>
                )}
              </div>
              <div>
                <p className="text-[10px] text-gray-500 uppercase">{text.totalKeys}</p>
                <p className="font-mono text-lg text-gray-200">{number(redis.keys_total)}</p>
                <p className="text-[10px] text-gray-600">{interpolate(text.keysWithTTL, { count: number(redis.keys_with_ttl) })}</p>
              </div>
              <div>
                <p className="text-[10px] text-gray-500 uppercase">{text.avgTTL}</p>
                <p className="font-mono text-lg text-gray-200">{fmtSecs(redis.avg_ttl_seconds)}</p>
              </div>
            </div>
            <h3 className="text-[10px] text-gray-500 uppercase tracking-wider mb-1.5">{text.purgeTitle}</h3>
            <div className="space-y-1.5">
              {(Object.entries(redis.breakdown) as [PurgePatternLabel, { pattern: string; count: number }][]).map(([key, b]) => (
                <div key={key} className="flex items-center gap-3 text-xs">
                  <div className="flex-1 min-w-0">
                    <p className="text-gray-300">{text[key] ?? key} <span className="text-gray-600">· {interpolate(text.keyCount, { count: number(b.count) })}</span></p>
                    <p className="font-mono text-[10px] text-gray-600 truncate">{b.pattern}</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={b.count === 0 || busy === `purge-${key}`}
                    onClick={() => setConfirmAction({
                      label: interpolate(text.purgePrompt, { count: number(b.count), category: text[key] ?? key }),
                      run: () => purge(key),
                    })}
                    icon={<Trash2 size={10} />}
                  >
                    {text.purge}
                  </Button>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      {/* Orphan sessions + recent errors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
            <Skull size={14} /> {text.orphanTitle}
            <span className="text-gray-500 text-xs font-normal">({orphans?.count ?? "?"})</span>
          </h2>
          {!orphans ? (
            <p className="text-xs text-gray-500 italic">{text.loading}</p>
          ) : orphans.count === 0 ? (
            <p className="text-xs text-gray-500">{text.noOrphans}</p>
          ) : (
            <>
              <div className="space-y-1 mb-3 text-xs">
                {orphans.audits.slice(0, 5).map((o) => (
                  <div key={o.id} className="flex items-center gap-2">
                    <Badge tone="warning">{text.audit.toUpperCase()}</Badge>
                    <span className="font-mono text-brand-400">{o.module_name}</span>
                    <span className="text-gray-600 ml-auto">{o.celery_state} · {fmtSecs(o.age_seconds)}</span>
                  </div>
                ))}
                {orphans.scans.slice(0, 5).map((o) => (
                  <div key={o.id} className="flex items-center gap-2">
                    <Badge tone="warning">{text.scan.toUpperCase()}</Badge>
                    <span className="font-mono text-brand-400">{o.cidr}</span>
                    <span className="text-gray-600 ml-auto">{o.celery_state} · {fmtSecs(o.age_seconds)}</span>
                  </div>
                ))}
              </div>
              <Button
                variant="danger"
                size="sm"
                disabled={busy === "kill-orphans"}
                onClick={() => setConfirmAction({
                  label: interpolate(text.orphansPrompt, { count: number(orphans.count) }),
                  run: killOrphans,
                })}
              >
                {text.markFailed}
              </Button>
            </>
          )}
        </Card>

        <Card>
          <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
            <AlertTriangle size={14} /> {text.recentErrors}
            <span className="text-gray-500 text-xs font-normal">({errors.length})</span>
          </h2>
          {errors.length === 0 ? (
            <p className="text-xs text-gray-500">{text.noErrors}</p>
          ) : (
            <div className="space-y-1 text-xs font-mono max-h-64 overflow-y-auto">
              {errors.map((e, i) => (
                <div
                  key={i}
                  className={`border-l-2 pl-2 py-0.5 ${
                    e.level === "error" ? "border-red-500 text-red-300" : "border-yellow-500 text-yellow-300"
                  }`}
                >
                  <p className="text-[10px] text-gray-500">
                    {e.timestamp.slice(11, 19)} · {e.source.toUpperCase()}
                  </p>
                  <p className="break-all">{e.message}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <ConfirmModal
        open={!!confirmAction}
        title={confirmAction?.label ?? ""}
        message={text.confirmAction}
        destructive
        onConfirm={async () => {
          const a = confirmAction;
          setConfirmAction(null);
          if (a) await a.run();
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}

function ChangePasswordCard() {
  const { text, language } = useLanguage();
  const usingDefaultPassword = useStore((s) => s.usingDefaultPassword);
  const setAuthStatus = useStore((s) => s.setAuthStatus);
  const pushToast = useStore((s) => s.pushToast);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<ReturnType<typeof authError> | null>(null);
  const [busy, setBusy] = useState(false);

  const canSubmit = current.length > 0 && next.length >= 8 && next === confirm;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const status = await authApi.changePassword(current, next);
      setAuthStatus(status.authenticated, status.using_default_password);
      setCurrent(""); setNext(""); setConfirm("");
      pushToast({ message: text.changed, tone: "success" });
    } catch (err) {
      setError(authError(err, true));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-sm font-semibold text-gray-200 flex items-center gap-2 mb-3">
        <KeyRound size={14} /> {text.security}
      </h2>
      {usingDefaultPassword && (
        <p className="text-xs text-yellow-400 bg-yellow-900/30 border border-yellow-800 rounded px-2.5 py-1.5 mb-3">
          {text.defaultWarning}
        </p>
      )}
      {/* Align fields at the top even when a hint wraps. */}
      <form onSubmit={handleSubmit} className="grid sm:grid-cols-3 gap-3 items-start max-w-2xl">
        <Input
          type="password"
          label={text.current}
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          autoComplete="current-password"
        />
        <Input
          type="password"
          label={text.next}
          hint={minimumLength(language, 8)}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoComplete="new-password"
        />
        <Input
          type="password"
          label={text.repeat}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
        />
        <div className="sm:col-span-3 flex items-center gap-3">
          <Button type="submit" size="sm" disabled={!canSubmit} loading={busy}>
            {text.update}
          </Button>
          {error && <span role="alert" className="text-xs text-red-400">{text[error]}</span>}
          {!error && confirm.length > 0 && next !== confirm && (
            <span className="text-xs text-yellow-500">{text.mismatch}</span>
          )}
        </div>
      </form>
    </Card>
  );
}
