"""
ros2_param_set: writes a parameter on a running ROS 2 node.

Unlike ROS 1 (global parameter server on the master), in ROS 2
parameters are per-node and modified through the service
`<node>/set_parameters`. Without DDS-Security (SROS2), any participant in the
domain can call this service: a persistent, silent attack vector.

Use the `ros2 param` CLI through a subprocess (as in ros2_param_dump) instead
of rclpy, for cross-version robustness and to avoid keeping an rclpy node
inside the worker lifecycle.
"""
from __future__ import annotations

import json
import os
import subprocess

from rosario_contracts import (
    AttackModule,
    AuditReportSchema,
    Finding,
    Severity,
    TargetParams,
    validate_ros_name,
)


def _run(cmd: list[str], env: dict, timeout: int = 15) -> tuple[int, str, str]:
    # Pass cmd as positional argv to bash (never interpolated into the command
    # string evaluated by the shell) — target_node/param_name were already validated with
    # validate_ros_name in validate_params before reaching this point (critical severity:
    # previously `' '.join(cmd)` allowed shell injection through those fields, without
    # quoting or validation).
    argv = ["bash", "-c", 'source /opt/ros/humble/setup.bash && exec "$@"', "_", *cmd]
    r = subprocess.run(
        argv,
        capture_output=True, text=True, timeout=timeout, env=env,
    )
    return r.returncode, r.stdout.strip(), r.stderr.strip()


class ROS2ParamSetModule(AttackModule):
    MODULE_NAME = "ros2_param_set"
    ROS_VERSION = "2"
    PHASE = "exploit"
    DEFAULT_DURATION = 5
    DESCRIPTION = (
        "Write a parameter on a running ROS 2 node via set_parameters, "
        "without authentication when SROS2 is absent. Persistent vector."
    )
    REQUIRED_PARAMS = ["target_node", "param_name", "param_value"]
    OPTIONAL_PARAMS: list[str] = []

    def validate_params(self, params: TargetParams) -> None:
        # target_node/param_name are validated with ROS_NAME_RE because they become
        # argv arguments to `ros2 param get/set` — without this, a value such as
        # "/x; touch /tmp/pwned #" was direct shell injection (both are
            # would be passed unquoted to `bash -c` in an interpolated string).
        validate_ros_name(params.target_node, "target_node")
        validate_ros_name(params.param_name, "param_name")
        if params.param_value is None:
            raise ValueError("Required parameter 'param_value'")

    def snapshot(self, params: TargetParams) -> dict | None:
        """Save the previous value (parsed from the format 'X value is: Y') for reverting."""
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}
        _, out, _ = _run(["ros2", "param", "get", params.target_node, params.param_name], env, timeout=8)
        raw = out.split("value is:")[-1].strip() if "value is:" in out else None
        return {"node": params.target_node, "param_name": params.param_name, "old_raw": raw}

    def revert(self, snapshot: dict, params: TargetParams) -> str:
        node = snapshot.get("node") or params.target_node
        pname = snapshot.get("param_name") or params.param_name
        old_raw = snapshot.get("old_raw")
        if not old_raw:
            return f"{node} {pname}: previous value unknown; cannot restore"
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}
        # old_raw comes from our own previous read (snapshot), not from
        # client input; pass it as argv, with no shell quoting required.
        _run(["ros2", "param", "set", node, pname, old_raw], env, timeout=10)
        return f"{node} {pname} restored to {old_raw}"

    def run(self, params: TargetParams) -> AuditReportSchema:
        env = {**os.environ, "ROS_DOMAIN_ID": str(int(params.ros_domain_id))}
        node = params.target_node
        pname = params.param_name
        value = params.param_value
        self.log.info(f"param_set on {node} (DOMAIN_ID={params.ros_domain_id})")

        # Previous value.
        _, old_out, _ = _run(["ros2", "param", "get", node, pname], env, timeout=8)
        old_repr = old_out or "<unavailable>"

        # Write. value is passed as positional argv (see _run) — no
        # shell quoting; it no longer goes through an interpolated shell.
        rc, set_out, set_err = _run(["ros2", "param", "set", node, pname, value], env, timeout=10)
        set_ok = rc == 0 and "Set parameter successful" in (set_out + set_err)
        self.log.info(f"set → rc={rc} out={set_out!r} err={set_err[:120]!r}")

        # Verification. `ros2 param get` formats the value ("Boolean value is: True",
        # "Double value is: 5.0"...), so compare loosely and
        # case-insensitively instead of requiring an exact match.
        _, read_out, _ = _run(["ros2", "param", "get", node, pname], env, timeout=8)
        confirmed = set_ok and read_out != "" and value.strip().lower() in read_out.lower()

        if confirmed:
            self.log.success(f"Verified: {node} {pname} = {read_out!r}")
        elif set_ok:
            self.log.warning(f"Set reported success, but the reread ({read_out!r}) does not match {value!r}")
        else:
            self.log.warning("set_parameters failed (node missing or read-only parameter?)")

        severity = Severity.HIGH if set_ok else Severity.MEDIUM
        finding = Finding(
            title=f"Parameter {node} {pname} modified without authentication" if set_ok
                  else f"Write attempt on {node} {pname} (unsuccessful)",
            description=(
                f"set_parameters was called on '{node}' to set '{pname}'={value!r} "
                f"without DDS credentials. " + (
                    "A subsequent read confirms the new value." if confirmed else
                    "The service reported success, but a reread did not confirm it." if set_ok else
                    "The service rejected the write (missing node, read-only parameter, or incompatible type)."
                )
            ),
            evidence=f"old={old_repr!r} | attempted={value!r} | readback={read_out!r} | set_ok={set_ok}",
            severity=severity,
            confidence="confirmed" if confirmed else "potential",
        )

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=severity,
            summary=f"param_set {node} {pname}: {old_repr!r} → {value!r} "
                    f"({'verified' if confirmed else 'unverified success' if set_ok else 'failed'}).",
            findings=[finding],
            raw_output=json.dumps(
                {"node": node, "param_name": pname, "old": old_repr, "attempted": value,
                 "readback": read_out, "set_ok": set_ok, "confirmed": confirmed},
                indent=2, ensure_ascii=False,
            ),
            # A completed CLI call is not a successful write. Keep the report
            # aligned with the user-visible summary and let the UI mark rejected
            # writes as failures instead of green DONE results.
            success=confirmed,
            error_message=(
                None if confirmed else
                f"The write was not confirmed for {node} {pname}: "
                f"{'the service accepted it, but the reread does not match' if set_ok else 'the node rejected the parameter'}"
            ),
        )
