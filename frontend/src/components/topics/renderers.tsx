import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { TopicMessage } from "../../api/topics";
import { useTargets } from "../../hooks/queries";
import { useStore } from "../../store";
import { SegmentedControl } from "../ui/Tabs";
import type { TFEdit } from "./TFTree3D";

const PointCloud3D = lazy(() => import("./PointCloud3D"));
const TFTree3D = lazy(() => import("./TFTree3D"));

/**
 * Visual renderers by ROS message type.
 *
 * `PayloadRenderer` dispatches to the appropriate renderer based on payload `_kind`
 * (image/laserscan/pointcloud) or `messageType` (Odometry/Imu/Twist/…),
 * falling back to `GenericRenderer` (sanitized JSON) for unknown types. Each
 * renderer is independent and receives the deserialized payload/data.
 */
// Toggle between the type-specific visual renderer and raw JSON from the
// message (without `GenericRenderer` cleanup — covariances and long arrays
// are included as-is). All types have it, not just unknown ones:
// sometimes the visual renderer itself is exactly what must be discarded to
// see the actual wire format. Preference persists for the current page session.
export function PayloadRenderer({ message, messageType, targetId }: { message: TopicMessage; messageType: string; targetId?: string }) {
  const { text } = useLanguage();
  const [mode, setMode] = useState<"visual" | "raw">(() => {
    try { return (localStorage.getItem("rosario:inspector:payloadMode") as "visual" | "raw") ?? "visual"; }
    catch { return "visual"; }
  });
  useEffect(() => {
    try { localStorage.setItem("rosario:inspector:payloadMode", mode); } catch { /* ignore */ }
  }, [mode]);

  const kind = message.payload._kind;

  const visual = (() => {
    if (kind === "image")     return <ImageRenderer payload={message.payload} ts={message.timestamp} />;
    if (kind === "laserscan") return <LaserScanRenderer payload={message.payload} />;
    if (kind === "pointcloud") return <PointCloud2Renderer payload={message.payload} />;
    // The worker already downgrades almost everything to "generic" — a real "error" is a failure
    // unrecoverable serialization error for THIS individual message. Show the
    // reason and raw payload instead of falling back to GenericRenderer with {}.
    if (kind === "error") return <ErrorPayloadRenderer payload={message.payload} />;

    const data = (message.payload.data ?? {}) as Record<string, unknown>;

    if (messageType.includes("Odometry"))       return <OdometryRenderer data={data} />;
    if (messageType.includes("Imu"))            return <ImuRenderer data={data} />;
    if (messageType.includes("Twist"))          return <TwistRenderer data={data} />;
    if (messageType.includes("BatteryState"))    return <BatteryStateRenderer data={data} />;
    if (messageType.includes("DiagnosticArray")) return <DiagnosticArrayRenderer data={data} />;
    if (messageType.includes("OccupancyGrid"))   return <OccupancyGridRenderer data={data} />;
    if (messageType.includes("TFMessage") || messageType.includes("tf2_msgs")) return <TFMessageRenderer data={data} targetId={targetId} />;

    // std_msgs/String — root field is { data: "..." }
    if (typeof data.data === "string" && Object.keys(data).length === 1) {
      return <StringRenderer text={data.data} />;
    }

    return <GenericRenderer data={data} />;
  })();

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <SegmentedControl
          value={mode}
          onChange={setMode}
          options={[
            { value: "visual", label: text.visualMode },
            { value: "raw", label: text.rawMode },
          ]}
        />
      </div>
      {mode === "raw" ? <RawRenderer payload={message.payload} /> : visual}
    </div>
  );
}

// ─── Raw (unprocessed JSON, any type) ────────────────────────────────────────

function RawRenderer({ payload }: { payload: TopicMessage["payload"] }) {
  const { text } = useLanguage();
  // Truncate very long strings (base64 images/point clouds) so we do not
  // freeze the DOM with megabytes of text without spaces — the rest of the
  // payload is shown as-is, without GenericRenderer cleanup.
  function truncateLongStrings(val: unknown): unknown {
    if (typeof val === "string" && val.length > 2000) {
      return `${val.slice(0, 2000)}… ${interpolate(text.truncatedCharacters, { count: String(val.length - 2000) })}`;
    }
    if (Array.isArray(val)) return val.map(truncateLongStrings);
    if (val && typeof val === "object") {
      return Object.fromEntries(
        Object.entries(val as Record<string, unknown>).map(([k, v]) => [k, truncateLongStrings(v)])
      );
    }
    return val;
  }

  return (
    <pre className="bg-surface-900 p-3 rounded text-[11px] text-gray-300 overflow-auto max-h-[420px] font-mono leading-5 border border-surface-700">
      {JSON.stringify(truncateLongStrings(payload), null, 2)}
    </pre>
  );
}

// ─── Image ───────────────────────────────────────────────────────────────────

function ImageRenderer({ payload, ts }: { payload: TopicMessage["payload"]; ts: number }) {
  const { text } = useLanguage();
  const src = `data:image/${payload.format ?? "jpeg"};base64,${payload.data as string}`;
  return (
    <div className="space-y-2">
      <img src={src} alt={text.topicFrame} className="max-w-full rounded border border-surface-600 mx-auto block" />
      <p className="text-[10px] text-gray-500 font-mono text-center">
        {(payload.width as number) ?? "?"}×{(payload.height as number) ?? "?"} px ·
        {" "}{(payload.format as string ?? "jpeg").toUpperCase()} ·
        t={ts.toFixed(2)}
      </p>
    </div>
  );
}

// ─── LaserScan ───────────────────────────────────────────────────────────────

function LaserScanRenderer({ payload }: { payload: TopicMessage["payload"] }) {
  const { text } = useLanguage();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const ranges      = (payload.ranges as (number | null)[]) ?? [];
    const angleMin    = (payload.angle_min as number) ?? -Math.PI;
    const angleInc    = (payload.angle_increment as number) ?? (Math.PI / 180);
    const rangeMaxVal = (payload.range_max as number) ?? 10;

    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2;
    const maxR = Math.min(W, H) / 2 - 14;

    ctx.clearRect(0, 0, W, H);

    // Background
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, W, H);

    // Grid rings
    ctx.lineWidth = 0.5;
    for (let i = 1; i <= 4; i++) {
      const r = (maxR * i) / 4;
      ctx.strokeStyle = i === 4 ? "#334155" : "#1e293b";
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      // Distance label
      ctx.fillStyle = "#475569";
      ctx.font = "9px monospace";
      ctx.fillText(`${((rangeMaxVal * i) / 4).toFixed(1)}m`, cx + r + 2, cy - 2);
    }

    // Axis lines
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(cx - maxR - 8, cy); ctx.lineTo(cx + maxR + 8, cy);
    ctx.moveTo(cx, cy - maxR - 8); ctx.lineTo(cx, cy + maxR + 8);
    ctx.stroke();

    // Forward indicator (top = 0°)
    ctx.strokeStyle = "#0ea5e9";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - maxR);
    ctx.stroke();
    ctx.setLineDash([]);

    // Scan polygon fill
    ctx.beginPath();
    let first = true;
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      if (r === null || r <= 0 || r > rangeMaxVal) continue;
      const ang = angleMin + i * angleInc - Math.PI / 2;
      const d = (r / rangeMaxVal) * maxR;
      const x = cx + d * Math.cos(ang), y = cy + d * Math.sin(ang);
      if (first) { ctx.moveTo(x, y); first = false; } else { ctx.lineTo(x, y); }
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(34,197,94,0.08)";
    ctx.fill();
    ctx.strokeStyle = "rgba(34,197,94,0.5)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Individual hit points
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      if (r === null || r <= 0 || r > rangeMaxVal) continue;
      const ang = angleMin + i * angleInc - Math.PI / 2;
      const d = (r / rangeMaxVal) * maxR;
      const x = cx + d * Math.cos(ang), y = cy + d * Math.sin(ang);
      const alpha = 0.4 + 0.6 * (1 - r / rangeMaxVal);
      ctx.fillStyle = `rgba(34,197,94,${alpha.toFixed(2)})`;
      ctx.fillRect(x - 1, y - 1, 2, 2);
    }

    // Robot dot
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }, [payload]);

  useEffect(() => { draw(); }, [draw]);

  const ranges = (payload.ranges as (number | null)[]) ?? [];
  const valid = ranges.filter((r): r is number => typeof r === "number" && r > 0 && r <= (payload.range_max as number ?? 10));
  const minR = valid.length ? Math.min(...valid) : 0;
  const maxR = valid.length ? Math.max(...valid) : 0;
  const avgR = valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : 0;

  return (
    <div className="space-y-3">
      <canvas ref={canvasRef} width={320} height={320}
        className="rounded border border-surface-700 mx-auto block" />
      <div className="grid grid-cols-3 gap-2 text-xs font-mono text-center">
        {[["min", minR], ["avg", avgR], ["max", maxR]].map(([lbl, val]) => (
          <div key={lbl as string} className="bg-surface-900 rounded p-2">
            <p className="text-gray-500 text-[10px]">{lbl as string}</p>
            <p className="text-green-400">{(val as number).toFixed(2)} m</p>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-gray-600 text-center font-mono">
        {interpolate(text.laserScanRangeSummary, {
          count: ranges.length,
          min: (payload.range_min as number ?? 0).toFixed(1),
          max: (payload.range_max as number ?? 0).toFixed(1),
        })}
      </p>
    </div>
  );
}

// ─── Odometry ────────────────────────────────────────────────────────────────

function OdometryRenderer({ data }: { data: Record<string, unknown> }) {
  const { text } = useLanguage();
  const pose    = (data.pose as Record<string, unknown>)?.pose as Record<string, unknown> | undefined;
  const twist   = (data.twist as Record<string, unknown>)?.twist as Record<string, unknown> | undefined;
  const pos     = pose?.position as Record<string, number> | undefined;
  const ori     = pose?.orientation as Record<string, number> | undefined;
  const linVel  = twist?.linear as Record<string, number> | undefined;
  const angVel  = twist?.angular as Record<string, number> | undefined;

  const yawRad  = ori ? Math.atan2(2 * (ori.w * ori.z + ori.x * ori.y), 1 - 2 * (ori.y ** 2 + ori.z ** 2)) : 0;
  const yawDeg  = (yawRad * (180 / Math.PI)).toFixed(1);

  function Vec3({ label, vals, color, unit }: { label: string; vals: Record<string, number> | undefined; color: string; unit: string }) {
    return (
      <div>
        <p className="text-gray-500 text-[10px] uppercase mb-1">{label}</p>
        <div className="grid grid-cols-3 gap-1">
          {(["x", "y", "z"] as const).map((ax) => (
            <div key={ax} className="bg-surface-900 rounded p-2 text-center">
              <p className="text-gray-600 text-[10px]">{ax.toUpperCase()}</p>
              <p className={`font-mono text-xs ${color}`}>{vals ? vals[ax].toFixed(3) : "—"}</p>
              <p className="text-gray-600 text-[9px]">{unit}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs font-mono">
      <Vec3 label={text.position} vals={pos} color="text-cyan-400" unit="m" />

      <div>
        <p className="text-gray-500 text-[10px] uppercase mb-1">{text.headingYaw}</p>
        <div className="bg-surface-900 rounded p-3 text-center">
          <p className="text-purple-400 text-2xl font-bold">{yawDeg}°</p>
          {ori && (
            <p className="text-gray-600 text-[9px] mt-1">
              quat x={ori.x.toFixed(3)} y={ori.y.toFixed(3)} z={ori.z.toFixed(3)} w={ori.w.toFixed(3)}
            </p>
          )}
        </div>
      </div>

      <Vec3 label={text.linearVelocity}  vals={linVel} color="text-yellow-400" unit="m/s" />
      <Vec3 label={text.angularVelocity} vals={angVel} color="text-orange-400" unit="r/s" />
    </div>
  );
}

// ─── IMU ─────────────────────────────────────────────────────────────────────

function ImuRenderer({ data }: { data: Record<string, unknown> }) {
  const { text } = useLanguage();
  const acc  = data.linear_acceleration as Record<string, number> | undefined;
  const gyro = data.angular_velocity    as Record<string, number> | undefined;
  const mag  = acc ? Math.sqrt(acc.x ** 2 + acc.y ** 2 + acc.z ** 2) : 0;

  function Bar({ value, max, color }: { value: number; max: number; color: string }) {
    const pct = Math.min(Math.abs(value) / max, 1) * 100;
    return (
      <div className="flex-1 h-3 bg-surface-700 rounded overflow-hidden">
        <div className="h-full rounded transition-all duration-100"
          style={{ width: `${pct}%`, backgroundColor: color, opacity: 0.85 }} />
      </div>
    );
  }

  function Axis3({
    label, vals, colors, max, unit,
  }: {
    label: string;
    vals: Record<string, number> | undefined;
    colors: [string, string, string];
    max: number;
    unit: string;
  }) {
    return (
      <div>
        <p className="text-gray-500 text-[10px] uppercase mb-2">{label}</p>
        <div className="space-y-1.5">
          {(["x", "y", "z"] as const).map((ax, i) => (
            <div key={ax} className="flex items-center gap-2">
              <span className="text-gray-500 w-3 shrink-0">{ax.toUpperCase()}</span>
              <Bar value={vals ? vals[ax] : 0} max={max} color={colors[i]} />
              <span className="text-[10px] w-20 text-right shrink-0" style={{ color: colors[i] }}>
                {vals ? vals[ax].toFixed(3) : "0.000"} {unit}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs font-mono">
      <Axis3
        label={text.linearAcceleration}
        vals={acc}
        colors={["#60a5fa", "#34d399", "#a78bfa"]}
        max={20}
        unit="m/s²"
      />
      <div className="flex justify-between items-center bg-surface-900 rounded px-3 py-2">
        <span className="text-gray-500 text-[10px]">|a| total</span>
        <span className="text-white font-bold">{mag.toFixed(3)} m/s²</span>
        <span className="text-gray-600 text-[9px]">(g = 9.81)</span>
      </div>
      <Axis3
        label={text.angularVelocity}
        vals={gyro}
        colors={["#f97316", "#fb923c", "#fdba74"]}
        max={5}
        unit="r/s"
      />
    </div>
  );
}

// ─── Twist ───────────────────────────────────────────────────────────────────

function TwistRenderer({ data }: { data: Record<string, unknown> }) {
  const { text } = useLanguage();
  const linear  = data.linear  as Record<string, number> | undefined;
  const angular = data.angular as Record<string, number> | undefined;

  function VelBar({ value, max, color }: { value: number; max: number; color: string }) {
    const pct = Math.min(Math.abs(value) / max, 1) * 100;
    const neg = value < 0;
    return (
      <div className="flex items-center gap-2">
        <div className="flex-1 h-3 bg-surface-700 rounded overflow-hidden flex">
          {neg ? (
            <>
              <div className="flex-1" />
              <div className="h-full rounded-l" style={{ width: `${pct / 2}%`, backgroundColor: color, opacity: 0.85 }} />
            </>
          ) : (
            <div className="h-full rounded" style={{ width: `${pct}%`, backgroundColor: color, opacity: 0.85 }} />
          )}
        </div>
        <span className="text-[10px] w-20 text-right shrink-0 font-mono" style={{ color }}>
          {value.toFixed(3)} m/s
        </span>
      </div>
    );
  }

  function AngBar({ value, max, color }: { value: number; max: number; color: string }) {
    const pct = Math.min(Math.abs(value) / max, 1) * 100;
    return (
      <div className="flex items-center gap-2">
        <div className="flex-1 h-3 bg-surface-700 rounded overflow-hidden">
          <div className="h-full rounded" style={{ width: `${pct}%`, backgroundColor: color, opacity: 0.85 }} />
        </div>
        <span className="text-[10px] w-20 text-right shrink-0 font-mono" style={{ color }}>
          {value.toFixed(3)} r/s
        </span>
      </div>
    );
  }

  const linSpeed = linear ? Math.sqrt((linear.x ?? 0) ** 2 + (linear.y ?? 0) ** 2 + (linear.z ?? 0) ** 2) : 0;

  return (
    <div className="space-y-4 text-xs font-mono">
      {/* Velocidad lineal */}
      <div>
        <p className="text-gray-500 text-[10px] uppercase mb-2">{text.linearVelocity}</p>
        <div className="space-y-1.5">
          {(["x", "y", "z"] as const).map((ax, i) => (
            <div key={ax} className="flex items-center gap-2">
              <span className="text-gray-500 w-3 shrink-0">{ax.toUpperCase()}</span>
              <VelBar
                value={linear ? (linear[ax] ?? 0) : 0}
                max={2}
                color={["#60a5fa", "#34d399", "#a78bfa"][i]}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Velocidad escalar */}
      <div className="flex justify-between items-center bg-surface-900 rounded px-3 py-2">
        <span className="text-gray-500 text-[10px]">|v| total</span>
        <span className="text-white font-bold text-sm">{linSpeed.toFixed(3)} m/s</span>
      </div>

      {/* Velocidad angular */}
      <div>
        <p className="text-gray-500 text-[10px] uppercase mb-2">{text.angularVelocity}</p>
        <div className="space-y-1.5">
          {(["x", "y", "z"] as const).map((ax, i) => (
            <div key={ax} className="flex items-center gap-2">
              <span className="text-gray-500 w-3 shrink-0">{ax.toUpperCase()}</span>
              <AngBar
                value={angular ? (angular[ax] ?? 0) : 0}
                max={1}
                color={["#f97316", "#fb923c", "#fdba74"][i]}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── OccupancyGrid ───────────────────────────────────────────────────────────

function OccupancyGridRenderer({ data }: { data: Record<string, unknown> }) {
  const { language, text } = useLanguage();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const info     = data.info as Record<string, unknown> | undefined;
  const mapData  = data.data as number[] | undefined;
  const width    = (info?.width    as number) ?? 0;
  const height   = (info?.height   as number) ?? 0;
  const resolution = (info?.resolution as number) ?? 0.05;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !mapData || width === 0 || height === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const scale = Math.max(1, Math.min(Math.floor(300 / width), Math.floor(300 / height), 8));
    canvas.width  = width  * scale;
    canvas.height = height * scale;

    const imageData = ctx.createImageData(canvas.width, canvas.height);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const val = mapData[(height - 1 - row) * width + col]; // flip Y (ROS convention)
        let r = 160, g = 160, b = 160;        // unknown = mid-gray
        if (val === 0)  { r = 230; g = 230; b = 230; }  // free = light
        else if (val > 0) { r = 30;  g = 30;  b = 30;  }  // occupied = dark
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = col * scale + dx;
            const py = row * scale + dy;
            const idx = (py * canvas.width + px) * 4;
            imageData.data[idx]     = r;
            imageData.data[idx + 1] = g;
            imageData.data[idx + 2] = b;
            imageData.data[idx + 3] = 255;
          }
        }
      }
    }
    ctx.putImageData(imageData, 0, 0);
  }, [mapData, width, height]);

  useEffect(() => { draw(); }, [draw]);

  const free     = mapData ? mapData.filter((v) => v === 0).length : 0;
  const occupied = mapData ? mapData.filter((v) => v > 0).length  : 0;
  const unknown  = mapData ? mapData.filter((v) => v < 0).length  : 0;

  return (
    <div className="space-y-3">
      <canvas ref={canvasRef} className="rounded border border-surface-700 mx-auto block" />
      <div className="grid grid-cols-3 gap-2 text-xs font-mono text-center">
        {([[text.mapFree, free, "text-gray-100"], [text.mapOccupied, occupied, "text-red-400"], [text.mapUnknown, unknown, "text-gray-500"]] as const).map(
          ([lbl, val, cls]) => (
            <div key={lbl} className="bg-surface-900 rounded p-2">
              <p className="text-gray-500 text-[10px]">{lbl}</p>
              <p className={cls}>{(val as number).toLocaleString(language)}</p>
            </div>
          )
        )}
      </div>
      <p className="text-[10px] text-gray-600 text-center font-mono">
        {width}×{height} {text.gridCells} · {resolution.toLocaleString(language, { minimumFractionDigits: 3, maximumFractionDigits: 3 })} {text.gridResolution} · {(width * resolution).toFixed(1)}×{(height * resolution).toFixed(1)} m
      </p>
    </div>
  );
}

// ─── BatteryState ─────────────────────────────────────────────────────────────

function BatteryStateRenderer({ data }: { data: Record<string, unknown> }) {
  const { text } = useLanguage();
  const pct      = typeof data.percentage === "number" ? data.percentage : 0;
  const voltage  = typeof data.voltage    === "number" ? data.voltage    : 0;
  const current  = typeof data.current    === "number" ? data.current    : 0;
  const charge   = typeof data.charge     === "number" ? data.charge     : 0;
  const capacity = typeof data.capacity   === "number" ? data.capacity   : 0;

  const barColor = pct > 0.5 ? "#22c55e" : pct > 0.2 ? "#eab308" : "#ef4444";

  return (
    <div className="space-y-4 text-xs font-mono">
      <div>
        <div className="flex justify-between items-center mb-1">
          <span className="text-gray-500 text-[10px] uppercase">{text.batteryCharge}</span>
          <span className="font-bold" style={{ color: barColor }}>{(pct * 100).toFixed(1)} %</span>
        </div>
        <div className="h-5 bg-surface-700 rounded overflow-hidden">
          <div className="h-full rounded transition-all duration-300"
            style={{ width: `${Math.min(pct, 1) * 100}%`, backgroundColor: barColor, opacity: 0.9 }} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {([
          ["Voltaje",    `${voltage.toFixed(2)} V`,  "#60a5fa"],
          ["Corriente",  `${current.toFixed(3)} A`,  "#f97316"],
          [text.batteryCharge,      `${charge.toFixed(2)} Ah`,  "#34d399"],
          ["Capacidad",  `${capacity.toFixed(2)} Ah`, "#a78bfa"],
        ] as const).map(([lbl, val, color]) => (
          <div key={lbl} className="bg-surface-900 rounded p-2">
            <p className="text-gray-500 text-[10px]">{lbl}</p>
            <p style={{ color }} className="font-bold">{val}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── DiagnosticArray ──────────────────────────────────────────────────────────

const DIAG_LEVEL: Record<number, { label: string; cls: string }> = {
  0: { label: "OK",    cls: "bg-green-900 text-green-300" },
  1: { label: "WARN",  cls: "bg-yellow-900 text-yellow-300" },
  2: { label: "ERROR", cls: "bg-red-900 text-red-300" },
  3: { label: "STALE", cls: "bg-surface-600 text-gray-400" },
};

function DiagnosticArrayRenderer({ data }: { data: Record<string, unknown> }) {
  const { text } = useLanguage();
  const statuses = (data.status as Record<string, unknown>[]) ?? [];

  if (statuses.length === 0) {
    return <p className="text-xs text-gray-500">{text.emptyDiagnostics}</p>;
  }

  return (
    <div className="space-y-2">
      {statuses.map((s, idx) => {
        // ROS1 sends level as int; ROS2 message_to_ordereddict sends it as a unicode char
        const rawLevel = s.level;
        const level = typeof rawLevel === "string"
          ? rawLevel.charCodeAt(0)
          : typeof rawLevel === "number" ? rawLevel : 0;
        const name  = (s.name    as string) ?? "";
        const msg   = (s.message as string) ?? "";
        const vals  = (s.values  as { key: string; value: string }[]) ?? [];
        const info  = DIAG_LEVEL[level] ?? DIAG_LEVEL[3];
        return (
          <div key={idx} className="bg-surface-900 rounded p-3 border border-surface-700">
            <div className="flex items-center gap-2 mb-1.5">
              <span className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${info.cls}`}>{info.label}</span>
              <span className="text-xs font-mono text-gray-200 truncate">{name}</span>
            </div>
            {msg && <p className="text-[11px] text-gray-400 italic mb-2">{msg}</p>}
            {vals.length > 0 && (
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                {vals.map((kv) => (
                  <div key={kv.key} className="flex gap-1 text-[10px] font-mono">
                    <span className="text-gray-600 shrink-0">{kv.key}:</span>
                    <span className="text-gray-300 truncate">{kv.value}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── TFMessage ────────────────────────────────────────────────────────────────

function TFMessageRenderer({ data, targetId }: { data: Record<string, unknown>; targetId?: string }) {
  const { language, text } = useLanguage();
  const incoming = (data.transforms as Record<string, unknown>[]) ?? [];
  const [view, setView] = useState<"tree" | "3d">("tree");
  const navigate = useNavigate();
  const { data: targets = [] } = useTargets();
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const setPendingPrefill = useStore((s) => s.setPendingPrefill);
  const pushToast = useStore((s) => s.pushToast);

  // /tf contains only a delta per message (1–2 transforms), not the full tree —
  // rendering only `data.transforms` made the tree flicker between isolated
  // frames instead of staying complete (and a poisoned frame could
  // appearing and disappearing in <100ms, indistinguishable to the naked eye). It
  // retain the latest known transform by (parent,child), like a
  // real tf2. Reset when changing targets to avoid carrying frames across
  // another robot.
  const [accum, setAccum] = useState<Record<string, Record<string, unknown>>>({});
  const targetRef = useRef(targetId);
  useEffect(() => {
    if (targetRef.current !== targetId) {
      targetRef.current = targetId;
      setAccum({});
    }
  }, [targetId]);
  useEffect(() => {
    if (incoming.length === 0) return;
    setAccum((prev) => {
      const next = { ...prev };
      for (const tf of incoming) {
        const parent = ((tf.header as Record<string, unknown>)?.frame_id as string) ?? "";
        const child = (tf.child_frame_id as string) ?? "";
        if (!child) continue;
        next[`${parent}>>${child}`] = tf;
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  const transforms = Object.values(accum);

  // Build parent → children map and collect all child frames
  const childrenMap: Record<string, string[]> = {};
  const allChildFrames = new Set<string>();
  for (const tf of transforms) {
    const parent = ((tf.header as Record<string, unknown>)?.frame_id as string) ?? "";
    const child  = (tf.child_frame_id as string) ?? "";
    if (!childrenMap[parent]) childrenMap[parent] = [];
    if (!childrenMap[parent].includes(child)) childrenMap[parent].push(child);
    allChildFrames.add(child);
  }
  const roots = Object.keys(childrenMap).filter((f) => !allChildFrames.has(f));

  function handlePublish(edit: TFEdit) {
    const target = targetId ? targets.find((t) => t.id === targetId) : undefined;
    if (!target) {
      pushToast({ message: text.targetUnavailableRerunRecon, tone: "error" });
      return;
    }
    const module = target.ros_version === "1" ? "ros1_tf_poison" : "ros2_tf_poison";
    setSelectedTarget(target);
    setPendingPrefill({
      module,
      params: {
        tf_parent_frame: edit.parentFrame,
        tf_child_frame: edit.childFrame,
        tf_offset_x: edit.offsetX,
        tf_offset_y: edit.offsetY,
        tf_yaw_deg: edit.yawDeg,
        duration_seconds: 30,
      },
    });
    navigate("/audit");
  }

  function getTransform(frame: string) {
    return transforms.find((t) => t.child_frame_id === frame);
  }

  function FrameNode({ frame, depth }: { frame: string; depth: number }) {
    const [open, setOpen] = useState(true);
    const kids = childrenMap[frame] ?? [];
    const tf   = getTransform(frame);
    const tr   = tf ? ((tf.transform as Record<string, unknown>)?.translation as Record<string, number>) : null;
    const ro   = tf ? ((tf.transform as Record<string, unknown>)?.rotation   as Record<string, number>) : null;
    const yaw  = ro ? Math.atan2(2 * (ro.w * ro.z + ro.x * ro.y), 1 - 2 * (ro.y ** 2 + ro.z ** 2)) : null;

    return (
      <div style={{ marginLeft: depth * 18 }}>
        <div
          className="flex items-center gap-2 py-1 px-2 rounded hover:bg-surface-700 cursor-default"
          onClick={() => kids.length > 0 && setOpen((o) => !o)}
        >
          <span className="text-gray-500 w-3 text-[10px] shrink-0">
            {kids.length > 0 ? (open ? "▾" : "▸") : "·"}
          </span>
          <span className="text-cyan-400 font-mono text-xs">{frame}</span>
          {tr && (
            <span className="text-gray-600 text-[9px] font-mono ml-1">
              ({tr.x?.toFixed(2)}, {tr.y?.toFixed(2)}, {tr.z?.toFixed(2)})
              {yaw !== null && ` · ${(yaw * 180 / Math.PI).toFixed(1)}°`}
            </span>
          )}
        </div>
        {open && kids.map((k) => <FrameNode key={k} frame={k} depth={depth + 1} />)}
      </div>
    );
  }

  if (transforms.length === 0) {
    return <p className="text-xs text-gray-500">{text.tfNoTransforms}</p>;
  }

  const rawTF = transforms.map((tf) => {
    const parent = ((tf.header as Record<string, unknown>)?.frame_id as string) ?? "";
    const child = (tf.child_frame_id as string) ?? "";
    const tr = ((tf.transform as Record<string, unknown>)?.translation as Record<string, number>) ?? { x: 0, y: 0, z: 0 };
    const ro = ((tf.transform as Record<string, unknown>)?.rotation as Record<string, number>) ?? { x: 0, y: 0, z: 0, w: 1 };
    return { parent, child, x: tr.x ?? 0, y: tr.y ?? 0, z: tr.z ?? 0, qx: ro.x ?? 0, qy: ro.y ?? 0, qz: ro.z ?? 0, qw: ro.w ?? 1 };
  });

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-gray-500 text-[10px] uppercase font-mono">
          {interpolate(text.tfAccumulated, { count: new Intl.NumberFormat(language).format(transforms.length), incoming: new Intl.NumberFormat(language).format(incoming.length) })}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAccum({})}
            title={text.tfResetAccumulated}
            className="text-[10px] text-gray-500 hover:text-gray-300"
          >
            {text.tfReset}
          </button>
          <SegmentedControl
            value={view}
            onChange={setView}
            options={[
              { value: "tree", label: text.tfTree },
              { value: "3d", label: "3D" },
            ]}
          />
        </div>
      </div>

      {view === "tree" ? (
        <>
          <div className="bg-surface-900 rounded border border-surface-700 p-2">
            {roots.length > 0
              ? roots.map((r) => <FrameNode key={r} frame={r} depth={0} />)
              : transforms.map((tf) => (
                  <FrameNode key={tf.child_frame_id as string} frame={tf.child_frame_id as string} depth={0} />
                ))
            }
          </div>
          <p className="text-[10px] text-gray-600 font-mono">
            {text.tfCollapseHint}
          </p>
        </>
      ) : (
        <Suspense fallback={<div className="h-[380px] flex items-center justify-center text-xs text-gray-500">{text.loading} 3D…</div>}>
          <TFTree3D transforms={rawTF} onPublish={handlePublish} />
        </Suspense>
      )}
    </div>
  );
}

// ─── String ──────────────────────────────────────────────────────────────────

function StringRenderer({ text }: { text: string }) {
  return (
    <div className="bg-surface-900 rounded p-3 border border-surface-700">
      <p className="text-green-400 font-mono text-sm break-all leading-relaxed">{text}</p>
    </div>
  );
}

// ─── Generic ─────────────────────────────────────────────────────────────────

function GenericRenderer({ data }: { data: Record<string, unknown> }) {
  function clean(val: unknown): unknown {
    if (Array.isArray(val)) {
      if (val.length > 6 && val.every((v) => v === 0)) return `[${val.length}× 0.0]`;
      if (val.length > 20) return [...val.slice(0, 20).map(clean), `…(+${val.length - 20})`];
      return val.map(clean);
    }
    if (typeof val === "object" && val !== null) {
      return Object.fromEntries(
        Object.entries(val as Record<string, unknown>)
          .filter(([k]) => !k.toLowerCase().includes("covariance"))
          .map(([k, v]) => [k, clean(v)])
      );
    }
    if (typeof val === "number") return parseFloat(val.toFixed(6));
    return val;
  }

  return (
    <pre className="bg-surface-900 p-3 rounded text-[11px] text-green-400 overflow-auto max-h-[420px] font-mono leading-5 border border-surface-700">
      {JSON.stringify(clean(data), null, 2)}
    </pre>
  );
}

// ─── Serialization error for an individual message ────────────────────────────

function ErrorPayloadRenderer({ payload }: { payload: TopicMessage["payload"] }) {
  const { text } = useLanguage();
  return (
    <div className="space-y-2">
      <p className="text-xs text-red-400">
        {text.messageDecodeError} {String(payload.error ?? text.unknownError)}
      </p>
      <pre className="bg-surface-900 p-3 rounded text-[11px] text-gray-400 overflow-auto max-h-[420px] font-mono leading-5 border border-surface-700">
        {JSON.stringify(payload, null, 2)}
      </pre>
    </div>
  );
}

// ─── PointCloud2 ─────────────────────────────────────────────────────────────

function PointCloud2Renderer({ payload }: { payload: TopicMessage["payload"] }) {
  const { language, text } = useLanguage();
  const xyzB64 = payload.xyz as string | undefined;
  const count = (payload.count as number) ?? 0;
  const total = (payload.total as number) ?? count;
  const frame = (payload.frame_id as string) ?? "";

  if (!xyzB64 || count === 0) {
    return <div className="text-xs text-gray-500 p-4">{text.emptyPointCloud}</div>;
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="text-[11px] text-gray-500 font-mono flex gap-3">
        <span>{text.pointCloudFrame} <span className="text-brand-400">{frame || "—"}</span></span>
        <span>{text.pointCount} <span className="text-gray-300">{count.toLocaleString(language)}</span>{total > count && <span className="text-gray-600"> /{total.toLocaleString(language)}</span>}</span>
      </div>
      <div className="bg-surface-900 border border-surface-700 rounded h-[340px]">
        <Suspense fallback={<div className="flex items-center justify-center h-full text-xs text-gray-500">{text.pointCloudLoading}</div>}>
          <PointCloud3D xyzBase64={xyzB64} intensityBase64={payload.intensity as string | undefined} count={count} />
        </Suspense>
      </div>
      <p className="text-[10px] text-gray-600">{text.pointCloudControls}</p>
    </div>
  );
}
