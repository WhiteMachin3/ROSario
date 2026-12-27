import { useEffect, useMemo, useState } from "react";
import { Crosshair, Network, ShieldCheck, Zap } from "lucide-react";
import { scansApi, type NetworkInterface } from "../../api/scans";
import { useStore } from "../../store";
import { useServerCache, upsertScanCache } from "../../hooks/queries";
import { Button, SegmentedControl } from "../ui";
import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";

const CUSTOM = "__custom__";
type Mode = "ip" | "range";

const isRange = (v: string) => v.includes("/");

/** Initial suggestion: first host in the detected subnet (192.168.1.0/24 → 192.168.1.1). */
function defaultIpForInterface(iface: NetworkInterface | undefined): string {
  const cidr = iface?.network ?? iface?.cidr;
  if (!cidr) return "";
  const base = cidr.split("/")[0].split(".");
  if (base.length !== 4) return "";
  base[3] = "1";
  return base.join(".");
}

export default function ScanForm() {
  const { text } = useLanguage();
  const [interfaces, setInterfaces] = useState<NetworkInterface[]>([]);
  const [iface, setIface] = useState("");
  const [mode, setMode] = useState<Mode>("ip");

  // Single IP mode (primary)
  const [ip, setIp] = useState("");

  // Range mode (CIDR) — optional
  const [cidrChoice, setCidrChoice] = useState("");
  const [customCidr, setCustomCidr] = useState("192.168.1.0/24");

  const [loadingIfaces, setLoadingIfaces] = useState(true);
  const [loading, setLoading] = useState(false);
  // Scan profile: aggressive by default (False) or safe for physical hardware.
  const [safeMode, setSafeMode] = useState(false);

  const qc = useServerCache();
  const pushToast = useStore((s) => s.pushToast);

  useEffect(() => {
    scansApi.listInterfaces()
      .then((ifaces) => {
        setInterfaces(ifaces);
        const def = ifaces.find((i) => i.is_default) ?? ifaces[0];
        if (def) {
          setIface(def.name);
          setCidrChoice(def.network ?? def.cidr ?? "");
          setIp(defaultIpForInterface(def));
        }
      })
      .catch(() => {
        const fb: NetworkInterface = {
          name: "eth0", ip: "", ipv4: "",
          prefix: 24, network: "192.168.1.0/24", cidr: "192.168.1.0/24",
          is_default: true,
        };
        setInterfaces([fb]);
        setIface(fb.name);
        setCidrChoice(fb.network ?? fb.cidr);
        setIp("192.168.1.1");
      })
      .finally(() => setLoadingIfaces(false));
  }, []);

  function handleIfaceChange(name: string) {
    setIface(name);
    const found = interfaces.find((i) => i.name === name);
    if (found) {
      setCidrChoice(found.network ?? found.cidr ?? "");
      // Suggest a new IP from the selected interface subnet
      const suggestion = defaultIpForInterface(found);
      if (suggestion) setIp(suggestion);
    }
  }

  // Effective target sent to the backend
  const target = useMemo(() => {
    if (mode === "ip") return ip.trim();
    return cidrChoice === CUSTOM ? customCidr.trim() : cidrChoice;
  }, [mode, ip, cidrChoice, customCidr]);

  // Frontend validation (mirrors the backend schema)
  const targetError = useMemo(() => {
    if (!target) return null;
    if (mode === "ip") {
      if (isRange(target)) return text.invalidIpMode;
      const parts = target.split(".");
      if (parts.length !== 4 || !parts.every((p) => /^\d+$/.test(p) && +p >= 0 && +p <= 255)) {
        return text.invalidIpv4;
      }
    } else {
      if (!isRange(target)) return text.invalidCidr;
    }
    return null;
  }, [target, mode, text]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!iface || !target || targetError) return;
    setLoading(true);
    try {
      const scan = await scansApi.create(target, iface, safeMode);
      upsertScanCache(qc, scan);
      pushToast({
        message: mode === "ip"
          ? interpolate(text.scanStartedIp, { target })
          : interpolate(text.scanStartedRange, { target }),
        tone: "success",
      });
    } catch {
      // Network/server error → reported by the global interceptor (toast).
    } finally {
      setLoading(false);
    }
  }

  const segments = Array.from(
    new Map(
      interfaces
        .filter((i) => i.network || i.cidr)
        .map((i) => [i.network ?? i.cidr!, i]),
    ).values(),
  );

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      {/* Mode toggle */}
      <SegmentedControl
        value={mode}
        onChange={setMode}
        options={[
          { value: "ip", label: text.uniqueIp, icon: <Crosshair size={12} /> },
          { value: "range", label: text.cidrRange, icon: <Network size={12} /> },
        ]}
      />

      <div className="flex gap-3 items-end flex-wrap">
        {/* Target — IP input or CIDR selector depending on the mode */}
        {mode === "ip" ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="scan-ip" className="text-xs text-gray-400">{text.robotHostIp}</label>
            <input
              id="scan-ip"
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              placeholder="192.168.1.50"
              required
              autoComplete="off"
              aria-invalid={!!targetError}
              className={`bg-surface-700 border rounded px-3 py-1.5 text-sm w-56 font-mono focus:outline-none focus:border-brand-500 ${
                targetError ? "border-red-700" : "border-surface-600"
              }`}
            />
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <label htmlFor="scan-cidr" className="text-xs text-gray-400">{text.cidrSegment}</label>
              <select
                id="scan-cidr"
                value={cidrChoice}
                onChange={(e) => setCidrChoice(e.target.value)}
                disabled={loadingIfaces}
                className="bg-surface-700 border border-surface-600 rounded px-3 py-1.5 text-sm w-56 focus:outline-none focus:border-brand-500 disabled:opacity-50"
              >
                {segments.map((s) => (
                  <option key={s.network ?? s.cidr} value={s.network ?? s.cidr!}>
                    {s.network ?? s.cidr} ({s.name})
                  </option>
                ))}
                <option value={CUSTOM}>{text.custom}</option>
              </select>
            </div>
            {cidrChoice === CUSTOM && (
              <div className="flex flex-col gap-1">
                <label htmlFor="scan-cidr-custom" className="text-xs text-gray-400">{text.cidrTarget}</label>
                <input
                  id="scan-cidr-custom"
                  value={customCidr}
                  onChange={(e) => setCustomCidr(e.target.value)}
                  placeholder="192.168.1.0/24"
                  required
                  className="bg-surface-700 border border-surface-600 rounded px-3 py-1.5 text-sm w-48 font-mono focus:outline-none focus:border-brand-500"
                />
              </div>
            )}
          </>
        )}

        {/* Interface */}
        <div className="flex flex-col gap-1">
          <label htmlFor="scan-iface" className="text-xs text-gray-400">{text.interface}</label>
          <select
            id="scan-iface"
            value={iface}
            onChange={(e) => handleIfaceChange(e.target.value)}
            disabled={loadingIfaces || interfaces.length === 0}
            className="bg-surface-700 border border-surface-600 rounded px-3 py-1.5 text-sm w-56 focus:outline-none focus:border-brand-500 disabled:opacity-50"
          >
            {loadingIfaces && <option value="">{text.detecting}</option>}
            {!loadingIfaces && interfaces.length === 0 && <option value="">{text.noInterfaces}</option>}
            {interfaces.map((i) => (
              <option key={i.name} value={i.name}>
                {i.name}
                {i.ipv4 && ` — ${i.ipv4}`}
                {i.is_default ? ` (${text.defaultValue})` : ""}
              </option>
            ))}
          </select>
        </div>

        <Button
          type="submit"
          size="md"
          disabled={!iface || !target || !!targetError}
          loading={loading}
        >
          {loading ? text.scanning : mode === "ip" ? text.scanSingleIp : text.scanRange}
        </Button>
      </div>

      {targetError && <p className="text-[11px] text-red-400">{targetError}</p>}

      {/* Scan profile — physical safety of the audited hardware */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs text-gray-400">{text.scanProfile}</label>
        <SegmentedControl
          value={safeMode ? "safe" : "full"}
          onChange={(v) => setSafeMode(v === "safe")}
          options={[
            { value: "full", label: text.fullProfile, icon: <Zap size={12} /> },
            { value: "safe", label: text.physicalSafe, icon: <ShieldCheck size={12} /> },
          ]}
        />
        {/* Inline icon instead of `flex items-center gap-1` on the <p>: with
            flex, the badge <span> becomes its own "column" instead of
            flowing with the text, and on narrow screens (with long wrapped
            text) it ends up in the middle of a sentence. Inline lets the
            paragraph wraps as regular text. */}
        {safeMode ? (
          <p className="text-[10px] text-emerald-400">
            <ShieldCheck size={11} className="inline -mt-0.5 mr-1" /> {text.safeScanHint}
          </p>
        ) : (
          <p className="text-[10px] text-yellow-500">
            <Zap size={11} className="inline -mt-0.5 mr-1" /> {text.aggressiveScanHint}
          </p>
        )}
      </div>

      <p className="text-[10px] text-gray-500">
        {mode === "ip"
          ? text.directedScanHint
          : text.discoveryScanHint}
      </p>
    </form>
  );
}
