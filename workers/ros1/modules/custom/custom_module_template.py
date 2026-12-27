"""Custom AttackModule plugin template.

Any `.py` file in this directory (`modules/custom/`) that defines an
`AttackModule` subclass with `MODULE_NAME` is registered in the worker catalog
at startup. No changes to `celery_worker.py` or `MODULE_REGISTRY` are needed.
See `rosario_contracts/plugin_loader.py` for loading details: files are imported
individually, without requiring `__init__.py`.

Rules:
  - A `MODULE_NAME` that conflicts with a core module is ignored; the worker
    still starts and logs a warning.
  - A plugin that fails to import (syntax error, broken import) is skipped with
    a warning; it does not stop the worker or other plugins from loading.
  - During local development, rebuilding the worker image is not required. Use
    `docker cp` to copy the file into the container and restart it, as with a
    quick core-module fix (see README development instructions).

This file is both documentation and a working plugin. It demonstrates a safe
recon module that resolves the target's reverse hostname, a minimal example of
what a custom module needs to implement."""
from __future__ import annotations

import json
import socket

from rosario_contracts import AttackModule, AuditReportSchema, Finding, Severity, TargetParams


class CustomExampleModule(AttackModule):
    # Unique name across the catalog (core + other plugins). If it collides
    # with a core module, this plugin is ignored during loading.
    MODULE_NAME = "custom_example_recon"
    ROS_VERSION = "any"        # "1" | "2" | "any" — "any" is registered in both workers
    REQUIRES_ROS = False       # Resolve the host reverse DNS; no ROS graph is needed.
    PHASE = "recon"
    DEFAULT_DURATION = 5
    DESCRIPTION = "Example plugin: resolves the target reverse hostname. Reference template, not an actual attack."
    REQUIRED_PARAMS: list[str] = []
    OPTIONAL_PARAMS: list[str] = []

    def validate_params(self, params: TargetParams) -> None:
        # Raising ValueError here is the only thing the backend validates BEFORE
        # dispatching to Celery (it becomes an explicit HTTP 422).
        pass

    def run(self, params: TargetParams) -> AuditReportSchema:
        self.log.info(f"Example plugin: resolving reverse hostname for {params.target_ip}")

        try:
            hostname, _, _ = socket.gethostbyaddr(params.target_ip)
        except Exception:
            hostname = None

        evidence = {"target_ip": params.target_ip, "hostname": hostname}

        if hostname:
            findings = [
                Finding(
                    title=f"Reverse hostname resolved: {hostname}",
                    description=f"Target {params.target_ip} resolves to '{hostname}' via reverse DNS.",
                    evidence=f"target_ip={params.target_ip}, hostname={hostname}",
                    severity=Severity.INFO,
                )
            ]
            summary = f"Reverse hostname: {hostname}"
        else:
            findings = [
                Finding(
                    title="No reverse hostname",
                    description=f"Target {params.target_ip} has no resolvable PTR record.",
                    evidence=f"target_ip={params.target_ip}",
                    severity=Severity.INFO,
                )
            ]
            summary = "No reverse hostname could be resolved."

        self.log.success(f"Example plugin complete: {summary}")

        return AuditReportSchema(
            session_id=params.audit_session_id,
            module_name=self.MODULE_NAME,
            severity=Severity.INFO,
            summary=summary,
            findings=findings,
            raw_output=json.dumps(evidence, indent=2),
            success=True,
        )
