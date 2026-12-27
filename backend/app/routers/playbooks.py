"""Playbook endpoints: catalog of predefined sequences, launch against a target,
and query progress by step."""
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.playbook import PlaybookRun
from app.rate_limit import limiter
from app.services import campaign_service, playbook_service

router = APIRouter(prefix="/api/v1/playbooks", tags=["playbooks"])


class PlaybookRunCreate(BaseModel):
    playbook_id: str
    target_id: str
    # Required if the playbook includes a module with physical risk N≥2 (see
    # playbook_service.start_run) — same gate as confirm_risk in AuditCreate.
    confirm_risk: bool = False


class PlaybookStep(BaseModel):
    module: str
    params: Dict[str, Any] = {}
    condition: Optional[str] = None


class PlaybookWrite(BaseModel):
    name: str
    ros_version: str = "any"
    description: str = ""
    steps: List[PlaybookStep]


class PlaybookPatch(BaseModel):
    name: Optional[str] = None
    ros_version: Optional[str] = None
    description: Optional[str] = None
    steps: Optional[List[PlaybookStep]] = None


class PlaybookRunOut(BaseModel):
    id: str
    playbook_id: str
    name: str
    target_id: str
    status: str
    steps: List[dict]
    created_at: datetime
    completed_at: Optional[datetime]

    model_config = {"from_attributes": True}


@router.get("")
def list_playbooks(db: Session = Depends(get_db)):
    """Playbook catalog: built-ins (is_builtin) and user-defined entries."""
    return playbook_service.list_playbooks(db)


@router.get("/defs/{playbook_id}")
def get_playbook_def(playbook_id: str, db: Session = Depends(get_db)):
    """Full playbook definition (steps with params and condition) for the editor.
    Resolves user-defined entries from the database and built-ins from files."""
    pb = playbook_service.get_playbook(playbook_id, db)
    if pb is None:
        raise HTTPException(status_code=404, detail="Playbook no encontrado")
    return pb


_DEFERRED_MSG = (
    "Module validation was deferred because the worker catalog was not loaded; "
    "modules will be checked when the playbook runs."
)


def _with_validation_warning(result: dict) -> dict:
    """Add `_warning` if the catalog was empty during validation. Module existence
    validation was deferred (fail-soft), so the caller should be notified."""
    from app.services import module_catalog
    if not module_catalog.get_catalog():
        result["_warning"] = _DEFERRED_MSG
    return result


@router.post("", status_code=201)
def create_playbook(body: PlaybookWrite, db: Session = Depends(get_db)):
    """Create a custom playbook."""
    try:
        return _with_validation_warning(playbook_service.create_playbook(db, body.model_dump()))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.patch("/{playbook_id}")
def update_playbook(playbook_id: str, body: PlaybookPatch, db: Session = Depends(get_db)):
    """Edit a custom playbook (built-in playbooks cannot be edited)."""
    try:
        return _with_validation_warning(
            playbook_service.update_playbook(db, playbook_id, body.model_dump(exclude_none=True))
        )
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@router.delete("/{playbook_id}", status_code=204)
def delete_playbook(playbook_id: str, db: Session = Depends(get_db)):
    """Delete a custom playbook (built-in playbooks cannot be deleted)."""
    try:
        playbook_service.delete_playbook(db, playbook_id)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/run", response_model=PlaybookRunOut, status_code=202)
@limiter.limit("3/minute")
def run_playbook(request: Request, response: Response, body: PlaybookRunCreate, db: Session = Depends(get_db)):
    """Launch a playbook against a target in the active campaign.

    Own rate limit (3/min): launches a full sequence of offensive modules (possibly
    against physical hardware) without going through `/audits`, so that endpoint
    rate limit did not apply despite this being more intensive than one audit."""
    active = campaign_service.get_active(db)
    try:
        run = playbook_service.start_run(db, body.playbook_id, body.target_id, active.id, confirm_risk=body.confirm_risk)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return run


@router.get("/runs", response_model=List[PlaybookRunOut])
def list_runs(db: Session = Depends(get_db)):
    """Playbook runs in the active campaign (newest first)."""
    active = campaign_service.get_active(db)
    return (
        db.query(PlaybookRun)
        .filter(PlaybookRun.campaign_id == active.id)
        .order_by(PlaybookRun.created_at.desc())
        .all()
    )


@router.get("/runs/{run_id}", response_model=PlaybookRunOut)
def get_run(run_id: str, db: Session = Depends(get_db)):
    run = db.get(PlaybookRun, run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Ejecución no encontrada")
    return run
