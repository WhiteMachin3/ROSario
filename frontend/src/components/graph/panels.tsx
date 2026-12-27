// Graph panels: target selector, detail drawer, overlay for
// statistics and legend. Most are presentational (all data comes through props);
// inline action panels (inject/call service/hijack
// actions from DetailDrawer) keep their own form state —
// same pattern as AuditLauncher, embedded so the user stays in /graph.
import { useRef, useState, type ReactNode } from "react";
import { type Node } from "@xyflow/react";
import { Eye, Pin, X, Radar, Zap } from "lucide-react";
import type { SeverityMap } from "../../api/targets";
import { auditsApi } from "../../api/audits";
import type { AuditCreate, ComputationGraph, Target } from "../../api/types";
import { useStore } from "../../store";
import { useSessions } from "../../hooks/queries";
import { physRiskOf } from "../../data/physRisk";
import { Button, Input, Textarea } from "../ui";
import CriticalConfirmModal from "../audit/CriticalConfirmModal";
import PayloadPicker from "../audit/PayloadPicker";
import SessionProgress from "../audit/SessionProgress";
import { type Severity, SEV_BG } from "./nodeCards";
import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { MODULE_CATALOG } from "../audit/ModuleSelector";
import { localizedModule } from "../../i18n/modules";

const STATUS_COLOR: Record<string, string> = {
  pending: "text-gray-400",
  running: "text-yellow-400",
  done: "text-green-400",
  failed: "text-red-400",
};

// ── Shared inline launcher (inject/service/action hijack) ────────────
// Same POST /audits used by AuditLauncher, embedded in the drawer of the
// graph. Repeat the physical-risk gate (CriticalConfirmModal, Level ≥ 2) on
// purpose: this is a SECOND entry point for the same launch, not an
// shortcut that bypasses it — ros{1,2}_inject, ros{1,2}_service_call, and
// ros2_action_hijack are all Level 3 in `physRisk.ts`.
function useInlineAuditLaunch() {
  const { language, text } = useLanguage();
  const pushToast = useStore((s) => s.pushToast);
  const setActiveSessionId = useStore((s) => s.setActiveSessionId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const pendingRef = useRef<{ body: AuditCreate; onStart?: () => void } | null>(null);

  // `onStart` fires just BEFORE POST /audits (not in the callback for
  // success): let the Inspector subscription start being established in
  // parallel with session creation instead of waiting for it —
  // maximizing overlap with the publish window. Only call it
  // AFTER confirming the physical-risk gate, if required —
  // opening the Inspector before the user accepts the modal would be
  // misleading (it suggests injection is happening when the
  // the user canceling).
  async function doCreate(body: AuditCreate, onStart?: () => void) {
    setLoading(true);
    setError(null);
    onStart?.();
    try {
      const session = await auditsApi.create(body);
      setSessionId(session.id);
      setActiveSessionId(session.id);
      pushToast({ message: interpolate(text.moduleLaunchMessage, { module: body.module_name, duration: String(body.duration_seconds ?? "?") }), tone: "success" });
    } catch (e) {
      // The global interceptor already reports network/server errors (toast);
      // only client-side validation here; malformed JSON may still slip through.
      setError(e instanceof SyntaxError ? text.invalidJson : text.launchErrorHint);
    } finally {
      setLoading(false);
    }
  }

  function launch(body: AuditCreate, onStart?: () => void) {
    setError(null);
    if (physRiskOf(body.module_name) >= 2) {
      pendingRef.current = { body, onStart };
      setShowConfirm(true);
      return;
    }
    doCreate(body, onStart);
  }

  const pending = pendingRef.current;
  const confirmModal = showConfirm && pending ? (
    <CriticalConfirmModal
      moduleName={pending.body.module_name}
      physRisk={physRiskOf(pending.body.module_name) >= 3 ? 3 : 2}
      reason={localizedModule(MODULE_CATALOG.find((module) => module.name === pending.body.module_name) ?? {
        name: pending.body.module_name, label: pending.body.module_name, ros: "any", phase: "recon", risk: "high", description: text.riskLevelN3,
      }, language).description}
      onConfirm={() => {
        setShowConfirm(false);
        doCreate(pending.body, pending.onStart);
        pendingRef.current = null;
      }}
      onCancel={() => { setShowConfirm(false); pendingRef.current = null; }}
    />
  ) : null;

  return { launch, loading, error, setError, sessionId, confirmModal };
}

/** Progress + result for a launched session, without leaving the drawer —
 * reuses `useSessions()` (already cached and polled globally every 3s while
 * it is running, do not add another query. */
function LaunchedSessionStatus({ sessionId }: { sessionId: string | null }) {
  const { text } = useLanguage();
  const { data: sessions } = useSessions();
  if (!sessionId) return null;
  const session = sessions?.find((s) => s.id === sessionId);
  if (!session) return null;
  return (
    <div className="mt-2 space-y-1 border-t border-surface-700 pt-2">
      <SessionProgress sessionId={sessionId} running={session.status === "running"} />
      <div className="flex items-center gap-1.5 text-[10px]">
        <span className={STATUS_COLOR[session.status] ?? "text-gray-400"}>
          {session.status === "pending" ? text.statusPending : session.status === "running" ? text.statusRunning : session.status === "done" ? text.statusDone : session.status === "failed" ? text.statusFailed : session.status}
        </span>
        {session.report && (
          <span className={`px-1.5 py-0.5 rounded font-bold ${SEV_BG[session.report.severity as Severity]}`}>
            {session.report.severity.toUpperCase()}
          </span>
        )}
      </div>
      {session.report && <p className="text-[10px] text-gray-400">{session.report.summary}</p>}
    </div>
  );
}

/** "▶ Action" button that opens the mini form — collapsed by default
 * to avoid filling the drawer with controls when the user only wants to inspect. */
function CollapsibleAction({
  label, colorClass, open, onToggle, children,
}: {
  label: string; colorClass: string; open: boolean; onToggle: () => void; children: ReactNode;
}) {
  return (
    <div className="mt-3 border-t border-surface-700 pt-2">
      <button
        type="button"
        onClick={onToggle}
        className={`flex items-center gap-1 text-[11px] font-semibold ${colorClass}`}
      >
        <Zap size={11} />
        {open ? "▾" : "▸"} {label}
      </button>
      {open && <div className="mt-2 space-y-2">{children}</div>}
    </div>
  );
}

// ── Target picker ─────────────────────────────────────────────────────────────

export function TargetPicker({
  targets, selectedId, onSelect, loading,
}: {
  targets: Target[];
  selectedId: string | null;
  onSelect: (t: Target) => void;
  loading: boolean;
}) {
  const { text } = useLanguage();
  if (loading && targets.length === 0) {
    return <p className="text-xs text-gray-500 italic">{text.targetsLoading}</p>;
  }
  if (targets.length === 0) {
    return (
      <p className="text-xs text-gray-500">
        {text.targetsEmpty} <span className="text-brand-400 font-mono">{text.scan}</span>.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {targets.map((t) => (
        <button
          key={t.id}
          onClick={() => onSelect(t)}
          title={t.ip}
          className={`flex items-center justify-between gap-1.5 w-[162px] shrink-0 px-3 py-1.5 rounded border text-xs transition-colors ${
            selectedId === t.id
              ? "border-brand-500 bg-surface-700 text-white"
              : "border-surface-600 bg-surface-800 text-gray-300 hover:border-gray-500"
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="font-mono text-green-400 whitespace-nowrap">{t.ip}</span>
            {t.ros_version && t.ros_version !== "unknown" ? (
              <span className={`shrink-0 text-[9px] px-1 py-0.5 rounded font-bold ${
                t.ros_version === "1" ? "bg-purple-900 text-purple-300"
                : t.ros_version === "2" ? "bg-cyan-900 text-cyan-300"
                : "bg-pink-900 text-pink-300"
              }`}>ROS{t.ros_version}</span>
            ) : (
              <span className="shrink-0 text-[9px] px-1 py-0.5 invisible">ROS0</span>
            )}
          </span>
          <span
            className={`shrink-0 w-2.5 h-2.5 rounded-full ${
              t.graph_json ? "bg-green-500" : "bg-gray-600"
            }`}
            title={t.graph_json ? text.graphAvailable : text.noGraph}
          />
        </button>
      ))}
    </div>
  );
}

// ── Inject to a topic from the drawer (without opening the Attacks tab) ─────
// When launched, open the Inspector for the same topic (`onInspect`) to view the
// live effect: inject and inspect without changing sections.
function TopicInjectPanel({
  target, topicName, topicType, onInspect,
}: { target: Target; topicName: string; topicType: string; onInspect: (topic: string, type: string) => void }) {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);
  const [messageType, setMessageType] = useState(topicType && topicType !== "unknown" ? topicType : "");
  const [payload, setPayload] = useState("{}");
  // 12s by default (not 5s): opening the inspector creates its own subscription
  // (round-trip HTTP + Celery + rospy/rclpy real subscriber, with latency
  // and the injection module also waits ~1s before starting to
  // publish — with a short window, the overlap may end before the
  // let the subscriber connect; otherwise nothing appears even though it was published.
  const [duration, setDuration] = useState(12);
  const [suppress, setSuppress] = useState(false);
  // Some message types have a dedicated module with their own fields, so
  // instead of a generic JSON payload — manually writing the full JSON (image bytes
  // in base64, a TF transform quaternion, etc.) is
  // impractical or error-prone. Offer only message_type+payload
  // for ANY topic would put this panel behind the tab
  // Attacks, which already expose dedicated fields: sensor_msgs/Image (RAW, not
  // Compressed) → ros_camera_spoof; tf2_msgs/TFMessage → ros{1,2}_tf_poison.
  const isImageTopic = topicType.endsWith("/Image");
  const isTfTopic = topicType.includes("TFMessage") || topicType.includes("tf/tfMessage");
  const [camMode, setCamMode] = useState<"black" | "noise" | "image_b64">("black");
  const [camWidth, setCamWidth] = useState("");
  const [camHeight, setCamHeight] = useState("");
  const [camEncoding, setCamEncoding] = useState("");
  const [camImageB64, setCamImageB64] = useState("");
  const [tfParent, setTfParent] = useState("");
  const [tfChild, setTfChild] = useState("");
  const [tfOffsetX, setTfOffsetX] = useState("");
  const [tfOffsetY, setTfOffsetY] = useState("");
  const [tfYawDeg, setTfYawDeg] = useState("");
  const { launch, loading, error, setError, sessionId, confirmModal } = useInlineAuditLaunch();

  // Only ROS 1/2 have an injection module; "1+2"/"unknown"/null cannot
  // resolve to a valid module name (see ModuleSelector/physRisk).
  if (target.ros_version !== "1" && target.ros_version !== "2") return null;
  const moduleName = isImageTopic ? "ros_camera_spoof"
    : isTfTopic ? `ros${target.ros_version}_tf_poison`
    : `ros${target.ros_version}_inject`;

  function handleLaunch() {
    if (isImageTopic) {
      if (camMode === "image_b64" && !camImageB64.trim()) { setError(text.missingCustomImage); return; }
      launch(
        {
          target_id: target.id,
          module_name: moduleName,
          topic: topicName,
          attack_mode: camMode,
          width: camWidth !== "" ? Number(camWidth) : undefined,
          height: camHeight !== "" ? Number(camHeight) : undefined,
          encoding: camEncoding || undefined,
          image_b64: camMode === "image_b64" ? camImageB64 || undefined : undefined,
          duration_seconds: duration,
          suppress_legit_publisher: suppress,
        },
        () => onInspect(topicName, topicType),
      );
      return;
    }
    if (isTfTopic) {
      // ros{1,2}_tf_poison always poisons /tf (it does not take its own `topic`) —
      // if this panel was opened from /tf_static or another TFMessage topic, the
      // the effect is still on /tf; the panel displays a notice.
      launch(
        {
          target_id: target.id,
          module_name: moduleName,
          tf_parent_frame: tfParent || undefined,
          tf_child_frame: tfChild || undefined,
          tf_offset_x: tfOffsetX !== "" ? Number(tfOffsetX) : undefined,
          tf_offset_y: tfOffsetY !== "" ? Number(tfOffsetY) : undefined,
          tf_yaw_deg: tfYawDeg !== "" ? Number(tfYawDeg) : undefined,
          duration_seconds: duration,
          suppress_legit_publisher: suppress,
        },
        () => onInspect("/tf", topicType),
      );
      return;
    }
    if (!messageType.trim()) { setError(text.missingMessageType); return; }
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = payload.trim() ? JSON.parse(payload) : undefined;
    } catch {
      setError(text.invalidPayloadJson);
      return;
    }
    // The inspector opens in `onStart` (just before POST /audits, inside
    // in the hook), not here. If the module requires physical-risk confirmation
    // (Level ≥ 2, which applies to ros{1,2}_inject/ros_camera_spoof/tf_poison),
    // `launch` shows the modal first, and `onStart` does not fire until the
    // the user confirms; opening it earlier would suggest injection has started
    // even if the user cancels.
    launch(
      {
        target_id: target.id,
        module_name: moduleName,
        topic: topicName,
        message_type: messageType,
        message_payload: parsed,
        duration_seconds: duration,
        suppress_legit_publisher: suppress,
      },
      () => onInspect(topicName, messageType),
    );
  }

  return (
    <CollapsibleAction label={text.inject} colorClass="text-green-400" open={open} onToggle={() => setOpen((v) => !v)}>
      {confirmModal}
      {isImageTopic ? (
        <>
          <div>
            <label className="text-[10px] text-gray-400">{text.injectionMode}</label>
            <select
              value={camMode}
              onChange={(e) => setCamMode(e.target.value as typeof camMode)}
              className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1 text-xs focus:outline-none focus:border-brand-500"
            >
              <option value="black">{text.blackFrameOption}</option>
              <option value="noise">{text.randomNoiseOption}</option>
              <option value="image_b64">{text.customBase64ImageOption}</option>
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Input label={text.imageWidth} value={camWidth} onChange={(e) => setCamWidth(e.target.value)} placeholder="640" />
            <Input label={text.imageHeight} value={camHeight} onChange={(e) => setCamHeight(e.target.value)} placeholder="480" />
            <Input label={text.imageEncoding} value={camEncoding} onChange={(e) => setCamEncoding(e.target.value)} placeholder="bgr8" />
          </div>
          {camMode === "image_b64" && (
            <Textarea label={text.customImageBase64} value={camImageB64} onChange={(e) => setCamImageB64(e.target.value)} placeholder="/9j/4AAQSkZJRgABAQAAAQABAAD..." rows={3} />
          )}
        </>
      ) : isTfTopic ? (
        <>
          {topicName !== "/tf" && (
            <p className="text-[10px] text-amber-400">
              {text.tfAlwaysTopicWarning}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Input label={text.parentFrame} value={tfParent} onChange={(e) => setTfParent(e.target.value)} placeholder="map" />
            <Input label={text.childFrame} value={tfChild} onChange={(e) => setTfChild(e.target.value)} placeholder="odom" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Input label={text.offsetX} value={tfOffsetX} onChange={(e) => setTfOffsetX(e.target.value)} placeholder="10.0" />
            <Input label={text.offsetY} value={tfOffsetY} onChange={(e) => setTfOffsetY(e.target.value)} placeholder="10.0" />
            <Input label="Yaw (°)" value={tfYawDeg} onChange={(e) => setTfYawDeg(e.target.value)} placeholder="90" />
          </div>
          <p className="text-[10px] text-gray-600">{text.tfDefaultInlineHint}</p>
        </>
      ) : (
        <>
          <Input label={text.messageType} value={messageType} onChange={(e) => setMessageType(e.target.value)} placeholder="geometry_msgs/Twist" />
          <Textarea label={text.messagePayloadJson} value={payload} onChange={(e) => setPayload(e.target.value)} rows={3} />
          <PayloadPicker messageType={messageType} currentPayload={payload} onLoad={(p) => setPayload(JSON.stringify(p, null, 2))} />
        </>
      )}
      <div className="flex items-center gap-2">
        <label className="text-[10px] text-gray-400 whitespace-nowrap">{text.durationSeconds}</label>
        <input
          type="number" min={1} max={60} value={duration}
          onChange={(e) => setDuration(Number(e.target.value) || 1)}
          className="w-16 bg-surface-700 border border-surface-600 rounded px-1.5 py-0.5 text-[11px] font-mono"
        />
      </div>
      <label className="flex items-start gap-1.5 text-[10px] text-gray-300">
        <input type="checkbox" checked={suppress} onChange={(e) => setSuppress(e.target.checked)} className="mt-0.5" />
        <span>{text.suppressPublisherInline}</span>
      </label>
      {error && <p className="text-[10px] text-red-400">{error}</p>}
      <Button size="xs" onClick={handleLaunch} disabled={loading}>
        {loading ? text.launching : text.launchAndInspect}
      </Button>
      <LaunchedSessionStatus sessionId={sessionId} />
    </CollapsibleAction>
  );
}

// ── Call a service from the drawer ─────────────────────────────────────
function ServiceCallPanel({ target, svcName, svcType }: { target: Target; svcName: string; svcType?: string }) {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);
  const [serviceType, setServiceType] = useState(svcType ?? "");
  const [args, setArgs] = useState("{}");
  const [duration, setDuration] = useState(5);
  const { launch, loading, error, setError, sessionId, confirmModal } = useInlineAuditLaunch();

  if (target.ros_version !== "1" && target.ros_version !== "2") return null;
  const moduleName = `ros${target.ros_version}_service_call`;

  function handleLaunch() {
    if (!serviceType.trim()) { setError(text.missingServiceType); return; }
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = args.trim() ? JSON.parse(args) : undefined;
    } catch {
      setError(text.invalidServiceArgs);
      return;
    }
    launch({
      target_id: target.id,
      module_name: moduleName,
      service_name: svcName,
      service_type: serviceType,
      service_args: parsed,
      duration_seconds: duration,
    });
  }

  return (
    <CollapsibleAction label={text.callService} colorClass="text-orange-400" open={open} onToggle={() => setOpen((v) => !v)}>
      {confirmModal}
      <Input label={text.serviceType} value={serviceType} onChange={(e) => setServiceType(e.target.value)} placeholder="std_srvs/Trigger" />
      <Textarea label={text.serviceArguments} value={args} onChange={(e) => setArgs(e.target.value)} rows={2} />
      <div className="flex items-center gap-2">
        <label className="text-[10px] text-gray-400 whitespace-nowrap">{text.durationSeconds}</label>
        <input
          type="number" min={1} max={60} value={duration}
          onChange={(e) => setDuration(Number(e.target.value) || 1)}
          className="w-16 bg-surface-700 border border-surface-600 rounded px-1.5 py-0.5 text-[11px] font-mono"
        />
      </div>
      {error && <p className="text-[10px] text-red-400">{error}</p>}
      <Button size="xs" onClick={handleLaunch} disabled={loading}>
        {loading ? text.launching : text.callService}
      </Button>
      <LaunchedSessionStatus sessionId={sessionId} />
    </CollapsibleAction>
  );
}

// ── Hijack action servers from the drawer ────────────────────────────────────
// Limited to the node’s specific action (action_name) — previously ros2_action_hijack
// did not support targeting an individual action and always attacked ALL actions in the
// domain; the "all" checkbox restores the old behavior for anyone who
// unless explicitly requested.
function ActionHijackPanel({ target, actionName }: { target: Target; actionName: string }) {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);
  const [duration, setDuration] = useState(15);
  const [allActions, setAllActions] = useState(false);
  const { launch, loading, error, sessionId, confirmModal } = useInlineAuditLaunch();

  if (target.ros_version !== "2") return null;

  function handleLaunch() {
    launch({
      target_id: target.id,
      module_name: "ros2_action_hijack",
      action_name: allActions ? undefined : actionName,
      duration_seconds: duration,
    });
  }

  return (
    <CollapsibleAction label={text.graphCallActionHijack} colorClass="text-pink-400" open={open} onToggle={() => setOpen((v) => !v)}>
      {confirmModal}
      <label className="flex items-start gap-1.5 text-[10px] text-gray-300">
        <input type="checkbox" checked={allActions} onChange={(e) => setAllActions(e.target.checked)} className="mt-0.5" />
        <span>
          {text.graphAllActions}
          {allActions && <span className="block text-[10px] text-amber-500 mt-0.5">{text.graphNoisyActionHijack}</span>}
        </span>
      </label>
      <div className="flex items-center gap-2">
        <label className="text-[10px] text-gray-400 whitespace-nowrap">{text.durationSeconds}</label>
        <input
          type="number" min={1} max={60} value={duration}
          onChange={(e) => setDuration(Number(e.target.value) || 1)}
          className="w-16 bg-surface-700 border border-surface-600 rounded px-1.5 py-0.5 text-[11px] font-mono"
        />
      </div>
      {error && <p className="text-[10px] text-red-400">{error}</p>}
      <Button size="xs" onClick={handleLaunch} disabled={loading}>
        {loading ? text.launching : text.graphLaunchHijack}
      </Button>
      <LaunchedSessionStatus sessionId={sessionId} />
    </CollapsibleAction>
  );
}

// ── Detail drawer ────────────────────────────────────────────────────────

export function DetailDrawer({
  node, graph, severity, target, onInspect, onClose, onPin, onProbeService, probingService,
}: {
  node: Node | null;
  graph: ComputationGraph | null;
  severity: SeverityMap | null;
  target: Target | null;
  onInspect: (topic: string, type: string) => void;
  onClose: () => void;
  onPin: (topic: string, type: string) => void;
  onProbeService?: (serviceName: string) => void;
  probingService?: string | null;
}) {
  const { text, language } = useLanguage();
  if (!node || !graph) return null;

  const isRos = node.type === "ros-node";
  const isTopic = node.type === "topic-node";
  const isService = node.type === "service-node";
  const isAction = node.type === "action-node";

  let title = "";
  let content: ReactNode = null;
  let sevTag: Severity | undefined;

  if (isRos) {
    const rosNode = graph.nodes.find((n) => n.name === node.id);
    title = text.graphNode;
    sevTag = severity?.nodes?.[node.id];
    content = (
      <>
        <p className="font-mono text-xs text-green-400 break-all mb-3">{node.id}</p>
        {rosNode?.publishes.length ? (
          <div className="mb-3">
            <p className="text-[10px] text-gray-500 uppercase mb-1">{interpolate(text.graphPublishes, { count: rosNode.publishes.length })}</p>
            <div className="space-y-0.5 max-h-32 overflow-y-auto">
              {rosNode.publishes.map((t) => (
                <p key={t} className="text-[10px] font-mono text-green-600 truncate">→ {t}</p>
              ))}
            </div>
          </div>
        ) : null}
        {rosNode?.subscribes.length ? (
          <div>
            <p className="text-[10px] text-gray-500 uppercase mb-1">{interpolate(text.graphSubscribes, { count: rosNode.subscribes.length })}</p>
            <div className="space-y-0.5 max-h-32 overflow-y-auto">
              {rosNode.subscribes.map((t) => (
                <p key={t} className="text-[10px] font-mono text-blue-400 truncate">← {t}</p>
              ))}
            </div>
          </div>
        ) : null}
      </>
    );
  } else if (isTopic) {
    const topicName = (node.id as string).replace(/^topic:/, "");
    const topicData = graph.topics.find((t) => t.name === topicName);
    if (!topicData) return null;
    title = text.graphTopic;
    sevTag = severity?.topics?.[topicName];
    const canInspect = topicData.type && topicData.type !== "unknown";
    content = (
      <>
        <p className="font-mono text-xs text-yellow-400 break-all mb-1">{topicData.name}</p>
        {topicData.type && <p className="text-[10px] text-gray-500 font-mono mb-3">{topicData.type}</p>}
        <div className="grid grid-cols-2 gap-2 text-[10px] mb-3">
          <div>
            <p className="text-gray-500 uppercase mb-0.5">{interpolate(text.graphPublishers, { count: topicData.publishers.length })}</p>
            {topicData.publishers.map((p) => (
              <p key={p} className="font-mono text-green-600 truncate">{p.split("/").pop()}</p>
            ))}
            {topicData.publishers.length === 0 && <p className="text-gray-600">{text.none}</p>}
          </div>
          <div>
            <p className="text-gray-500 uppercase mb-0.5">{interpolate(text.graphSubscribers, { count: topicData.subscribers.length })}</p>
            {topicData.subscribers.map((s) => (
              <p key={s} className="font-mono text-blue-400 truncate">{s.split("/").pop()}</p>
            ))}
            {topicData.subscribers.length === 0 && <p className="text-gray-600">{text.none}</p>}
          </div>
        </div>
        {canInspect && (
          <div className="flex gap-2">
            <button
              onClick={() => onInspect(topicData.name, topicData.type)}
              className="flex-1 flex items-center justify-center gap-1 text-[10px] px-2 py-1 rounded border border-brand-700 text-brand-400 hover:bg-brand-900/30"
            >
              <Eye size={11} /> {text.inspect}
            </button>
            <button
              onClick={() => onPin(topicData.name, topicData.type)}
              className="flex items-center justify-center gap-1 text-[10px] px-2 py-1 rounded border border-surface-500 text-gray-400 hover:border-gray-400"
            >
              <Pin size={11} /> {text.pin}
            </button>
          </div>
        )}
        {/* key=topicData.name: without this React reuses the same instance of the
            panel when switching topics (same position in the JSX tree), and
            useState for messageType/payload retains the previous topic values
            — "incorrectly autocompletes" the message type for the new topic. */}
        {target && <TopicInjectPanel key={topicData.name} target={target} topicName={topicData.name} topicType={topicData.type} onInspect={onInspect} />}
      </>
    );
  } else if (isService) {
    const svcName = (node.id as string).replace(/^svc:/, "");
    const svc = graph.services.find((s) => s.name === svcName);
    if (!svc) return null;
    title = text.graphService;
    sevTag = severity?.services?.[svcName];
    content = (
      <>
        <p className="font-mono text-xs text-orange-400 break-all mb-1">{svc.name}</p>
        {svc.type && <p className="text-[10px] text-gray-500 font-mono mb-3">{svc.type}</p>}
        {svc.providers?.length ? (
          <div className="mb-3">
            <p className="text-[10px] text-gray-500 uppercase mb-1">{interpolate(text.graphProviders, { count: svc.providers.length })}</p>
            {svc.providers.map((p) => (
              <p key={p} className="text-[10px] font-mono text-orange-600 truncate">{p}</p>
            ))}
          </div>
        ) : (
          <p className="text-[10px] text-gray-500 italic mb-3">{text.graphProvidersUnknown}</p>
        )}
        <p className="text-[10px] text-gray-500 mb-2">
          {text.graphLastSeen}{" "}
          <span className="text-gray-300">
            {svc.last_seen_at ? new Date(svc.last_seen_at).toLocaleString(language) : text.graphUnknownRelookup}
          </span>
        </p>
        {onProbeService && (
          <button
            onClick={() => onProbeService(svc.name)}
            disabled={probingService === svc.name}
            className="flex items-center justify-center gap-1 text-[10px] px-2 py-1 rounded border border-orange-700 text-orange-400 hover:bg-orange-900/30 disabled:opacity-40"
            title={text.graphProbeServiceHint}
          >
            <Radar size={11} /> {probingService === svc.name ? text.graphChecking : text.checkNow}
          </button>
        )}
        {/* key=svc.name: same reason as TopicInjectPanel — without this, the
            prefilled serviceType stays stuck on the first opened service. */}
        {target && <ServiceCallPanel key={svc.name} target={target} svcName={svc.name} svcType={svc.type} />}
      </>
    );
  } else if (isAction) {
    const actName = (node.id as string).replace(/^act:/, "");
    const act = (graph.actions ?? []).find((a) => a.name === actName);
    if (!act) return null;
    title = text.graphAction;
    content = (
      <>
        <p className="font-mono text-xs text-pink-400 break-all mb-1">▶ {act.name}</p>
        {act.type && <p className="text-[10px] text-gray-500 font-mono mb-3">{act.type}</p>}
        <div className="grid grid-cols-2 gap-2 text-[10px]">
          <div>
            <p className="text-gray-500 uppercase mb-0.5">{interpolate(text.graphServers, { count: act.servers.length })}</p>
            {act.servers.map((s) => (
              <p key={s} className="font-mono text-pink-400 truncate">{s.split("/").pop()}</p>
            ))}
            {act.servers.length === 0 && <p className="text-gray-600">{text.none}</p>}
          </div>
          <div>
            <p className="text-gray-500 uppercase mb-0.5">{interpolate(text.graphClients, { count: act.clients.length })}</p>
            {act.clients.map((c) => (
              <p key={c} className="font-mono text-pink-300 truncate">{c.split("/").pop()}</p>
            ))}
            {act.clients.length === 0 && <p className="text-gray-600">{text.none}</p>}
          </div>
        </div>
        {target && <ActionHijackPanel key={act.name} target={target} actionName={act.name} />}
      </>
    );
  }

  return (
    <div className="w-72 border-l border-surface-600 bg-surface-800 flex flex-col h-full shrink-0">
      <div className="flex items-center justify-between px-3 py-2 border-b border-surface-700">
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold text-gray-200">{title}</p>
          {sevTag && (
            <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${SEV_BG[sevTag]}`}>
              {sevTag.toUpperCase()}
            </span>
          )}
        </div>
        <button onClick={onClose} className="text-gray-500 hover:text-gray-200">
          <X size={14} />
        </button>
      </div>
      <div className="flex-1 overflow-auto p-3 text-xs">{content}</div>
    </div>
  );
}

// ── Stats overlay ────────────────────────────────────────────────────────

export function StatsOverlay({
  graph, severity,
}: { graph: ComputationGraph; severity: SeverityMap | null }) {
  const { text } = useLanguage();
  const pubSet = new Set(graph.topics.flatMap((t) => t.publishers));
  const subSet = new Set(graph.topics.flatMap((t) => t.subscribers));
  // Count ALL drawn nodes (including those inferred from
  // pub/sub/providers/actions, not just graph.nodes) so the overlay matches
  // both the canvas and list view.
  const svcProviders = new Set(graph.services.flatMap((s) => s.providers ?? []));
  const actionEndpoints = (graph.actions ?? []).flatMap((a) => [...a.servers, ...a.clients]);
  const allNodes = new Set<string>([
    ...graph.nodes.map((n) => n.name),
    ...pubSet, ...subSet, ...svcProviders, ...actionEndpoints,
  ]);
  let pubOnly = 0, subOnly = 0, mixed = 0, isolated = 0;
  for (const name of allNodes) {
    const p = pubSet.has(name), s = subSet.has(name);
    if (p && s) mixed++;
    else if (p) pubOnly++;
    else if (s) subOnly++;
    else isolated++;
  }

  const sevCount: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  if (severity) {
    for (const v of Object.values(severity.topics ?? {})) sevCount[v as Severity]++;
    for (const v of Object.values(severity.services ?? {})) sevCount[v as Severity]++;
    for (const v of Object.values(severity.nodes ?? {})) sevCount[v as Severity]++;
  }

  return (
    <div className="absolute top-2 left-2 z-10 bg-surface-900/90 border border-surface-600 rounded px-3 py-2 text-[10px] space-y-1 backdrop-blur-sm">
      <div className="flex gap-3 text-gray-400">
        <span><span className="text-green-400">{pubOnly}</span> pub</span>
        <span><span className="text-purple-400">{mixed}</span> pub·sub</span>
        <span><span className="text-blue-400">{subOnly}</span> sub</span>
        {isolated > 0 && <span><span className="text-gray-500">{isolated}</span> {text.graphIsolated}</span>}
        <span className="text-yellow-400">{graph.topics.length}</span>
        <span className="text-yellow-700">{text.graphTopicsLower}</span>
        <span className="text-orange-400">{graph.services.length}</span>
        <span className="text-orange-700">{text.graphServicesAbbr}</span>
        {graph.actions && graph.actions.length > 0 && (
          <>
            <span className="text-pink-400">{graph.actions.length}</span>
            <span className="text-pink-700">act</span>
          </>
        )}
      </div>
      {severity?.overall && (
        <div className="flex gap-1.5 pt-1 border-t border-surface-700">
          {(["critical", "high", "medium", "low", "info"] as const).map((s) =>
            sevCount[s] > 0 ? (
              <span key={s} className={`px-1.5 py-0.5 rounded font-bold ${SEV_BG[s]}`}>
                {sevCount[s]} {s}
              </span>
            ) : null
          )}
        </div>
      )}
    </div>
  );
}

// ── Legend ────────────────────────────────────────────────────────────────────

export function Legend() {
  const { text } = useLanguage();
  // top-right: React Flow controls are in the bottom-left. Tested
  // bottom-right, but on narrow viewports the panel (semi-opaque background +
  // blur, justify-end) still takes up most of the width even though the chips
  // are on the right — that background still covered the Controls. top-right
  // does not overlap anything else on the canvas at any size.
  return (
    <div className="absolute top-2 right-2 z-10 bg-surface-900/90 border border-surface-600 rounded px-3 py-2 flex gap-2 sm:gap-3 text-[10px] backdrop-blur-sm flex-wrap max-w-[calc(100%-32px)] justify-end">
      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-green-500" />Pub</span>
      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500" />Sub</span>
      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-purple-500" />P+S</span>
      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-yellow-500" />{text.graphTopicLegend}</span>
      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-orange-500" />{text.graphServiceLegend}</span>
      <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-pink-500" />{text.graphAction}</span>
      <span className="flex items-center gap-1"><span className="w-3 h-0.5 bg-green-500 inline-block" />{text.graphPublishesLegend}</span>
      <span className="flex items-center gap-1"><span className="w-3 h-0.5 bg-blue-500 inline-block" />{text.graphSubscribesLegend}</span>
      <span className="flex items-center gap-1"><span className="w-3 h-0.5 inline-block" style={{ borderTop: "1.5px dashed #f97316" }} />{text.graphProvidesLegend}</span>
      <span className="flex items-center gap-1" title={text.graphRosarioNodeLegend}>
        <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ border: "1.5px dashed #f59e0b" }} />ROSario
      </span>
    </div>
  );
}
