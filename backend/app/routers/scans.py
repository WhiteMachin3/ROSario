"""Network scan endpoints: launch a LAN scan, list/query
results, and enumerate available interfaces."""
import logging
from typing import List

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.celery_app import celery_app
from app.database import get_db
from app.rate_limit import limiter
from app.schemas import ScanCreate, ScanOut, ScanWithTargets
from app.models import PlaybookRun, Target
from app.services import session_cleanup
from app.services.scan_service import launch_scan, get_scan_or_404, get_all_scans

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/scans", tags=["scans"])


@router.get("/interfaces")
def list_interfaces():
    """Ask the worker (`network_mode: host`) for the host’s relevant network
    interfaces. Wait up to 5 seconds; on failure, return a minimal fallback so
    the frontend form is not blocked."""
    try:
        task = celery_app.send_task("tasks.scan.list_interfaces", queue="ros2")
        result = task.get(timeout=5)
        if result:
            return {"interfaces": result}
    except Exception as e:
        logger.warning("Could not list interfaces through worker (%s); using fallback", e)
    return {
        "interfaces": [
            {"name": "eth0", "ipv4": "", "cidr": "192.168.1.0/24", "is_default": True}
        ]
    }


@router.post("", response_model=ScanOut, status_code=202)
@limiter.limit("5/minute")
def create_scan(request: Request, response: Response, body: ScanCreate, db: Session = Depends(get_db)):
    return launch_scan(db, body)


@router.get("", response_model=List[ScanOut])
def list_scans(db: Session = Depends(get_db)):
    return get_all_scans(db)


@router.get("/{scan_id}", response_model=ScanWithTargets)
def get_scan(scan_id: str, db: Session = Depends(get_db)):
    return get_scan_or_404(db, scan_id)


@router.delete("/{scan_id}", status_code=204)
def delete_scan(scan_id: str, db: Session = Depends(get_db)):
    scan = get_scan_or_404(db, scan_id)
    task_id = scan.celery_task_id if scan.status == "running" else None
    audit_ids = [s.id for t in scan.targets for s in t.audits]
    target_ids = db.query(Target.id).filter(Target.scan_id == scan.id)
    db.query(PlaybookRun).filter(PlaybookRun.target_id.in_(target_ids)).delete(
        synchronize_session=False
    )
    session_cleanup.schedule(db, audit_ids)
    db.delete(scan)
    db.commit()
    if task_id:
        try:
            celery_app.control.revoke(task_id, terminate=True)
        except Exception as e:
            logger.warning("Could not revoke scan %s: %s", task_id, e)
    session_cleanup.drain(audit_ids)
