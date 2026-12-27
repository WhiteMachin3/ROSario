import { memo } from "react";
import type { NetworkInterface } from "../../api/system";
import { useDashboardFormats } from "./useDashboardFormats";
import { AlertTriangle, Cpu, HardDrive, MemoryStick, RefreshCw, Server, Wifi } from "lucide-react";
import { useSystemInfo } from "../../hooks/queries";
import { useLanguage } from "../../i18n";
import { interpolate, type Language } from "../../i18n/catalog";

/** Display a byte count in binary units. */
function fmtBytes(n: number, language: Language): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  const u = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toLocaleString(language, { maximumFractionDigits: v >= 100 ? 0 : v >= 10 ? 1 : 2 })} ${u[i]}`;
}

/** Draw a usage bar with colors for the utilization thresholds. */
function UsageBar({ percent, height = "h-1.5" }: { percent: number; height?: string }) {
  const color =
    percent >= 90 ? "bg-red-500" :
    percent >= 75 ? "bg-orange-500" :
    percent >= 50 ? "bg-yellow-500" : "bg-green-500";
  return (
    <div className={`w-full ${height} bg-surface-700 rounded overflow-hidden`}>
      <div className={`h-full ${color} transition-all`} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
    </div>
  );
}

const InterfaceRow = memo(function InterfaceRow({ iface, dim }: { iface: NetworkInterface; dim?: boolean }) {
  const { text } = useLanguage();
  const ip      = iface.ip      ?? iface.ipv4 ?? "";
  const network = iface.network ?? iface.cidr ?? "";
  const prefix  = iface.prefix  ?? (network.split("/")[1] || "?");
  return (
    <tr className={dim ? "opacity-40" : ""}>
      <td className="py-1 pr-4 font-mono text-brand-400 text-xs whitespace-nowrap">
        {iface.name}
        {iface.is_default && (
          <span className="ml-1.5 text-[9px] text-gray-600">{text.defaultInterface}</span>
        )}
      </td>
      <td className="py-1 pr-4 font-mono text-gray-200 text-xs whitespace-nowrap">{ip || "—"}</td>
      <td className="py-1 pr-4 text-gray-500 text-[10px] whitespace-nowrap">/{prefix}</td>
      <td className="py-1 font-mono text-gray-400 text-[10px] whitespace-nowrap">→ {network || "—"}</td>
    </tr>
  );
});

export default function SystemHealth() {
  const { text, language } = useLanguage();
  const { percent, decimal, countLabel } = useDashboardFormats(language);
  const bytes = (value: number) => fmtBytes(value, language);
  const { data: sysInfo, isLoading: sysLoading, isFetching: sysFetching, refetch: loadSysInfo } = useSystemInfo();
  const ros1Worker = sysInfo?.workers.find((w) => w.ros_version === "1");
  const ros2Worker = sysInfo?.workers.find((w) => w.ros_version === "2");

  return (
    <div className="bg-surface-800 border border-surface-600 rounded-lg p-4 space-y-4">
      {/* Status and refresh */}
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-gray-200">{text.systemHealth}</h2>
        <button
          onClick={() => loadSysInfo()}
          disabled={sysFetching}
          className="text-gray-500 hover:text-gray-200 disabled:opacity-40 transition-colors"
          title={text.refresh}
        >
          <RefreshCw size={13} className={sysFetching ? "animate-spin" : ""} />
        </button>
      </div>
      {/* Worker status */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] text-gray-500 uppercase tracking-widest flex items-center gap-1 mr-1">
          <Server size={10} /> {text.workers}
        </span>
        {sysLoading && !sysInfo ? (
          <span className="text-xs text-gray-600 italic">{text.loading}</span>
        ) : (
          [
            { label: "ROS 1 · Noetic", worker: ros1Worker },
            { label: "ROS 2 · Humble", worker: ros2Worker },
          ].map(({ label, worker }) => {
            const online = worker?.status === "online";
            return (
              <div
                key={label}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-mono ${
                  online
                    ? "border-green-800 bg-green-950 text-green-300"
                    : "border-surface-600 bg-surface-700 text-gray-500"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${online ? "bg-green-400" : "bg-gray-600"}`} />
                {label}
                <span className={`text-[9px] font-bold ${online ? "text-green-500" : "text-gray-600"}`}>
                  {(online ? text.online : text.offline).toUpperCase()}
                </span>
              </div>
            );
          })
        )}
      </div>
      {/* Network interfaces */}
      <div>
        <p className="text-[10px] text-gray-500 uppercase tracking-widest flex items-center gap-1 mb-2">
          <Wifi size={10} /> {text.interfaceList}
        </p>
        {sysLoading && !sysInfo ? (
          <p className="text-xs text-gray-600 italic">{text.loading}</p>
        ) : (sysInfo?.interfaces ?? []).length === 0 ? (
          <div className="flex items-center gap-1 text-xs text-yellow-500">
            <AlertTriangle size={11} /> {interpolate(text.noWorkerData, { worker: "ROS 1" })}
          </div>
        ) : (() => {
          const isDocker = (name: string) => name.startsWith("docker") || name.startsWith("br-") || name.startsWith("veth");
          const host   = (sysInfo?.interfaces ?? []).filter((i) => !isDocker(i.name));
          const docker = (sysInfo?.interfaces ?? []).filter((i) =>  isDocker(i.name));
          return (
            <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="text-[9px] text-gray-600 uppercase tracking-wider">
                  <th className="text-left pb-1 pr-4 font-normal">{text.networkInterface}</th>
                  <th className="text-left pb-1 pr-4 font-normal">IP</th>
                  <th className="text-left pb-1 pr-4 font-normal">{text.networkPrefix}</th>
                  <th className="text-left pb-1 font-normal">{text.networkColumn}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-700">
                {host.map((i) => <InterfaceRow key={i.name} iface={i} />)}
                {docker.length > 0 && (
                  <>
                    <tr><td colSpan={4} className="pt-2 pb-0.5 text-[9px] text-gray-600 uppercase tracking-wider">Docker</td></tr>
                    {docker.map((i) => <InterfaceRow key={i.name} iface={i} dim />)}
                  </>
                )}
              </tbody>
            </table>
            </div>
          );
        })()}
      </div>
      {/* Host resources */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <p className="text-[10px] text-gray-500 uppercase tracking-widest flex items-center gap-1">
            <Cpu size={10} /> {text.systemResources}
          </p>
          {sysInfo?.resources && (() => {
            const r = sysInfo.resources;
            const worst = Math.max(r.cpu.percent ?? 0, r.memory.percent, ...r.disks.map((d) => d.percent), 0);
            const h = worst >= 90 ? { l: text.critical, c: "bg-red-900/50 text-red-300 border-red-800" }
              : worst >= 75 ? { l: text.resourceWarning, c: "bg-orange-900/40 text-orange-300 border-orange-800" }
              : { l: "OK", c: "bg-green-900/40 text-green-300 border-green-800" };
            return (
              <span className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${h.c}`}
                title={text.resourcePressure}>
                {h.l} · {interpolate(text.maximumUsage, { value: percent.format(worst / 100) })}
              </span>
            );
          })()}
        </div>
        {sysLoading && !sysInfo ? (
          <p className="text-xs text-gray-600 italic">{text.loading}</p>
        ) : !sysInfo?.resources ? (
          <div className="flex items-center gap-1 text-xs text-yellow-500">
            <AlertTriangle size={11} /> {interpolate(text.noWorkerData, { worker: "ROS 2" })}
          </div>
        ) : (() => {
          const r = sysInfo.resources;
          const cpuPct = r.cpu.percent;
          const load = r.cpu.load_avg;
          return (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              {/* CPU */}
              <div className="border border-surface-700 rounded p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-gray-400">
                    <Cpu size={11} /> CPU
                  </span>
                  <span className="text-[10px] text-gray-500">{countLabel(r.cpu.count, text.coreOne, text.coreMany)}</span>
                </div>
                <p className="font-mono text-gray-200">
                  {cpuPct === null
                    ? <span className="text-gray-500">{text.measuring}</span>
                    : <span className="text-lg font-bold">{percent.format(cpuPct / 100)}</span>}
                </p>
                {cpuPct !== null && <UsageBar percent={cpuPct} />}
                {load && (
                  <p className="text-[10px] text-gray-500 font-mono pt-0.5">
                    {text.processorLoad} {load.map((value) => decimal.format(value)).join(" · ")}
                  </p>
                )}
              </div>
              {/* Memory */}
              <div className="border border-surface-700 rounded p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-gray-400">
                    <MemoryStick size={11} /> {text.memory}
                  </span>
                  <span className="text-[10px] text-gray-500">{bytes(r.memory.total_bytes)}</span>
                </div>
                <p className="font-mono text-gray-200">
                  <span className="text-lg font-bold">{percent.format(r.memory.percent / 100)}</span>
                </p>
                <UsageBar percent={r.memory.percent} />
                <p className="text-[10px] text-gray-500 font-mono pt-0.5">
                  {interpolate(text.memoryAmounts, { used: bytes(r.memory.used_bytes), available: bytes(r.memory.available_bytes) })}
                </p>
                {r.swap.total_bytes > 0 && (
                  <p className="text-[10px] text-gray-600 font-mono">
                    {text.swapMemory} {percent.format(r.swap.percent / 100)} ({bytes(r.swap.used_bytes)}/{bytes(r.swap.total_bytes)})
                  </p>
                )}
              </div>
              {/* Disk mount points */}
              <div className="border border-surface-700 rounded p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-gray-400">
                    <HardDrive size={11} /> {text.disk}
                  </span>
                  <span className="text-[10px] text-gray-500">{countLabel(r.disks.length, text.mountOne, text.mountMany)}</span>
                </div>
                <div className="space-y-1.5">
                  {r.disks.length === 0 && (
                    <p className="text-[10px] text-gray-500 italic">{text.noDiskInformation}</p>
                  )}
                  {r.disks.map((d) => (
                    <div key={d.path}>
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="text-gray-300">{d.path}</span>
                        <span className="text-gray-500">{percent.format(d.percent / 100)}</span>
                      </div>
                      <UsageBar percent={d.percent} height="h-1" />
                      <p className="text-[9px] text-gray-600 font-mono mt-0.5">
                        {bytes(d.used_bytes)} / {bytes(d.total_bytes)} · <span className="text-gray-500">{interpolate(text.availableAmount, { value: bytes(d.free_bytes) })}</span>
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
