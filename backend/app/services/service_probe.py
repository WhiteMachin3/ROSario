"""On-demand probe for a specific ROS service (last data seen for
services). Checks EXISTENCE (lookupService in ROS 1 / `ros2 service
type` in ROS 2) and never invokes the service, avoiding real side effects
(e.g. an e-stop or clear_costmaps service).

There is no dedicated services table: `last_seen_at` is an extra field within
each `Target.graph_json.services` entry (the same blob written by
recon; see `audit_service._finalize_recon_graph` for the passive side).
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.celery_app import celery_app
from app.models.scan import Target


def probe_service(db: Session, target: Target, service_name: str) -> dict:
    ros_version = target.ros_version if target.ros_version in ("1", "2") else None
    if ros_version == "1":
        if not target.master_uri:
            raise HTTPException(status_code=400, detail="Target sin master_uri (relanza recon)")
        task = celery_app.send_task(
            "tasks.ros1.probe_service", args=[target.master_uri, service_name], queue="ros1"
        )
    elif ros_version == "2":
        task = celery_app.send_task(
            "tasks.ros2.probe_service", args=[target.ros_domain_id or 0, service_name], queue="ros2"
        )
    else:
        raise HTTPException(status_code=400, detail="Versión ROS del target desconocida (relanza recon)")

    try:
        result = task.get(timeout=10)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"El worker no respondió a tiempo: {e}")

    now = datetime.now(timezone.utc)
    if result.get("exists"):
        graph = json.loads(target.graph_json) if target.graph_json else {}
        services = graph.setdefault("services", [])
        for svc in services:
            if isinstance(svc, dict) and svc.get("name") == service_name:
                svc["last_seen_at"] = now.isoformat()
                break
        else:
            services.append({"name": service_name, "type": "", "providers": [], "last_seen_at": now.isoformat()})
        target.graph_json = json.dumps(graph)
        db.commit()

    result["checked_at"] = now.isoformat()
    return result
