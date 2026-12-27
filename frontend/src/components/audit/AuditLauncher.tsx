import PickerInput, { type PickerOption } from "../ui/PickerInput";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, describeError } from "../../api/client";
import { auditsApi } from "../../api/audits";
import { reportsApi } from "../../api/reports";
import { useStore } from "../../store";
import type { AuditCreate, Target } from "../../api/types";
import ModuleSelector, { MODULE_CATALOG, type ModuleMeta } from "./ModuleSelector";
import { physRiskOf, physRiskReason, PHYS_RISK_META } from "../../data/physRisk";
import { ROBOT_PROFILES } from "../../data/robot_profiles";
import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { localizedModule, localizedRobotProfile } from "../../i18n/modules";
import PayloadPicker from "./PayloadPicker";
import CriticalConfirmModal from "./CriticalConfirmModal";
import { qk, useServerCache, useSessions, upsertSessionCache } from "../../hooks/queries";
import { Button, Input, Textarea } from "../ui";

interface BackendModuleMeta {
  name: string;
  default_duration?: number;
  ros_version?: "1" | "2" | "any";
  requires_ros?: boolean;
  phase?: "recon" | "exploit" | "post";
  description?: string;
  required_params?: string[];
  optional_params?: string[];
  param_schema?: Record<string, { type?: string; default?: unknown; description?: string }>;
}

// ── Main component ─────────────────────────────────────────────────────────────

interface Props {
  target: Target;
}

export default function AuditLauncher({ target }: Props) {
  const { language, text } = useLanguage();
  const [moduleName, setModuleName] = useState("");
  const [topic, setTopic] = useState("");
  const [messageType, setMessageType] = useState("");
  const [messagePayload, setMessagePayload] = useState("{}");
  const [spoofNodeName, setSpoofNodeName] = useState("");
  const [serviceName, setServiceName] = useState("");
  const [serviceType, setServiceType] = useState("");
  const [serviceArgs, setServiceArgs] = useState("{}");
  const [nodeTarget, setNodeTarget] = useState("");
  const [actionName, setActionName] = useState("");
  const [paramName, setParamName] = useState("");
  const [paramValue, setParamValue] = useState("");
  const [attackMode, setAttackMode] = useState("freeze");
  // TF poison: frames + offset custom (editor 3D interactivo en Inspect).
  // Empty offset/yaw means the module uses its historical default (+10m X/Y, 90°).
  const [tfParentFrame, setTfParentFrame] = useState("");
  const [tfChildFrame, setTfChildFrame] = useState("");
  const [tfOffsetX, setTfOffsetX] = useState("");
  const [tfOffsetY, setTfOffsetY] = useState("");
  const [tfYawDeg, setTfYawDeg] = useState("");
  const [suppressLegitPublisher, setSuppressLegitPublisher] = useState(false);
  const [ifaceName, setIfaceName] = useState("");
  const [ssrfTargetUrl, setSsrfTargetUrl] = useState("");
  const [camWidth, setCamWidth] = useState("");
  const [camHeight, setCamHeight] = useState("");
  const [camEncoding, setCamEncoding] = useState("");
  const [camImageB64, setCamImageB64] = useState("");
  const [hostMapping, setHostMapping] = useState("");
  const [duration, setDuration] = useState(30);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [robotProfileId, setRobotProfileId] = useState("");
  // Per-module default loaded from the backend (AttackModule.DEFAULT_DURATION
  // → catalog). Stop overwriting it automatically after the user edits it.
  const [defaultsByModule, setDefaultsByModule] = useState<Record<string, number>>({});
  const [backendModules, setBackendModules] = useState<BackendModuleMeta[]>([]);
  const [additionalParamValues, setAdditionalParamValues] = useState<Record<string, string>>({});
  const userTouchedDuration = useRef(false);
  const moduleCatalog = useMemo(() => {
    const known = new Set(MODULE_CATALOG.map((m) => m.name));
    const pluginModules: ModuleMeta[] = backendModules
      .filter((m) => !known.has(m.name))
      .map((m) => ({
        name: m.name,
        label: m.name,
        ros: m.ros_version ?? "any",
        requiresRos: m.requires_ros ?? m.ros_version !== "any",
        phase: m.phase ?? "recon",
        risk: "low",
        description: m.description ?? text.pluginModuleDescription,
      }));
    return [...MODULE_CATALOG, ...pluginModules];
  }, [backendModules, text.pluginModuleDescription]);

  // Autocomplete param_name (F: needsParamSet) with names found in the
  // latest param_dump launched against this target; avoids guessing the
  // exact path (ROS 1: flat "/ns/param"; ROS 2: nested by node). Also stores the
  // latest value seen for each name to prefill param_value when selecting a
  // parameter in the selector (editable; does not replace manual input).
  const [paramSuggestions, setParamSuggestions] = useState<string[]>([]);
  const [paramValueByName, setParamValueByName] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    reportsApi.byTarget(target.id).then((reports) => {
      if (cancelled) return;
      const dumps = reports
        .filter((r) => r.module_name === "ros1_param_dump" || r.module_name === "ros2_param_dump")
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      if (dumps.length === 0) { setParamSuggestions([]); setParamValueByName({}); return; }
      const latest = dumps[0];
      try {
        const raw = JSON.parse(latest.raw_output || "{}");
        const values: Record<string, string> = {};
        const ros2Value = (value: unknown) => {
          const text = String(value);
          const match = text.match(/^(?:Boolean|Integer|Double|String|Byte|Float|Integer array|Double array|String array|Boolean array) value is:\s*(.*)$/i);
          if (!match) return text;
          const normalized = match[1].trim();
          return /^Boolean value is:/i.test(text) ? normalized.toLowerCase() : normalized;
        };
        if (latest.module_name === "ros1_param_dump" && raw.parameters) {
          for (const [name, value] of Object.entries(raw.parameters as Record<string, unknown>)) {
            values[name] = String(value);
          }
        } else if (latest.module_name === "ros2_param_dump") {
          for (const [node, nodeParams] of Object.entries(raw)) {
            if (node.toLowerCase().includes("ros2cli_daemon")) continue;
            if (nodeParams && typeof nodeParams === "object") {
              for (const [name, value] of Object.entries(nodeParams as Record<string, unknown>)) {
                if (String(value) === "<error>") continue;
                // ROS 2 parameters belong to a node. Keep that scope in the
                // selector so duplicate names never silently pair with the
                // wrong node, and so selecting a suggestion also selects it.
                values[`${node}::${name}`] = ros2Value(value);
              }
            }
          }
        }
        setParamSuggestions(Object.keys(values));
        setParamValueByName(values);
      } catch {
        setParamSuggestions([]);
        setParamValueByName({});
      }
    }).catch(() => { setParamSuggestions([]); setParamValueByName({}); });
    return () => { cancelled = true; };
  }, [target.id]);

  useEffect(() => {
    api.get<{ modules: BackendModuleMeta[] }>("/api/v1/audits/modules")
      .then((r) => {
        setBackendModules(r.data.modules ?? []);
        const map: Record<string, number> = {};
        for (const m of r.data.modules ?? []) {
          if (typeof m.default_duration === "number") map[m.name] = m.default_duration;
        }
        setDefaultsByModule(map);
      })
      .catch(() => {});
  }, []);

  // On module change, prefill the recommended duration unless the
  // user has already moved the slider during this component session.
  useEffect(() => {
    if (userTouchedDuration.current || !moduleName) return;
    const d = defaultsByModule[moduleName];
    if (typeof d === "number") setDuration(d);
  }, [moduleName, defaultsByModule]);

  const qc = useServerCache();
  const { data: auditSessions = [] } = useSessions();
  const seenReconSessions = useRef<Set<string> | null>(null);
  const sessionTargetId = useRef(target.id);
  const setActiveSessionId = useStore((s) => s.setActiveSessionId);
  const pushToast = useStore((s) => s.pushToast);
  const pendingModule = useStore((s) => s.pendingModule);
  const setPendingModule = useStore((s) => s.setPendingModule);
  const pendingPrefill = useStore((s) => s.pendingPrefill);
  const setPendingPrefill = useStore((s) => s.setPendingPrefill);

  // Recon persists graph_json asynchronously. Invalidate the target list when
  // a new recon session for this target reaches a terminal state so selectors
  // stop offering options from the pre-recon graph.
  useEffect(() => {
    if (sessionTargetId.current !== target.id) {
      sessionTargetId.current = target.id;
      seenReconSessions.current = null;
    }
    const reconSessions = auditSessions.filter((s) =>
      s.target_id === target.id && (s.module_name === "ros1_recon" || s.module_name === "ros2_recon")
    );
    if (seenReconSessions.current === null) {
      seenReconSessions.current = new Set(reconSessions.map((s) => s.id));
      return;
    }
    const seen = seenReconSessions.current;
    const completedNewRecon = reconSessions.some((s) => {
      if (!seen.has(s.id) && (s.status === "done" || s.status === "failed")) {
        seen.add(s.id);
        return s.status === "done";
      }
      return false;
    });
    if (completedNewRecon) void qc.invalidateQueries({ queryKey: qk.targets });
  }, [auditSessions, qc, target.id]);

  // Preselection from the command palette (⌘K → "Launch <module>"): if a
  // pending module is in the catalog, select it and clear the pending signal.
  useEffect(() => {
    if (pendingModule && moduleCatalog.some((m) => m.name === pendingModule)) {
      handleModuleChange(pendingModule);
    }
    if (pendingModule) setPendingModule(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingModule, moduleCatalog]);

  // Prefill from a kill-chain proposal ("Launch"): set the
  // module and fills its parameters using reconnaissance results. The operator still
  // makes the final click on "Run" (and confirms risk N≥2).
  useEffect(() => {
    if (!pendingPrefill) return;
    if (moduleCatalog.some((m) => m.name === pendingPrefill.module)) {
      handleModuleChange(pendingPrefill.module);
      const p = pendingPrefill.params || {};
      const str = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : undefined);
      const num = (k: string) => (typeof p[k] === "number" ? (p[k] as number) : undefined);
      const topicV = str("topic"); if (topicV) setTopic(topicV);
      const mtV = str("message_type"); if (mtV) setMessageType(mtV);
      const svcV = str("service_name"); if (svcV) setServiceName(svcV);
      const svcTV = str("service_type"); if (svcTV) setServiceType(svcTV);
      const nodeV = str("target_node"); if (nodeV) setNodeTarget(nodeV);
      const pnV = str("param_name"); if (pnV) setParamName(pnV);
      const pvV = str("param_value"); if (pvV) setParamValue(pvV);
      const amV = str("attack_mode"); if (amV) setAttackMode(amV);
      const tfPV = str("tf_parent_frame"); if (tfPV) setTfParentFrame(tfPV);
      const tfCV = str("tf_child_frame"); if (tfCV) setTfChildFrame(tfCV);
      const tfOX = num("tf_offset_x"); if (tfOX !== undefined) setTfOffsetX(String(tfOX));
      const tfOY = num("tf_offset_y"); if (tfOY !== undefined) setTfOffsetY(String(tfOY));
      const tfYaw = num("tf_yaw_deg"); if (tfYaw !== undefined) setTfYawDeg(String(tfYaw));
    }
    setPendingPrefill(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrefill, moduleCatalog]);

  const selectedMeta = moduleCatalog.find((m) => m.name === moduleName);
  const selectedCopy = selectedMeta ? localizedModule(selectedMeta, language) : undefined;
  const backendMeta = backendModules.find((m) => m.name === moduleName);
  const managedParams = new Set<string>(["duration_seconds"]);
  if (selectedMeta?.needsTopic && (moduleName !== "ros_nav_attack" || target.ros_version === "1")) managedParams.add("topic");
  if ((selectedMeta?.needsTopic && moduleName !== "ros_nav_attack") || selectedMeta?.needsSpoof) managedParams.add("message_type");
  if (selectedMeta?.needsTopic && moduleName !== "ros_nav_attack") managedParams.add("message_payload");
  if (moduleName === "ros_nav_attack" && target.ros_version === "2") managedParams.add("action_name");
  if (selectedMeta?.needsSpoof) managedParams.add("spoof_node_name");
  if (selectedMeta?.needsService) ["service_name", "service_type", "service_args"].forEach((x) => managedParams.add(x));
  if (selectedMeta?.needsNodeTarget) managedParams.add("target_node");
  if (selectedMeta?.needsParamSet) ["param_name", "param_value"].forEach((x) => managedParams.add(x));
  if (selectedMeta?.needsAttackMode) managedParams.add("attack_mode");
  if (selectedMeta?.needsTf) ["tf_parent_frame", "tf_child_frame", "tf_offset_x", "tf_offset_y", "tf_yaw_deg"].forEach((x) => managedParams.add(x));
  if (selectedMeta?.needsInterface) managedParams.add("interface");
  if (selectedMeta?.needsSsrfUrl) managedParams.add("ssrf_target_url");
  if (selectedMeta?.needsCameraOptions) ["width", "height", "encoding", "image_b64"].forEach((x) => managedParams.add(x));
  if (selectedMeta?.needsHostMapping) managedParams.add("force_host_mapping");
  if (selectedMeta?.needsActionTarget) managedParams.add("action_name");
  if (selectedMeta?.needsSuppressOption) managedParams.add("suppress_legit_publisher");
  const declaredOptionalParams = backendMeta?.optional_params ?? [];
  const declaredRequiredParams = backendMeta?.required_params ?? [];
  const allDeclaredParams = [...declaredRequiredParams, ...declaredOptionalParams];
  const additionalParams = [...new Set(allDeclaredParams)].filter((name) => !managedParams.has(name));
  // attack_mode options depend on the module: clock, navigation, or camera spoof.
  const isNavAttack = moduleName === "ros_nav_attack";
  const isCameraSpoof = moduleName === "ros_camera_spoof";
  const navModes = ["goal_flood", "unsafe_goal", "cancel_goal", "amcl_initialpose"];
  const cameraModes = ["black", "noise", "image_b64"];
  // Effective mode: if the current value (clock’s "freeze" default) does not apply
  // to the selected module, fall back to that module’s default.
  const effectiveAttackMode = isNavAttack && !navModes.includes(attackMode)
    ? "goal_flood"
    : isCameraSpoof && !cameraModes.includes(attackMode)
    ? "black"
    : attackMode;

  // ── Recon-derived options ──────────────────────────────────────────────────
  const graph = target.graph_json;
  const isAuditToolNode = (name: string) => {
    const leaf = name.replace(/\/+$/, "").split("/").pop()?.toLowerCase() ?? "";
    return leaf.startsWith("_ros2cli_daemon") || leaf.startsWith("rosario_");
  };
  const topicOptions: PickerOption[] = (graph?.topics ?? []).map(t => ({
    value: t.name,
    label: t.type && t.type !== "unknown" ? `${t.name}  [${t.type}]` : t.name,
  }));
  const nodeOptions: PickerOption[] = (graph?.nodes ?? [])
    .filter((n) => !isAuditToolNode(n.name))
    .map(n => ({
    value: n.name,
    label: n.name,
  }));
  const actionOptions: PickerOption[] = (graph?.actions ?? []).map(a => ({
    value: a.name,
    label: a.type && a.type !== "unknown" ? `${a.name}  [${a.type}]` : a.name,
  }));
  const serviceOptions: PickerOption[] = (graph?.services ?? [])
    .filter(s => !isAuditToolNode(s.name) && !(s.providers?.length && s.providers.every(isAuditToolNode)))
    .map(s => ({
    value: s.name,
    label: s.type ? `${s.name}  [${s.type}]` : s.name,
  }));

  // Topics published by the selected spoof node (for hint display)
  const spoofNodeData = graph?.nodes.find(n => n.name === spoofNodeName);

  // `any` means ROS 1/2 unless the module explicitly targets arbitrary hosts.
  function isRosCompatible(moduleName: string, targetRos: string | null): boolean {
    const effective = targetRos === "unknown" ? null : targetRos;
    const meta = moduleCatalog.find((m) => m.name === moduleName);
    if (!meta) return false;
    if (!effective) return meta?.requiresRos === false;
    return meta.ros === "any" || effective === meta.ros ||
      (effective === "1+2" && (meta.ros === "1" || meta.ros === "2"));
  }

  const selectedProfile = ROBOT_PROFILES.find((p) => p.id === robotProfileId) ?? null;
  const selectedProfileCopy = selectedProfile ? localizedRobotProfile(selectedProfile, language) : null;

  function handleProfileChange(profileId: string) {
    setRobotProfileId(profileId);
    const profile = ROBOT_PROFILES.find((p) => p.id === profileId);
    if (!profile) return;
    const firstApplicable = profile.modules.find((name) => {
      return isRosCompatible(name, target.ros_version);
    }) ?? profile.modules[0];
    if (!firstApplicable) return;
    handleModuleChange(firstApplicable);
    const p = profile.defaultParams;
    if (p?.topic) setTopic(p.topic);
    if (p?.message_type) setMessageType(p.message_type);
    if (p?.service_name) setServiceName(p.service_name);
    if (p?.attack_mode) setAttackMode(p.attack_mode);
  }

  function handleModuleChange(name: string) {
    setModuleName(name);
    if (name === "ros_camera_spoof") {
      // topic is REQUIRED and has no default in the module contract; without it,
      // launching with defaults fails validate_params().
      const imageTopic = graph?.topics.find(t => t.type?.endsWith("sensor_msgs/msg/Image") || t.type?.endsWith("sensor_msgs/Image"));
      setTopic(imageTopic?.name ?? "/camera/image_raw");
    } else {
      setTopic("");
    }
    setMessageType("");
    setMessagePayload("{}");
    setSpoofNodeName("");
    setServiceName("");
    setServiceType("");
    setServiceArgs("{}");
    setNodeTarget("");
    setActionName("");
    setParamName("");
    setParamValue("");
    setAttackMode("freeze");
    setTfParentFrame("");
    setTfChildFrame("");
    setTfOffsetX("");
    setTfOffsetY("");
    setTfYawDeg("");
    setSuppressLegitPublisher(false);
    setIfaceName("");
    setSsrfTargetUrl("");
    setCamWidth("");
    setCamHeight("");
    setCamEncoding("");
    setCamImageB64("");
    setHostMapping("");
    setAdditionalParamValues({});
    setError(null);
  }

  function handleTopicChange(name: string) {
    setTopic(name);
    // Auto-fill message type from recon data
    const t = graph?.topics.find(t => t.name === name);
    if (t?.type && t.type !== "unknown") {
      setMessageType(t.type);
    }
  }

  function handleSpoofNodeChange(name: string) {
    setSpoofNodeName(name);
    // Auto-fill topic with the first topic the node publishes
    const n = graph?.nodes.find(n => n.name === name);
    if (n && n.publishes.length > 0 && !topic) {
      const pub = n.publishes[0];
      setTopic(pub);
      const t = graph?.topics.find(t => t.name === pub);
      if (t?.type && t.type !== "unknown") setMessageType(t.type);
    }
  }

  function handleServiceChange(name: string) {
    setServiceName(name);
    // Auto-fill service type from recon data
    const s = graph?.services.find(s => s.name === name);
    if (s?.type) setServiceType(s.type);
  }

  async function handleLaunch() {
    if (!moduleName) return;
    // PHYSICAL-risk confirmation: Level ≥ 2 (MitM or able to move/damage the
    // robot), not only entries marked `risk: critical` in the catalog.
    if (physRiskOf(moduleName) >= 2 && !showConfirm) {
      setShowConfirm(true);
      return;
    }
    setShowConfirm(false);
    setLoading(true);
    setError(null);
    try {
      let payload: Record<string, unknown> | undefined;
      if (selectedMeta?.needsTopic && moduleName !== "ros_nav_attack" && messagePayload.trim()) {
        payload = JSON.parse(messagePayload);
      }
      let svcArgs: Record<string, unknown> | undefined;
      if (selectedMeta?.needsService && serviceArgs.trim()) {
        svcArgs = JSON.parse(serviceArgs);
      }
      let hostMappingObj: Record<string, string> | undefined;
      if (selectedMeta?.needsHostMapping && hostMapping.trim()) {
        hostMappingObj = JSON.parse(hostMapping);
      }
      const extraApiParams: Record<string, unknown> = {};
      for (const name of additionalParams) {
        const rawValue = additionalParamValues[name] ?? String(backendMeta?.param_schema?.[name]?.default ?? "");
        const raw = rawValue.trim();
        if (declaredRequiredParams.includes(name) && !raw) throw new Error(interpolate(text.requiredParamNamed, { name }));
        if (!raw) continue;
        const type = backendMeta?.param_schema?.[name]?.type ?? "string";
        if (type === "object" || type === "array") {
          extraApiParams[name] = JSON.parse(raw);
        } else if (type === "integer" || type === "number") {
          const value = Number(raw);
          if (!Number.isFinite(value)) throw new Error(interpolate(text.invalidNumberNamed, { name }));
          if (type === "integer" && !Number.isInteger(value)) throw new Error(interpolate(text.invalidIntegerNamed, { name }));
          extraApiParams[name] = value;
        } else if (type === "boolean") {
          if (raw !== "true" && raw !== "false") throw new Error(interpolate(text.invalidBooleanNamed, { name }));
          extraApiParams[name] = raw === "true";
        } else {
          extraApiParams[name] = raw;
        }
      }
      const body = {
        target_id: target.id,
        module_name: moduleName,
        topic: topic || undefined,
        message_type: messageType || undefined,
        message_payload: payload,
        spoof_node_name: spoofNodeName || undefined,
        service_name: serviceName || undefined,
        service_type: serviceType || undefined,
        service_args: svcArgs,
        target_node: nodeTarget || undefined,
        param_name: selectedMeta?.needsParamSet
          ? (selectedMeta.needsNodeTarget && paramName.includes("::") ? paramName.split("::").pop() : paramName) || undefined
          : undefined,
        param_value: selectedMeta?.needsParamSet ? paramValue : undefined,
        attack_mode: selectedMeta?.needsAttackMode ? effectiveAttackMode : undefined,
        action_name: selectedMeta?.needsActionTarget || (moduleName === "ros_nav_attack" && target.ros_version === "2")
          ? actionName || undefined : undefined,
        tf_parent_frame: selectedMeta?.needsTf ? tfParentFrame || undefined : undefined,
        tf_child_frame: selectedMeta?.needsTf ? tfChildFrame || undefined : undefined,
        tf_offset_x: selectedMeta?.needsTf && tfOffsetX !== "" ? Number(tfOffsetX) : undefined,
        tf_offset_y: selectedMeta?.needsTf && tfOffsetY !== "" ? Number(tfOffsetY) : undefined,
        tf_yaw_deg: selectedMeta?.needsTf && tfYawDeg !== "" ? Number(tfYawDeg) : undefined,
        suppress_legit_publisher: selectedMeta?.needsSuppressOption ? suppressLegitPublisher : undefined,
        interface: selectedMeta?.needsInterface && ifaceName ? ifaceName : undefined,
        ssrf_target_url: selectedMeta?.needsSsrfUrl ? ssrfTargetUrl || undefined : undefined,
        width: selectedMeta?.needsCameraOptions && camWidth !== "" ? Number(camWidth) : undefined,
        height: selectedMeta?.needsCameraOptions && camHeight !== "" ? Number(camHeight) : undefined,
        encoding: selectedMeta?.needsCameraOptions ? camEncoding || undefined : undefined,
        image_b64: selectedMeta?.needsCameraOptions && effectiveAttackMode === "image_b64" ? camImageB64 || undefined : undefined,
        force_host_mapping: hostMappingObj,
        duration_seconds: duration,
        // For an N≥2 module, the showConfirm gate above has already been passed
        // (the operator confirmed in CriticalConfirmModal); also tell the
        // backend, which now requires this confirmation in
        // server, not just in this modal (see AuditCreate.confirm_risk).
        confirm_risk: physRiskOf(moduleName) >= 2,
        ...extraApiParams,
      } as AuditCreate;
      const session = await auditsApi.create(body);
      upsertSessionCache(qc, session);
      setActiveSessionId(session.id);
      pushToast({
        message: interpolate(text.moduleLaunchMessage, { module: moduleName, duration: String(duration) }),
        tone: "success",
      });
    } catch (e: unknown) {
      if (e instanceof SyntaxError) {
        setError(text.invalidModuleJson);
      } else if (e instanceof Error && !("response" in e)) {
        setError(e.message);
      } else {
        setError(describeError(e as Parameters<typeof describeError>[0]));
      }
    } finally {
      setLoading(false);
    }
  }

  const hasGraph = !!graph && (graph.topics.length > 0 || graph.nodes.length > 0);

  return (
    <>
      {showConfirm && (
        <CriticalConfirmModal
          moduleName={moduleName}
          physRisk={physRiskOf(moduleName) >= 3 ? 3 : 2}
          reason={selectedCopy?.description ?? (language === "en" ? physRiskReason(moduleName) : text.riskLevelN3)}
          onConfirm={handleLaunch}
          onCancel={() => setShowConfirm(false)}
        />
      )}
      <div className="bg-surface-800 border border-surface-600 rounded-lg p-4 space-y-4">
        <div>
          <p className="text-xs text-gray-400 mb-1">{text.target}</p>
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm text-green-400 font-mono">
              {target.ip}
              {target.hostname && <span className="text-gray-400"> ({target.hostname})</span>}
              <span className="ml-2 text-gray-500">ROS {target.ros_version ?? "?"}</span>
            </p>
            {hasGraph && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-green-900/50 text-green-400 border border-green-900">
                {graph!.nodes.length} {text.graphNodes.toLowerCase()} · {graph!.topics.length} {text.graphTopics.toLowerCase()} · {graph!.services.length} {text.graphServices.toLowerCase()}
              </span>
            )}
            {!hasGraph && (
              <span className="text-[9px] text-yellow-600">{text.noGraphRunRecon}</span>
            )}
          </div>
          <div className="mt-2">
            <label className="text-xs text-gray-400 block mb-1">
              {text.robotProfile}
              <span className="text-gray-600 font-normal ml-1">{text.profilePreloadHint}</span>
            </label>
            <select
              value={robotProfileId}
              onChange={(e) => handleProfileChange(e.target.value)}
              className="bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-brand-500 max-w-sm"
            >
              <option value="">{text.noProfile}</option>
              {ROBOT_PROFILES.map((p) => (
                <option key={p.id} value={p.id}>{localizedRobotProfile(p, language).label}</option>
              ))}
            </select>
            {selectedProfile && (
              <p className="text-[11px] text-gray-500 mt-1">{selectedProfileCopy?.description}</p>
            )}
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-4 items-start">
          {/* Left column: module catalog */}
          <ModuleSelector
            rosVersion={target.ros_version}
            modules={moduleCatalog}
            highlightModules={selectedProfile?.modules}
            selected={moduleName}
            onSelect={handleModuleChange}
          />

          {/* Right column: selected module configuration. Sticky so
              so the form and Run button stay visible alongside the
              the list, without scrolling below the full module catalog. */}
          <div className="lg:sticky lg:top-0 self-start space-y-4 lg:bg-surface-900/30 lg:border lg:border-surface-700 lg:rounded-lg lg:p-3">
          {!moduleName ? (
            <p className="text-xs text-gray-500 italic py-8 text-center">
              {text.selectModuleHint}
            </p>
          ) : (
          <>
        {selectedMeta && (
          <div className="space-y-1.5">
            <div className="flex items-start gap-2 flex-wrap">
              <span
                className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border shrink-0 ${PHYS_RISK_META[physRiskOf(moduleName)].badge}`}
                title={text.physicalRiskForModule}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${PHYS_RISK_META[physRiskOf(moduleName)].dot}`} />
                {text[`riskShortN${physRiskOf(moduleName)}` as "riskShortN0" | "riskShortN1" | "riskShortN2" | "riskShortN3"]}
              </span>
              {/* The WHY behind this module’s risk */}
              <span className="text-[11px] text-gray-400 leading-snug">{text[`riskLevelN${physRiskOf(moduleName)}` as "riskLevelN0" | "riskLevelN1" | "riskLevelN2" | "riskLevelN3"]}</span>
            </div>
            <p className="text-xs text-gray-500 italic">{selectedCopy?.description}</p>
          </div>
        )}

        {/* Topic params — skip when spoof handles it */}
        {selectedMeta?.needsTopic && !selectedMeta.needsSpoof && moduleName !== "ros_nav_attack" && (
          <div className="grid grid-cols-2 gap-3">
            <PickerInput
              label={text.pbTopic}
              value={topic}
              onChange={handleTopicChange}
              options={topicOptions}
              placeholder="/cmd_vel"
              resetKey={moduleName}
            />
            <Input
              label={text.pbMessageType}
              value={messageType}
              onChange={e => setMessageType(e.target.value)}
              placeholder="geometry_msgs/Twist"
            />
            <div className="col-span-2">
              <Textarea
                label={text.pbPayloadOptional}
                value={messagePayload}
                onChange={e => setMessagePayload(e.target.value)}
                rows={3}
              />
              <div className="mt-1.5">
                <PayloadPicker
                  messageType={messageType}
                  currentPayload={messagePayload}
                  onLoad={p => setMessagePayload(JSON.stringify(p, null, 2))}
                />
              </div>
            </div>
          </div>
        )}

        {moduleName === "ros_nav_attack" && target.ros_version === "2" && (
          <PickerInput
            label={text.navigationAction}
            value={actionName}
            onChange={setActionName}
            options={actionOptions.filter((a) => a.value.toLowerCase().includes("navigate"))}
            placeholder="/navigate_to_pose"
            resetKey={moduleName}
            sourceLabel="RECON"
            selectPlaceholder={text.selectActionServer}
          />
        )}

        {/* Spoof node params */}
        {selectedMeta?.needsSpoof && (
          <div className="space-y-3">
            <PickerInput
              label={text.nodeToImpersonate}
              value={spoofNodeName}
              onChange={handleSpoofNodeChange}
              options={nodeOptions}
              placeholder="/robot_controller"
              resetKey={moduleName}
            />
            {/* Show selected node's published topics as context */}
            {spoofNodeData && spoofNodeData.publishes.length > 0 && (
              <div className="bg-surface-900 rounded p-2 text-[10px]">
                <p className="text-gray-500 uppercase mb-1">{text.nodePublishesTopics}</p>
                <div className="flex flex-wrap gap-1">
                  {spoofNodeData.publishes.map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => handleTopicChange(t)}
                      className={`font-mono px-1.5 py-0.5 rounded border transition-colors ${
                        topic === t
                          ? "border-brand-500 text-brand-400 bg-brand-900/20"
                          : "border-surface-600 text-green-600 hover:border-green-800"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {/* Topic input for spoof (also uses recon) */}
            {selectedMeta.needsTopic && (
              <div className="grid grid-cols-2 gap-3">
                <PickerInput
                  label={text.topicToIntercept}
                  value={topic}
                  onChange={handleTopicChange}
                  options={topicOptions}
                  placeholder="/sensor_data"
                  resetKey={moduleName}
                />
                <Input
                  label={text.pbMessageType}
                  value={messageType}
                  onChange={e => setMessageType(e.target.value)}
                  placeholder="sensor_msgs/LaserScan"
                />
              </div>
            )}
          </div>
        )}

        {/* Service params */}
        {selectedMeta?.needsService && (
          <div className="grid grid-cols-2 gap-3">
            <PickerInput
              label={text.pbService}
              value={serviceName}
              onChange={handleServiceChange}
              options={serviceOptions}
              placeholder="/move_base/clear_costmaps"
              resetKey={moduleName}
            />
            <Input
              label={text.pbServiceType}
              value={serviceType}
              onChange={e => setServiceType(e.target.value)}
              placeholder="std_srvs/Empty"
            />
            <div className="col-span-2">
              <Textarea
                label={text.serviceArgumentsJson}
                value={serviceArgs}
                onChange={e => setServiceArgs(e.target.value)}
                rows={2}
              />
            </div>
          </div>
        )}

        {/* Node target (ros2_param_set required · ros1_node_kill optional) */}
        {selectedMeta?.needsNodeTarget && (
          <div>
            <PickerInput
              label={selectedMeta.nodeTargetOptional ? text.pbTargetNodeOptional : text.pbTargetNode}
              value={nodeTarget}
              onChange={setNodeTarget}
              options={nodeOptions}
              placeholder="/controller_server"
              resetKey={moduleName}
            />
            {selectedMeta.nodeTargetOptional && (
              <p className="text-[10px] text-yellow-600 mt-1">
                {text.noNodeKillMode}
              </p>
            )}
          </div>
        )}

        {/* Action target (ros2_action_hijack) — optional; empty means all in the domain */}
        {selectedMeta?.needsActionTarget && (
          <div>
            <PickerInput
              label={text.actionTargetOptional}
              value={actionName}
              onChange={setActionName}
              options={actionOptions}
              placeholder="/navigate_to_pose"
              resetKey={moduleName}
            />
            {!actionName && (
              <p className="text-[10px] text-yellow-600 mt-1">
                {text.noActionSelected}
              </p>
            )}
          </div>
        )}

        {/* Param set (param_name + param_value) — same selector "from graph /
            Other (manual)" picker used for topics/services/nodes, populated from the latest
            param_dump against this target instead of the reconnaissance graph. */}
        {selectedMeta?.needsParamSet && (
          <div className="grid grid-cols-2 gap-3">
            <PickerInput
              label={text.parameterName}
              value={paramName}
              onChange={(v) => {
                setParamName(v);
                if (paramValueByName[v] !== undefined) setParamValue(paramValueByName[v]);
                if (selectedMeta.needsNodeTarget && v.includes("::")) setNodeTarget(v.slice(0, v.indexOf("::")));
              }}
              options={paramSuggestions.map((n) => ({ value: n, label: n.replace("::", " · ") }))}
              placeholder={selectedMeta.needsNodeTarget ? "max_vel_x" : "/move_base/max_vel_x"}
              resetKey={moduleName}
              sourceLabel="PARAM_DUMP"
              selectPlaceholder={text.selectFromParamDump}
            />
            <PickerInput
              label={text.inferredValueType}
              value={paramValue}
              onChange={setParamValue}
              options={paramName && paramValueByName[paramName] !== undefined ? [{ value: paramValueByName[paramName], label: paramValueByName[paramName] }] : []}
              placeholder="0.0"
              resetKey={moduleName}
              sourceLabel="PARAM_DUMP"
              selectPlaceholder={text.latestValueSeen}
            />
            {paramSuggestions.length === 0 && (
              <p className="col-span-2 text-[10px] text-gray-600">
                {text.noParamDump}
              </p>
            )}
          </div>
        )}

        {/* TF poison: frames + offset custom (also editable by dragging the
            3D TF tree from Inspect, which fills in these same fields) */}
        {selectedMeta?.needsTf && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <Input
                label={text.parentFrame}
                value={tfParentFrame}
                onChange={e => setTfParentFrame(e.target.value)}
                placeholder="map"
              />
              <Input
                label={text.childFrame}
                value={tfChildFrame}
                onChange={e => setTfChildFrame(e.target.value)}
                placeholder="odom"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Input
                label={text.offsetX}
                value={tfOffsetX}
                onChange={e => setTfOffsetX(e.target.value)}
                placeholder="10.0"
              />
              <Input
                label={text.offsetY}
                value={tfOffsetY}
                onChange={e => setTfOffsetY(e.target.value)}
                placeholder="10.0"
              />
              <Input
                label={text.yawDegrees}
                value={tfYawDeg}
                onChange={e => setTfYawDeg(e.target.value)}
                placeholder="90"
              />
            </div>
            <p className="text-[10px] text-gray-600">
              {text.tfDefaultHint}
            </p>
          </div>
        )}

        {/* Silence the legitimate publisher before injection — common to all modules
            injection/spoofing: without this, the real publisher usually publishes faster
            and the malicious payload gets mixed with legitimate traffic in the inspector
            instead of being the only visible one. */}
        {selectedMeta?.needsSuppressOption && (
          <label className="flex items-start gap-2 text-xs text-gray-300 mt-1">
            <input
              type="checkbox"
              checked={suppressLegitPublisher}
              onChange={e => setSuppressLegitPublisher(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              {text.suppressPublisher}
              <span className="block text-[10px] text-amber-500 mt-0.5">
                {text.suppressPublisherWarning}
              </span>
            </span>
          </label>
        )}

        {/* Attack mode — options depend on the module (clock vs navigation) */}
        {selectedMeta?.needsAttackMode && (
          <div>
            <label className="text-xs text-gray-400">{text.attackMode}</label>
            <select
              value={effectiveAttackMode}
              onChange={e => setAttackMode(e.target.value)}
              className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-brand-500"
            >
              {isNavAttack ? (
                <>
                  <option value="goal_flood">{text.navGoalFlood}</option>
                  <option value="unsafe_goal">{text.navUnsafeGoal}</option>
                  <option value="cancel_goal">{text.navCancelGoal}</option>
                  <option value="amcl_initialpose">{text.navInitialPose}</option>
                </>
              ) : isCameraSpoof ? (
                <>
                  <option value="black">{text.cameraBlack}</option>
                  <option value="noise">{text.cameraNoise}</option>
                  <option value="image_b64">{text.cameraImage}</option>
                </>
              ) : (
                <>
                  <option value="freeze">{text.clockFreeze}</option>
                  <option value="accelerate">{text.clockAccelerate}</option>
                  <option value="zero">{text.clockZero}</option>
                </>
              )}
            </select>
          </div>
        )}

        {/* Network interface — passive sniffers (default "any", all interfaces when left empty) */}
        {selectedMeta?.needsInterface && (
          <Input
            label={text.networkInterface}
            value={ifaceName}
            onChange={e => setIfaceName(e.target.value)}
            placeholder={text.interfaceHint}
          />
        )}

        {/* SSRF target (ros1_xml_ssrf) */}
        {selectedMeta?.needsSsrfUrl && (
          <Input
            label={text.ssrfTargetUrl}
            value={ssrfTargetUrl}
            onChange={e => setSsrfTargetUrl(e.target.value)}
            placeholder="http://169.254.169.254/latest/meta-data/"
          />
        )}

        {/* Camera spoof: resolution/encoding + custom image (image_b64) */}
        {selectedMeta?.needsCameraOptions && (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-3">
              <Input
                label={text.widthPixels}
                value={camWidth}
                onChange={e => setCamWidth(e.target.value)}
                placeholder="640"
              />
              <Input
                label={text.heightPixels}
                value={camHeight}
                onChange={e => setCamHeight(e.target.value)}
                placeholder="480"
              />
              <Input
                label={text.encoding}
                value={camEncoding}
                onChange={e => setCamEncoding(e.target.value)}
                placeholder="bgr8"
              />
            </div>
            {effectiveAttackMode === "image_b64" && (
              <Textarea
                label={text.customImageBase64}
                value={camImageB64}
                onChange={e => setCamImageB64(e.target.value)}
                placeholder="/9j/4AAQSkZJRgABAQAAAQABAAD..."
                rows={3}
              />
            )}
          </div>
        )}

        {/* Forced hostname→IP mapping (ros1_recon) — for nodes that advertise
            unreachable addresses (e.g. an internal container hostname
            that the operator cannot resolve externally). */}
        {selectedMeta?.needsHostMapping && (
          <div>
            <Textarea
              label={text.hostMappingJson}
              value={hostMapping}
              onChange={e => setHostMapping(e.target.value)}
              placeholder='{"robot-host": "192.168.1.50"}'
              rows={2}
            />
            <p className="text-[10px] text-gray-600 mt-1">
              {text.hostMappingHint}
            </p>
          </div>
        )}

        {allDeclaredParams.length > 0 && (
          <section className="rounded border border-surface-600 bg-surface-900/40 p-3 space-y-2">
            <h4 className="text-xs font-semibold text-gray-300">{text.moduleDeclaredParameters}</h4>
            <div className="flex flex-wrap gap-1.5">
              {declaredRequiredParams.map((name) => (
                <span key={`required-${name}`} className="rounded bg-red-950/60 border border-red-900 px-1.5 py-0.5 text-[10px] text-red-300">
                  {name} · {text.required}
                </span>
              ))}
              {declaredOptionalParams.map((name) => (
                <span key={`optional-${name}`} className="rounded bg-surface-700 border border-surface-600 px-1.5 py-0.5 text-[10px] text-gray-300">
                  {name} · {text.optionalField}{managedParams.has(name) ? ` · ${text.configuredAbove}` : ` · ${text.editableBelow}`}
                </span>
              ))}
            </div>
            {additionalParams.length > 0 && (
              <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-surface-700">
                {additionalParams.map((name) => {
                  const schema = backendMeta?.param_schema?.[name];
                  const type = schema?.type ?? "string";
                  const value = additionalParamValues[name] ?? String(schema?.default ?? "");
                  const label = `${name}${declaredRequiredParams.includes(name) ? " *" : ""}`;
                  return type === "boolean" ? (
                    <label key={name} className="flex items-center gap-2 text-xs text-gray-300">
                      <input type="checkbox" checked={value === "true"} onChange={(e) => setAdditionalParamValues((s) => ({ ...s, [name]: String(e.target.checked) }))} />
                      {label}
                      {schema?.description && <span className="text-gray-500">{schema.description}</span>}
                    </label>
                  ) : type === "object" || type === "array" ? (
                    <div key={name} className="sm:col-span-2">
                      <Textarea label={`${label} (JSON)`} value={value} onChange={(e) => setAdditionalParamValues((s) => ({ ...s, [name]: e.target.value }))} placeholder={type === "array" ? "[]" : "{}"} rows={2} />
                      {schema?.description && <p className="text-[10px] text-gray-500 mt-1">{schema.description}</p>}
                    </div>
                  ) : (
                    <div key={name}>
                      <label className="text-xs text-gray-400">{label}</label>
                      <input type={type === "integer" || type === "number" ? "number" : "text"} step={type === "integer" ? 1 : "any"} value={value} onChange={(e) => setAdditionalParamValues((s) => ({ ...s, [name]: e.target.value }))} className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm font-mono" />
                      {schema?.description && <p className="text-[10px] text-gray-500 mt-1">{schema.description}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        <div className="flex items-center gap-3">
          <label className="text-xs text-gray-400 whitespace-nowrap">{text.duration}</label>
          <input
            type="number"
            value={duration}
            onChange={e => { userTouchedDuration.current = true; setDuration(Number(e.target.value)); }}
            min={1}
            max={500}
            className="bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm w-20 focus:outline-none focus:border-brand-500"
          />
          {!userTouchedDuration.current && moduleName && defaultsByModule[moduleName] !== undefined && (
            <span className="text-[10px] text-gray-500">{text.moduleDefault}</span>
          )}
          <Button
            variant="danger"
            size="md"
            onClick={handleLaunch}
            disabled={!moduleName}
            loading={loading}
            className="ml-auto"
          >
            {loading ? text.launching : text.runModule}
          </Button>
        </div>

        {error && <p data-testid="launch-error" className="text-xs text-red-400">{error}</p>}
          </>
          )}
          </div>
        </div>
      </div>
    </>
  );
}
