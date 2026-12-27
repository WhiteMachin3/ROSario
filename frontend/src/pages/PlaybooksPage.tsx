import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  Play, CheckCircle2, XCircle, Circle, Loader2, MinusCircle, ListChecks,
  Plus, Pencil, Trash2,
} from "lucide-react";
import { playbooksApi } from "../api/playbooks";
import { useTargets } from "../hooks/queries";
import { useStore } from "../store";
import type { Playbook, PlaybookRun, PlaybookRunStep, PlaybookStepDef, Target } from "../api/types";
import { Card, SeverityBadge, type Severity, Modal, ConfirmModal, Button, EmptyState, Input, Select, Textarea, Checkbox } from "../components/ui";
import { MODULE_CATALOG } from "../components/audit/ModuleSelector";
import { physRiskOf, PHYS_RISK_META } from "../data/physRisk";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { localizedPlaybookName, localizedPlaybookDescription } from "../i18n/playbooks";

function StepIcon({ status }: { status: PlaybookRunStep["status"] }) {
  switch (status) {
    case "done": return <CheckCircle2 size={14} className="text-green-400" />;
    case "failed": return <XCircle size={14} className="text-red-400" />;
    case "running": return <Loader2 size={14} className="text-yellow-400 animate-spin" />;
    case "skipped": return <MinusCircle size={14} className="text-gray-600" />;
    default: return <Circle size={14} className="text-gray-600" />;
  }
}

function RunCard({ run, onOpenReport }: { run: PlaybookRun; onOpenReport: (rid: string) => void }) {
  const { text, language } = useLanguage();
  const done = run.steps.filter((s) => s.status === "done").length;
  const total = run.steps.length;
  return (
    <div className="border border-surface-600 rounded-lg p-3 bg-surface-800/40">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-gray-200">{localizedPlaybookName(run.playbook_id, run.name, language)}</span>
        <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
          run.status === "running" ? "bg-yellow-900 text-yellow-300"
          : run.status === "done" ? "bg-green-900 text-green-300"
          : "bg-red-900 text-red-300"
        }`}>
          {run.status === "running" ? interpolate(text.pbStepCount, { done: String(done), total: String(total) })
            : run.status === "done" ? text.statusDone.toUpperCase() : text.statusFailed.toUpperCase()}
        </span>
      </div>
      <div className="mt-2 space-y-1">
        {run.steps.map((s, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <StepIcon status={s.status} />
            <span className="font-mono text-gray-300 flex-1 truncate">{s.module}</span>
            {s.severity && <SeverityBadge severity={s.severity as Severity} />}
            {s.status === "skipped" && <span className="text-[10px] text-gray-500">{text.pbSkipped}</span>}
            {s.report_id && s.status === "done" && (
              <button onClick={() => onOpenReport(s.report_id!)} className="text-[10px] text-brand-400 hover:underline">
                {text.pbViewReport}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Custom playbook editor ────────────────────────────────────────────────

/** Step editing state: structured params (string) + JSON escape hatch. */
interface StepState {
  module: string;
  condition: string;
  p: Record<string, string>;   // structured field values
  topicAuto: boolean;          // topic is resolved from the graph at runtime ({auto:})
  advanced: boolean;           // edit params as raw JSON
  advancedText: string;
}

const NEW_STEP: StepState = { module: "", condition: "always", p: {}, topicAuto: false, advanced: false, advancedText: "" };

const NAV_MODES = ["goal_flood", "unsafe_goal", "cancel_goal", "amcl_initialpose"];
const CLOCK_MODES = ["freeze", "accelerate", "zero"];

// Keys the structured form can render. A playbook with keys
// outside this set (or an unknown module) opens in advanced JSON mode.
const KNOWN_KEYS = new Set([
  "topic", "message_type", "message_payload", "spoof_node_name", "service_name",
  "service_type", "service_args", "target_node", "param_name", "param_value",
  "attack_mode", "duration_seconds", "tf_parent_frame", "tf_child_frame",
]);

const metaOf = (m: string) => MODULE_CATALOG.find((x) => x.name === m);
const isTfPoison = (m: string) => m.includes("tf_poison");

/** Build a step params object from its editing state. */
function buildParams(s: StepState): Record<string, unknown> {
  if (s.advanced) return s.advancedText.trim() ? JSON.parse(s.advancedText) : {};
  const meta = metaOf(s.module);
  const out: Record<string, unknown> = {};
  const put = (k: string) => { const v = s.p[k]?.trim(); if (v) out[k] = v; };
  if (meta?.needsTopic) {
    const t = s.p.topic?.trim();
    if (t) out.topic = s.topicAuto ? `{auto:${t}}` : t;
    put("message_type");
    if (s.p.message_payload?.trim()) out.message_payload = JSON.parse(s.p.message_payload);
  }
  if (meta?.needsSpoof) put("spoof_node_name");
  if (meta?.needsService) {
    put("service_name"); put("service_type");
    if (s.p.service_args?.trim()) out.service_args = JSON.parse(s.p.service_args);
  }
  if (meta?.needsNodeTarget) put("target_node");
  if (meta?.needsParamSet) { put("param_name"); put("param_value"); }
  if (meta?.needsAttackMode) out.attack_mode = s.p.attack_mode || (s.module === "ros_nav_attack" ? "goal_flood" : "freeze");
  if (isTfPoison(s.module)) { put("tf_parent_frame"); put("tf_child_frame"); }
  if (s.p.duration_seconds?.trim()) out.duration_seconds = Number(s.p.duration_seconds);
  return out;
}

/** Rehydrate a step’s editing state from its saved definition. */
function paramsToState(module: string, params: Record<string, unknown>, condition?: string): StepState {
  const meta = metaOf(module);
  const extra = Object.keys(params).filter((k) => !KNOWN_KEYS.has(k));
  const base = { module, condition: condition || "always", advancedText: JSON.stringify(params, null, 2) };
  // Unknown module or non-renderable keys → advanced JSON mode.
  if (!meta || extra.length) return { ...NEW_STEP, ...base, advanced: true };
  const p: Record<string, string> = {};
  let topicAuto = false;
  for (const [k, v] of Object.entries(params)) {
    if (k === "topic" && typeof v === "string" && v.startsWith("{auto:") && v.endsWith("}")) {
      topicAuto = true; p.topic = v.slice(6, -1);
    } else if ((k === "message_payload" || k === "service_args") && typeof v === "object") {
      p[k] = JSON.stringify(v);
    } else { p[k] = String(v); }
  }
  return { ...base, p, topicAuto, advanced: false };
}

/** Step parameter fields, generated from the selected module.
 * Mirrors the audit launcher fields (same catalog flags),
 * without the recon dropdowns (there is no target while editing): the topic is resolved
 * at runtime via the `auto` toggle. Advanced JSON escape hatch for arbitrary values. */
function StepParamFields({
  step, onParam, onPatch,
}: { step: StepState; onParam: (k: string, v: string) => void; onPatch: (p: Partial<StepState>) => void }) {
  const { text } = useLanguage();
  const meta = metaOf(step.module);
  if (!step.module) return null;

  if (step.advanced) {
    return (
      <div className="space-y-1.5">
        <Textarea
          label={text.pbAdvancedParameters}
          value={step.advancedText}
          onChange={(e) => onPatch({ advancedText: e.target.value })}
          rows={3}
          placeholder='{"topic": "{auto:cmd_vel}", "message_type": "geometry_msgs/Twist"}'
        />
        {meta && (
          <button type="button" onClick={() => onPatch({ advanced: false })}
            className="text-[10px] text-brand-400 hover:underline">{text.pbBackToForm}</button>
        )}
      </div>
    );
  }

  const isNav = step.module === "ros_nav_attack";
  const modes = isNav ? NAV_MODES : CLOCK_MODES;
  const fields: ReactNode[] = [];

  if (meta?.needsTopic) {
    fields.push(
      <div key="topic" className="space-y-1.5">
        <Input label={text.pbTopic} value={step.p.topic || ""} onChange={(e) => onParam("topic", e.target.value)}
          placeholder={step.topicAuto ? "cmd_vel  (substring to match)" : "/cmd_vel"} />
        <Checkbox checked={step.topicAuto} onChange={(v) => onPatch({ topicAuto: v })}
          label={<span className="text-[11px] text-gray-400">{text.pbResolveTopic}</span>} />
        <Input label={text.pbMessageType} value={step.p.message_type || ""} onChange={(e) => onParam("message_type", e.target.value)}
          placeholder="geometry_msgs/Twist"
          hint={step.topicAuto ? text.pbTopicTypeOptional : undefined} />
        <Textarea label={text.pbPayloadOptional} value={step.p.message_payload || ""} onChange={(e) => onParam("message_payload", e.target.value)}
          rows={2} placeholder='{"linear": {"x": 0.5}}' />
      </div>
    );
  }
  if (meta?.needsSpoof) {
    fields.push(<Input key="spoof" label={text.pbNodeToImpersonate} value={step.p.spoof_node_name || ""}
      onChange={(e) => onParam("spoof_node_name", e.target.value)} placeholder="/robot_controller" />);
  }
  if (meta?.needsService) {
    fields.push(
      <div key="svc" className="space-y-1.5">
        <Input label={text.pbService} value={step.p.service_name || ""} onChange={(e) => onParam("service_name", e.target.value)} placeholder="/move_base/clear_costmaps" />
        <Input label={text.pbServiceType} value={step.p.service_type || ""} onChange={(e) => onParam("service_type", e.target.value)} placeholder="std_srvs/Empty" />
        <Textarea label={text.pbArgumentsOptional} value={step.p.service_args || ""} onChange={(e) => onParam("service_args", e.target.value)} rows={2} placeholder="{}" />
      </div>
    );
  }
  if (meta?.needsNodeTarget) {
    fields.push(<Input key="node" label={meta.nodeTargetOptional ? text.pbTargetNodeOptional : text.pbTargetNode}
      value={step.p.target_node || ""} onChange={(e) => onParam("target_node", e.target.value)} placeholder="/controller_server" />);
  }
  if (meta?.needsParamSet) {
    fields.push(
      <div key="ps" className="grid grid-cols-2 gap-2">
        <Input label={text.pbParameter} value={step.p.param_name || ""} onChange={(e) => onParam("param_name", e.target.value)} placeholder="max_vel_x" />
        <Input label={text.pbValue} value={step.p.param_value || ""} onChange={(e) => onParam("param_value", e.target.value)} placeholder="0.0" />
      </div>
    );
  }
  if (meta?.needsAttackMode) {
    fields.push(
      <Select key="mode" label={text.pbAttackMode} value={step.p.attack_mode || modes[0]} onChange={(e) => onParam("attack_mode", e.target.value)}>
        {modes.map((m) => <option key={m} value={m}>{m}</option>)}
      </Select>
    );
  }
  if (isTfPoison(step.module)) {
    fields.push(
      <div key="tf" className="grid grid-cols-2 gap-2">
        <Input label={text.pbParentFrame} value={step.p.tf_parent_frame || ""} onChange={(e) => onParam("tf_parent_frame", e.target.value)} placeholder="map" />
        <Input label={text.pbChildFrame} value={step.p.tf_child_frame || ""} onChange={(e) => onParam("tf_child_frame", e.target.value)} placeholder="odom" />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {fields.length ? fields : <p className="text-[11px] text-gray-500 italic">{text.pbModuleNoParameters}</p>}
      <Input label={text.pbDurationOptional} type="number" value={step.p.duration_seconds || ""}
        onChange={(e) => onParam("duration_seconds", e.target.value)} placeholder={text.pbModuleDefault} />
      <button type="button"
        onClick={() => {
          let txt = step.advancedText || "{}";
          try { txt = JSON.stringify(buildParams(step), null, 2); } catch { /* mantener */ }
          onPatch({ advanced: true, advancedText: txt });
        }}
        className="text-[10px] text-gray-500 hover:text-gray-300">{text.pbEditAdvancedJson}</button>
    </div>
  );
}

function PlaybookEditor({
  open, editId, onClose, onSaved,
}: { open: boolean; editId: string | null; onClose: () => void; onSaved: () => void }) {
  const { text } = useLanguage();
  const pushToast = useStore((s) => s.pushToast);
  const [name, setName] = useState("");
  const [rosVersion, setRosVersion] = useState<"1" | "2" | "any">("2");
  const [description, setDescription] = useState("");
  const [steps, setSteps] = useState<StepState[]>([{ ...NEW_STEP }]);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  // Load the definition when editing; reset when creating.
  useEffect(() => {
    if (!open) return;
    setError(null);
    setLoadFailed(false);
    if (editId) {
      let active = true;
      playbooksApi.def(editId).then((d) => {
        if (!active) return;
        setName(d.name);
        setRosVersion(d.ros_version);
        setDescription(d.description);
        const loaded = (d.steps.length ? d.steps : [{ module: "", params: {}, condition: "always" }])
          .map((s) => paramsToState(s.module, s.params ?? {}, s.condition ?? undefined));
        setSteps(loaded);
      }).catch(() => { if (active) setLoadFailed(true); });
      return () => { active = false; };
    } else {
      setName(""); setRosVersion("2"); setDescription("");
      setSteps([{ ...NEW_STEP }]);
    }
  }, [open, editId]);

  function setStep(i: number, patch: Partial<StepState>) {
    setSteps((prev) => prev.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  }
  function setStepParam(i: number, key: string, value: string) {
    setSteps((prev) => prev.map((s, j) => (j === i ? { ...s, p: { ...s.p, [key]: value } } : s)));
  }

  async function save() {
    setError(null);
    if (!name.trim()) { setError(text.pbNameRequired); return; }
    const parsed: PlaybookStepDef[] = [];
    for (const [i, s] of steps.entries()) {
      if (!s.module) { setError(interpolate(text.pbStepChooseModule, { step: String(i + 1) })); return; }
      let params: Record<string, unknown> = {};
      try { params = buildParams(s); }
      catch { setError(interpolate(text.pbStepInvalidJson, { step: String(i + 1) })); return; }
      parsed.push({ module: s.module, params, condition: s.condition.trim() || "always" });
    }
    setSaving(true);
    try {
      const body = { name: name.trim(), ros_version: rosVersion, description: description.trim(), steps: parsed };
      const res = editId ? await playbooksApi.update(editId, body) : await playbooksApi.create(body);
      pushToast({ message: editId ? text.pbUpdated : text.pbCreated, tone: "success" });
      const warn = (res as { _warning?: string })?._warning;
      if (warn) pushToast({ message: warn, tone: "info", timeout: 7000 });
      onSaved();
      onClose();
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setError(detail || text.pbSaveError);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editId ? text.pbEditTitle : text.pbNewTitle}
      size="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{text.cancel}</Button>
          <Button variant="primary" onClick={save} loading={saving}>{saving ? text.savingChanges : text.save}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label className="text-xs text-gray-400">{text.name}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-brand-500"
            />
          </div>
          <div>
            <label className="text-xs text-gray-400">{text.pbRosVersion}</label>
            <select
              value={rosVersion}
              onChange={(e) => setRosVersion(e.target.value as "1" | "2" | "any")}
              className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-brand-500"
            >
              <option value="2">ROS 2</option>
              <option value="1">ROS 1</option>
              <option value="any">{text.pbAnyVersion}</option>
            </select>
          </div>
        </div>
        <div>
          <label className="text-xs text-gray-400">{text.description}</label>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-brand-500"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs text-gray-400">{text.pbSteps}</label>
            <button
              onClick={() => setSteps((p) => [...p, { ...NEW_STEP }])}
              className="text-[11px] text-brand-400 hover:underline flex items-center gap-1"
            >
              <Plus size={11} /> {text.pbAddStep}
            </button>
          </div>
          <div className="space-y-2">
            {steps.map((s, i) => (
              <div key={i} className="border border-surface-700 rounded p-2 bg-surface-900/40 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-gray-500 w-4">{i + 1}.</span>
                  <select
                    value={s.module}
                    onChange={(e) => setStep(i, { ...NEW_STEP, module: e.target.value, condition: s.condition })}
                    className="flex-1 bg-surface-700 border border-surface-600 rounded px-2 py-1 text-xs font-mono focus:outline-none focus:border-brand-500"
                  >
                    <option value="">{text.pbModulePlaceholder}</option>
                    {MODULE_CATALOG.map((m) => (
                      <option key={m.name} value={m.name}>{m.name}</option>
                    ))}
                  </select>
                  {s.module && physRiskOf(s.module) >= 2 && (
                    <span
                      className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${PHYS_RISK_META[physRiskOf(s.module)].badge}`}
                      title={interpolate(text.pbRiskTitle, { risk: text[`riskLevelN${physRiskOf(s.module)}` as "riskLevelN0" | "riskLevelN1" | "riskLevelN2" | "riskLevelN3"] })}
                    >
                      {text[`riskShortN${physRiskOf(s.module)}` as "riskShortN0" | "riskShortN1" | "riskShortN2" | "riskShortN3"]}
                    </span>
                  )}
                  {steps.length > 1 && (
                    <button
                      onClick={() => setSteps((p) => p.filter((_, j) => j !== i))}
                      className="text-gray-500 hover:text-red-400"
                      title={text.pbRemoveStep}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
                <div className="pl-6 space-y-2">
                  <StepParamFields
                    step={s}
                    onParam={(k, v) => setStepParam(i, k, v)}
                    onPatch={(patch) => setStep(i, patch)}
                  />
                  <div>
                    <label className="text-xs text-gray-400">{text.pbCondition}</label>
                    <input
                      value={s.condition}
                      onChange={(e) => setStep(i, { condition: e.target.value })}
                      placeholder="always | if severity(ros2_recon) >= high"
                      className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1 text-[11px] font-mono focus:outline-none focus:border-brand-500"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <p className="text-[10px] text-gray-600 mt-1">
            {text.pbConditionHelp} <code>{"if severity(<module>) >= <level>"}</code>.
          </p>
        </div>

        {loadFailed && <p className="text-xs text-red-400">{text.pbLoadError}</p>}
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────

export default function PlaybooksPage() {
  const { text, language } = useLanguage();
  const navigate = useNavigate();
  const { data: targets = [] } = useTargets();
  const pushToast = useStore((s) => s.pushToast);

  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [runs, setRuns] = useState<PlaybookRun[]>([]);
  const [selectedPb, setSelectedPb] = useState<string>("");
  const [selectedTarget, setSelectedTarget] = useState<string>("");
  const [launching, setLaunching] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [pendingRiskyLaunch, setPendingRiskyLaunch] = useState(false);

  const refreshPlaybooks = () => playbooksApi.list().then(setPlaybooks).catch(() => {});
  useEffect(() => { refreshPlaybooks(); }, []);

  const refreshRuns = () => playbooksApi.runs().then(setRuns).catch(() => {});
  useEffect(() => { refreshRuns(); }, []);

  const anyRunning = useMemo(() => runs.some((r) => r.status === "running"), [runs]);
  useEffect(() => {
    if (!anyRunning) return;
    const id = setInterval(refreshRuns, 2000);
    return () => clearInterval(id);
  }, [anyRunning]);

  const pb = playbooks.find((p) => p.id === selectedPb);

  async function launch() {
    if (!selectedPb || !selectedTarget) return;
    // Same gate as AuditLauncher (Level ≥ 2), but applied to the full playbook
    // (not per step): the backend now requires confirm_risk=true if
    // a playbook step has physical risk ≥2 (previously, this chain
    // ran without any server-side warning, including the warning
    // already shown below in the UI).
    const maxRisk = pb?.steps.length ? Math.max(...pb.steps.map((m) => physRiskOf(m))) : 0;
    if (maxRisk >= 2 && !pendingRiskyLaunch) {
      setPendingRiskyLaunch(true);
      return;
    }
    setPendingRiskyLaunch(false);
    setLaunching(true);
    try {
      await playbooksApi.run(selectedPb, selectedTarget, maxRisk >= 2);
      pushToast({ message: text.pbLaunched, tone: "success" });
      refreshRuns();
    } catch {
      pushToast({ message: text.pbLaunchError, tone: "error" });
    } finally {
      setLaunching(false);
    }
  }

  async function doDelete() {
    if (!deleteId) return;
    try {
      await playbooksApi.remove(deleteId);
      if (selectedPb === deleteId) setSelectedPb("");
      pushToast({ message: text.pbDeleteSuccess, tone: "success" });
      refreshPlaybooks();
    } catch {
      pushToast({ message: text.pbDeleteError, tone: "error" });
    } finally {
      setDeleteId(null);
    }
  }

  return (
    <div className="grid lg:grid-cols-3 gap-4 h-full">
      <div className="lg:col-span-1 space-y-4">
        <Card>
          <div className="flex items-center justify-between mb-3">
            <h1 className="text-sm font-semibold text-gray-200 flex items-center gap-2">
              <ListChecks size={15} className="text-brand-400" /> Playbooks
            </h1>
            <button
              onClick={() => { setEditId(null); setEditorOpen(true); }}
              className="text-[11px] text-brand-400 hover:underline flex items-center gap-1"
            >
              <Plus size={12} /> {text.pbNew}
            </button>
          </div>
          <p className="text-[11px] text-gray-500 mb-3">
            {text.pbOverview}
          </p>

          <label className="text-xs text-gray-400">Playbook</label>
          <select
            value={selectedPb}
            onChange={(e) => setSelectedPb(e.target.value)}
            className="mt-1 mb-3 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm focus:outline-none focus:border-brand-500"
          >
            <option value="">{text.pbSelect}</option>
            <optgroup label={text.pbPredefined}>
              {playbooks.filter((p) => p.is_builtin).map((p) => (
                <option key={p.id} value={p.id}>{localizedPlaybookName(p.id, p.name, language)} (ROS {p.ros_version})</option>
              ))}
            </optgroup>
            {playbooks.some((p) => !p.is_builtin) && (
              <optgroup label={text.pbCustom}>
                {playbooks.filter((p) => !p.is_builtin).map((p) => (
                  <option key={p.id} value={p.id}>{p.name} (ROS {p.ros_version})</option>
                ))}
              </optgroup>
            )}
          </select>

          {pb && (
            <div className="mb-3 p-2 rounded bg-surface-900 border border-surface-700">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[11px] text-gray-400 leading-snug">{localizedPlaybookDescription(pb.id, pb.description, language)}</p>
                {!pb.is_builtin && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button onClick={() => { setEditId(pb.id); setEditorOpen(true); }} className="text-gray-500 hover:text-brand-400" title={text.edit}>
                      <Pencil size={12} />
                    </button>
                    <button onClick={() => setDeleteId(pb.id)} className="text-gray-500 hover:text-red-400" title={text.delete}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {pb.steps.map((m, i) => (
                  <span key={i} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-700 text-gray-400">
                    {i + 1}. {m}
                  </span>
                ))}
              </div>
            </div>
          )}

          <label className="text-xs text-gray-400">{text.pbTarget}</label>
          <select
            value={selectedTarget}
            onChange={(e) => setSelectedTarget(e.target.value)}
            className="mt-1 mb-3 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:border-brand-500"
          >
            <option value="">{text.pbSelect}</option>
            {targets.map((t: Target) => (
              <option key={t.id} value={t.id}>
                {t.ip} {t.ros_version && t.ros_version !== "unknown" ? `(ROS ${t.ros_version})` : ""}
              </option>
            ))}
          </select>

          {pb && selectedTarget && (() => {
            const t = targets.find((x: Target) => x.id === selectedTarget);
            const targetVersion = t?.ros_version;
            const mismatch = pb.ros_version !== "any" && targetVersion && targetVersion !== "unknown"
              && targetVersion !== pb.ros_version;
            return mismatch ? (
              <p className="text-[10px] text-yellow-500 mb-2">
                {interpolate(text.pbTargetMismatch, { playbookVersion: pb.ros_version, targetVersion })}
              </p>
            ) : null;
          })()}

          {pb && (() => {
            const maxRisk = pb.steps.length ? Math.max(...pb.steps.map((m) => physRiskOf(m))) : 0;
            if (maxRisk < 2) return null;
            const n3 = pb.steps.filter((m) => physRiskOf(m) >= 3);
            const n2 = pb.steps.filter((m) => physRiskOf(m) === 2);
            return (
              <p className="text-[10px] text-red-400 mb-2 leading-snug">
                {text.pbRiskNoStepConfirm}{" "}
                {n3.length > 0 && <> {interpolate(text.pbRiskN3, { count: String(n3.length) })}</>}
                {n3.length > 0 && n2.length > 0 && " ·"}
                {n2.length > 0 && <> {interpolate(text.pbRiskN2, { count: String(n2.length) })}</>}. {text.pbAuthorizedOnly}
              </p>
            );
          })()}

          <button
            onClick={launch}
            disabled={!selectedPb || !selectedTarget || launching}
            className="w-full flex items-center justify-center gap-2 text-sm bg-brand-700 hover:bg-brand-600 disabled:opacity-40 text-white px-3 py-2 rounded font-semibold"
          >
            <Play size={14} /> {launching ? text.loading : text.pbRun}
          </button>
        </Card>
      </div>

      <div className="lg:col-span-2 space-y-3 overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-200">{text.pbRuns}</h2>
          {anyRunning && <span className="text-xs text-yellow-400 animate-pulse">● {text.inProgress}</span>}
        </div>
        {runs.length === 0 && (
          <EmptyState
            icon={<ListChecks size={22} />}
            title={text.pbNoRuns}
            description={text.pbFirstRunHint}
          />
        )}
        {runs.map((r) => (
          <RunCard key={r.id} run={r} onOpenReport={(rid) => navigate(`/reports?report=${rid}`)} />
        ))}
      </div>

      <PlaybookEditor
        open={editorOpen}
        editId={editId}
        onClose={() => setEditorOpen(false)}
        onSaved={refreshPlaybooks}
      />
      <ConfirmModal
        open={!!deleteId}
        title={text.pbDeleteTitle}
        message={text.pbDeleteMessage}
        confirmText={text.pbDelete}
        destructive
        onConfirm={doDelete}
        onCancel={() => setDeleteId(null)}
      />
      <ConfirmModal
        open={pendingRiskyLaunch}
        title={text.pbRiskLaunchTitle}
        message={text.pbRiskLaunchMessage}
        confirmText={text.pbRunAnyway}
        destructive
        onConfirm={launch}
        onCancel={() => setPendingRiskyLaunch(false)}
      />
    </div>
  );
}
