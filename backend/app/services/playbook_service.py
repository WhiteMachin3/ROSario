"""Playbook orchestration: sequences of modules with conditions.

A playbook is a declarative JSON file (``app/playbooks/*.json``) containing a
list of steps; each step references a module, its params, and an execution
condition. The orchestrator runs in a **backend background thread** (not a
worker): it launches each step as a regular AuditSession—so it appears in
Reports/Activity and receives MITRE/CVSS/snapshots/suggestions—and waits for its
result before evaluating the next condition. It proposes an automated sequence,
but each step remains an individually auditable assessment.

Supported conditions:
  - omitted / ``"always"``: always run.
  - ``"if severity(<mod>) >= <level>"``: run only if a previous step for that
    module produced severity at or above the specified level.

Variables ``{auto:<substr>}`` in params resolve against the known target graph:
they are replaced with the first topic whose name contains <substr>. If no
match is found, the step is skipped because there is no target to assess.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional

from sqlalchemy.orm import joinedload

from app.database import SessionLocal
from app.models import Target
from app.models.audit import AuditSession
from app.models.playbook import PlaybookRun
from app.schemas.audit import AuditCreate

logger = logging.getLogger(__name__)

_PLAYBOOKS_DIR = Path(__file__).resolve().parent.parent / "playbooks"
_SEV_RANK = {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}

# AuditCreate fields that a step can set through playbook params.
_AUDIT_FIELDS = {
    "topic", "message_type", "message_payload", "service_name", "service_type",
    "service_args", "spoof_node_name", "target_node", "param_name", "param_value",
    "attack_mode", "tf_parent_frame", "tf_child_frame",
    "tf_offset_x", "tf_offset_y", "tf_yaw_deg", "duration_seconds",
}

# Maximum poll cycles per step (×2 s) before giving up: 10 minutes. Must cover
# the duration_seconds cap for a step (500 s, the same limit as AuditCreate)
# plus a margin. With the previous 320 s value, a step was still "running" when
# the orchestrator gave up and advanced anyway, breaking sequential execution
# and leaving `prior[module]` unset (so later step conditions evaluated false).
# 300 cycles = 600 s, aligned with stale_session_seconds; the background
# poller will have reaped a genuinely stuck step by then.
_POLL_CYCLES = 300
_POLL_INTERVAL = 2.0

# Maximum number of concurrent playbooks. Each run starts a thread and launches
# modules sequentially. Without a cap, N concurrent runs mean N threads and N
# in-flight modules, increasing peak memory (this pattern has caused OOM). The gate counts
# PlaybookRun in "running" state in the database: independent of the process (uvicorn runs
# across workers, so an in-memory semaphore would not cap the true total. This is a
# soft cap; a race may admit an extra run, but it prevents runaway concurrency.
_MAX_CONCURRENT_RUNS = 3


def list_playbooks(db=None) -> List[dict]:
    """Playbook catalog (file-based built-ins and database-backed user entries), with metadata."""
    out = []
    for pb in _load_builtins().values():
        out.append({
            "id": pb["id"], "name": pb["name"],
            "ros_version": pb.get("ros_version", "any"),
            "description": pb.get("description", ""),
            "steps": [s["module"] for s in pb.get("steps", [])],
            "is_builtin": True,
        })
    if db is not None:
        from app.models.playbook import Playbook
        for p in db.query(Playbook).order_by(Playbook.name).all():
            d = p.as_dict()
            out.append({
                "id": d["id"], "name": d["name"], "ros_version": d["ros_version"],
                "description": d["description"], "steps": [s["module"] for s in d["steps"]],
                "is_builtin": False,
            })
    return out


def get_playbook(playbook_id: str, db=None) -> Optional[dict]:
    """Resolve a playbook by ID: custom playbooks (DB) first, then built-ins."""
    if db is not None:
        from app.models.playbook import Playbook
        p = db.get(Playbook, playbook_id)
        if p is not None:
            return p.as_dict()
    return _load_builtins().get(playbook_id)


def _load_builtins() -> Dict[str, dict]:
    pbs: Dict[str, dict] = {}
    for f in sorted(_PLAYBOOKS_DIR.glob("*.json")):
        try:
            pb = json.loads(f.read_text())
            pbs[pb["id"]] = pb
        except (ValueError, KeyError) as e:
            logger.warning("Invalid playbook %s: %s", f.name, e)
    return pbs


# ── Validation / CRUD for user-defined playbooks ──────────────────────────────

def validate_steps(steps) -> str:
    """Validate the steps in a user-defined playbook. Returns an empty string if
    valid, or an error message. Checks modules against the catalog and validates
    condition syntax."""
    from app.services import module_catalog

    if not isinstance(steps, list) or not steps:
        return "A playbook must contain at least one step"
    catalog = module_catalog.get_catalog()
    for i, s in enumerate(steps):
        if not isinstance(s, dict) or not s.get("module"):
            return f"Step {i + 1}: module is missing"
        # If the catalog is loaded, require the module to exist.
        if catalog and s["module"] not in catalog:
            return f"Step {i + 1}: unknown module «{s['module']}»"
        if "params" in s and not isinstance(s["params"], dict):
            return f"Step {i + 1}: 'params' must be an object"
        cond = s.get("condition")
        if cond and cond.strip().lower() != "always" and not _COND_RE.search(cond):
            return f"Step {i + 1}: invalid condition «{cond}» (use 'always' or 'if severity(mod) >= level')"
    return ""


# ── Resolve conditions and auto variables ─────────────────────────────────────

_COND_RE = re.compile(r"if\s+severity\(\s*([\w]+)\s*\)\s*>=\s*([\w]+)", re.I)


def _eval_condition(cond: Optional[str], prior: Dict[str, str]) -> bool:
    if not cond or cond.strip().lower() == "always":
        return True
    m = _COND_RE.search(cond)
    if not m:
        return True  # Unknown condition → do not block
    module, level = m.group(1), m.group(2).lower()
    sev = prior.get(module)
    if sev is None:
        return False
    return _SEV_RANK.get(sev, 0) >= _SEV_RANK.get(level, 99)


def _find_topic(graph: dict, substr: str) -> Optional[dict]:
    for t in graph.get("topics") or []:
        if substr.lower() in (t.get("name") or "").lower():
            return t
    return None


def _resolve_value(v, graph: dict):
    """Resolve {auto:...} in a value, recursively traversing dictionaries and lists.

    Returns (resolved_value, skip). `skip=True` if any {auto:...} variable has
    no graph match (the step has no target to assess).
    """
    if isinstance(v, str) and v.startswith("{auto:") and v.endswith("}"):
        topic = _find_topic(graph, v[6:-1])
        if topic is None:
            return None, True
        return topic["name"], False
    if isinstance(v, dict):
        out = {}
        for k, val in v.items():
            rv, skip = _resolve_value(val, graph)
            if skip:
                return None, True
            out[k] = rv
        return out, False
    if isinstance(v, list):
        out = []
        for val in v:
            rv, skip = _resolve_value(val, graph)
            if skip:
                return None, True
            out.append(rv)
        return out, False
    return v, False


def _resolve_params(params: dict, graph: dict) -> tuple[dict, bool]:
    """Resolve {auto:...} against the graph, including nested params.

    If a {auto:...} variable has no match at any depth, skip the step. Also, if
    `topic` came from {auto:} and `message_type` is present, prefer the topic
    type from the graph.
    """
    out: dict = {}
    for k, v in params.items():
        rv, skip = _resolve_value(v, graph)
        if skip:
            return out, True
        out[k] = rv
    # message_type from the actual type of the auto-resolved topic.
    if (isinstance(params.get("topic"), str) and params["topic"].startswith("{auto:")
            and out.get("topic") and "message_type" in out):
        t = next((x for x in (graph.get("topics") or []) if x.get("name") == out["topic"]), None)
        if t and t.get("type") and t["type"] != "unknown":
            out["message_type"] = t["type"]
    return out, False


def create_playbook(db, data: dict) -> dict:
    """Create a custom playbook after validating its steps."""
    from app.models.playbook import Playbook

    err = validate_steps(data.get("steps"))
    if err:
        raise ValueError(err)
    p = Playbook(
        name=data["name"],
        ros_version=data.get("ros_version", "any"),
        description=data.get("description", ""),
        steps_json=json.dumps(data["steps"]),
    )
    db.add(p)
    db.commit()
    db.refresh(p)
    return p.as_dict()


def update_playbook(db, playbook_id: str, data: dict) -> dict:
    """Update a custom playbook. Built-in playbooks (from file) are not editable."""
    from app.models.playbook import Playbook

    p = db.get(Playbook, playbook_id)
    if p is None:
        raise LookupError("Playbook not found (built-in playbooks cannot be edited)")
    if "steps" in data:
        err = validate_steps(data["steps"])
        if err:
            raise ValueError(err)
        p.steps_json = json.dumps(data["steps"])
    if "name" in data:
        p.name = data["name"]
    if "ros_version" in data:
        p.ros_version = data["ros_version"]
    if "description" in data:
        p.description = data["description"]
    db.commit()
    db.refresh(p)
    return p.as_dict()


def delete_playbook(db, playbook_id: str) -> None:
    from app.models.playbook import Playbook

    p = db.get(Playbook, playbook_id)
    if p is None:
        raise LookupError("Playbook not found (built-in playbooks cannot be deleted)")
    db.delete(p)
    db.commit()


# ── Orquestador ────────────────────────────────────────────────────────────

def start_run(db, playbook_id: str, target_id: str, campaign_id: str, confirm_risk: bool = False) -> PlaybookRun:
    """Create a PlaybookRun and start the orchestrator thread. Return the initial run.

    If any step uses a physical-risk N≥2 module (it interferes with or could
    damage the robot; see `phys_risk`), require `confirm_risk=true` to launch the
    ENTIRE playbook. Previously, confirmation existed only in AuditLauncher, so
    a playbook calling `launch_audit` directly bypassed the warning—even for N3
    modules. Ask for confirmation once when launching the playbook, not at every
    step, because an automated sequence has no human clicking each one."""
    from app.services.phys_risk import phys_risk_of

    pb = get_playbook(playbook_id, db)
    if pb is None:
        raise ValueError(f"Unknown playbook: {playbook_id}")
    target = db.get(Target, target_id)
    if target is None:
        raise ValueError("Target not found")

    risky_steps = [s["module"] for s in pb.get("steps", []) if phys_risk_of(s["module"]) >= 2]
    if risky_steps and not confirm_risk:
        raise ValueError(
            "This playbook includes physical-risk module(s) N≥2 "
            f"({', '.join(sorted(set(risky_steps)))}) — explicit confirm_risk=true is required."
        )

    active = db.query(PlaybookRun).filter(PlaybookRun.status == "running").count()
    if active >= _MAX_CONCURRENT_RUNS:
        raise ValueError(
            f"Maximum of {_MAX_CONCURRENT_RUNS} playbooks running; wait for one to finish"
        )

    steps = [{"module": s["module"], "status": "pending", "session_id": None,
              "report_id": None, "severity": None, "summary": None} for s in pb["steps"]]
    run = PlaybookRun(
        playbook_id=playbook_id, name=pb["name"], target_id=target_id,
        campaign_id=campaign_id, status="running", steps_json=json.dumps(steps),
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    t = threading.Thread(target=_drive, args=(run.id, pb, target_id), daemon=True)
    t.start()
    return run


def _drive(run_id: str, pb: dict, target_id: str) -> None:
    """Orchestrator thread: run steps in order, polling each AuditSession until it is
    done or failed.

    Use **short** database sessions (one per operation, via `with SessionLocal()`);
    never hold a transaction open during polling sleeps. Keep `steps` state in
    memory and persist it after each change.
    """
    from app.services.audit_service import launch_audit, _poll_audit

    with SessionLocal() as db:
        run = db.get(PlaybookRun, run_id)
        if run is None:
            return
        steps = json.loads(run.steps_json)
    prior: Dict[str, str] = {}

    try:
        for i, step in enumerate(pb["steps"]):
            # Kill switch (POST /admin/abort-all): marks the run "failed" externally
            # the thread. The orchestrator has no other interruption point (it runs in
            # a background thread without a message queue), so checking status at the
            # beginning of each step is what prevents new modules from launching after
            # abort — does not interrupt a step already in progress. abort-all separately
            # revokes the associated Celery task, if there is one.
            with SessionLocal() as db:
                run = db.get(PlaybookRun, run_id)
                if run is None or run.status != "running":
                    logger.info("playbook run %s was aborted externally; stopping at step %d", run_id, i)
                    return

            with SessionLocal() as db:
                target = db.get(Target, target_id)
                graph = {}
                if target and target.graph_json:
                    try:
                        graph = json.loads(target.graph_json)
                    except (ValueError, TypeError):
                        graph = {}

            if not _eval_condition(step.get("condition"), prior):
                _set_step(run_id, steps, i, status="skipped")
                continue

            params, skip = _resolve_params(step.get("params", {}), graph)
            if skip:
                _set_step(run_id, steps, i, status="skipped", summary="no target in graph")
                continue

            kwargs = {k: v for k, v in params.items() if k in _AUDIT_FIELDS}
            try:
                with SessionLocal() as db:
                    # confirm_risk=True: N≥2 risk confirmation was already required
                    # ONCE when launching the full playbook (see start_run) — it does not
                    # make sense to ask for it again for every individual step in
                    # an automated chain with no human in the loop.
                    session = launch_audit(
                        db, AuditCreate(target_id=target_id, module_name=step["module"], confirm_risk=True, **kwargs)
                    )
                    sid = session.id
            except Exception as e:
                logger.warning("Playbook %s step %s (%s) did not launch: %s", run_id, i, step["module"], e)
                _set_step(run_id, steps, i, status="failed", summary=str(e)[:200])
                continue

            _set_step(run_id, steps, i, status="running", session_id=sid)

            status = "running"
            for _ in range(_POLL_CYCLES):
                time.sleep(_POLL_INTERVAL)
                with SessionLocal() as db:
                    sess = db.get(AuditSession, sid)
                    if sess is None:
                        break
                    try:
                        _poll_audit(db, sess)
                    except Exception as e:
                        logger.debug("poll playbook step error (ignored): %s", e)
                    status = sess.status
                if status in ("done", "failed"):
                    break

            sev = summary = report_id = None
            with SessionLocal() as db:
                sess = (
                    db.query(AuditSession)
                    .options(joinedload(AuditSession.report))
                    .filter(AuditSession.id == sid)
                    .first()
                )
                if sess and sess.report:
                    sev = sess.report.severity
                    summary = sess.report.summary
                    report_id = sess.report.id
            if sev:
                prior[step["module"]] = sev
            _set_step(run_id, steps, i, status=status, session_id=sid,
                      report_id=report_id, severity=sev, summary=summary)

        _mark_run(run_id, "done")
    except Exception as e:
        logger.exception("Playbook run %s failed: %s", run_id, e)
        _mark_run(run_id, "failed")


def _safe_commit(db, attempts: int = 5) -> None:
    """Commit with retries for transient 'database is locked'.

    The orchestrator runs in a background thread that writes to SQLite alongside
    state_poller and HTTP handlers. WAL + busy_timeout cover nearly all cases;
    this retry absorbs the residual spike without failing the playbook.
    """
    from sqlalchemy.exc import OperationalError

    for n in range(attempts):
        try:
            db.commit()
            return
        except OperationalError as e:
            db.rollback()
            if "locked" not in str(e).lower() or n == attempts - 1:
                raise
            time.sleep(0.5 * (n + 1))


def _set_step(run_id: str, steps: list, i: int, **fields) -> None:
    """Update step i in memory and persist steps_json in a short-lived session."""
    steps[i].update({k: v for k, v in fields.items() if v is not None or k == "status"})
    with SessionLocal() as db:
        run = db.get(PlaybookRun, run_id)
        if run:
            run.steps_json = json.dumps(steps)
            _safe_commit(db)


def _mark_run(run_id: str, status: str) -> None:
    """Set the final run state (done/failed) in a short-lived session."""
    with SessionLocal() as db:
        run = db.get(PlaybookRun, run_id)
        if run:
            run.status = status
            run.completed_at = datetime.now(timezone.utc)
            _safe_commit(db)
