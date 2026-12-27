"""Endpoints for user-uploaded rosbags: upload to a shared volume, offline
analysis, and playback on the network. Each operation creates a BagJob run by a
worker; the result is polled from Celery when the job is queried."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import tarfile
import uuid
from pathlib import Path
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.celery_app import celery_app
from app.config import settings
from app.database import get_db
from app.models.bag import BagJob
from app.models.scan import Target

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/bags", tags=["bags"])

# Extension → (kind, ros_version). .bag = ROS 1 (rosbag), .db3 = ROS 2 (rosbag2
# standalone SQLite), .bag.tar.gz = archive produced by ros2_bag_steal during exfiltration
# (metadata.yaml + N×.db3 files) — downloading it from Reports and uploading it
# here must work just like a standalone .db3 (regression coverage).
_KINDS = {
    ".bag": ("bag", "1"),
    ".db3": ("db3", "2"),
    ".bag.tar.gz": ("bag_tar_gz", "2"),
    # Internal suffix for a rosbag2 split across multiple .db3 segments.
    ".rosbag2": ("db3", "2"),
}
_MAX_ROS2_BAG_SEGMENTS = 128
_MAX_ROS2_ARCHIVE_MEMBERS = 256
_UPLOAD_LOCK = asyncio.Lock()

# Minimum free space required before accepting an upload. The size cap in
# bags.py prevents an oversized individual file, but multiple uploads could
# still fill the disk between periodic sweep cycles.
# (hourly). Proactive guard: reject BEFORE writing if there is not enough room,
# instead of failing mid-stream when the disk is full.
_MIN_FREE_BYTES_FOR_UPLOAD = 1024 * 1024 * 1024  # 1 GiB


def _ext(name: str) -> str:
    n = name.lower()
    for ext in _KINDS:
        if n.endswith(ext):
            return ext
    return ""


class AnalyzeBody(BaseModel):
    filename: str
    original_name: str = ""


class PlaybackBody(BaseModel):
    filename: str
    original_name: str = ""
    speed: float = Field(default=1.0, gt=0, le=100, allow_inf_nan=False)
    loop: bool = False
    duration_seconds: int = Field(default=60, ge=1, le=3600)
    ros_domain_id: int = Field(default=0, ge=0, le=232)
    # ROS 1 has no concept of a "domain" — it needs an actual rosmaster to
    # publish to. Without this, `playback` did not set ROS_MASTER_URI, and the worker
    # hung indefinitely in rospy.init_node() without publishing anything.
    # Required only when the uploaded bag is ROS 1 (see
    # `_launch`/`playback_bag`); ignorado en ROS 2.
    target_id: Optional[str] = None


class BagJobOut(BaseModel):
    id: str
    original_name: str
    kind: str
    ros_version: str
    mode: str
    status: str
    result: Optional[dict] = None
    error_message: Optional[str] = None
    created_at: datetime
    completed_at: Optional[datetime]

    model_config = {"from_attributes": True}


@router.post("/upload")
async def upload_bag(file: UploadFile = File(...)):
    """Save the upload outside the event loop and serialize disk usage."""
    async with _UPLOAD_LOCK:
        return await run_in_threadpool(_store_uploaded_bag, file.file, file.filename or "")


def _validated_segments(tar: tarfile.TarFile, max_bytes: int) -> list[tarfile.TarInfo]:
    members = []
    archive_members = 0
    for member in tar:
        archive_members += 1
        if archive_members > _MAX_ROS2_ARCHIVE_MEMBERS:
            raise HTTPException(
                status_code=413,
                detail=f"Archive exceeds the {_MAX_ROS2_ARCHIVE_MEMBERS}-entry limit",
            )
        if member.isfile() and member.name.lower().endswith(".db3"):
            members.append(member)
            if len(members) > _MAX_ROS2_BAG_SEGMENTS:
                raise HTTPException(
                    status_code=413,
                    detail=f"rosbag2 exceeds the {_MAX_ROS2_BAG_SEGMENTS}-segment limit",
                )
    members.sort(key=lambda m: m.name)
    if not members:
        raise HTTPException(status_code=400, detail="El .bag.tar.gz no contiene ningún .db3")
    # Apply the limit to the expanded archive as a whole, not to each .db3;
    # many small segments must not be able to fill the volume.
    if sum(member.size for member in members) > max_bytes:
        raise HTTPException(status_code=413, detail="El .db3 descomprimido supera el límite de subida")
    return members


def _check_upload_space(ext: str) -> None:
    # Compressed archives need space for both the upload and its expanded contents.
    free = shutil.disk_usage(settings.bags_input_dir).free
    required_free = settings.bag_upload_max_bytes + _MIN_FREE_BYTES_FOR_UPLOAD
    if ext == ".bag.tar.gz":
        required_free += settings.bag_upload_max_bytes
    if free < required_free:
        raise HTTPException(
            status_code=507,
            detail=(
                f"Insufficient disk space to accept the upload "
                f"({free // (1024*1024)} MB free). Free up space or wait for the "
                f"retention sweep and try again."
            ),
        )


def _write_upload(uploaded_file, dest: str) -> int:
    size = 0
    max_bytes = settings.bag_upload_max_bytes
    try:
        with open(dest, "wb") as out:
            # Read at most one byte past the cap; abort as soon as the limit is exceeded.
            while chunk := uploaded_file.read(min(1024 * 1024, max_bytes - size + 1)):
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(status_code=413, detail="Fichero demasiado grande")
                out.write(chunk)
    except Exception:
        # A read/write failure (including a full volume) must not leave a
        # partial file that consumes space or looks like a valid upload.
        try:
            os.remove(dest)
        except FileNotFoundError:
            pass
        raise
    return size


def _unpack_upload(dest: str) -> tuple[str, int]:
    max_bytes = settings.bag_upload_max_bytes
    db3_stored = f"{uuid.uuid4()}.db3"
    db3_dest = os.path.join(settings.bags_input_dir, db3_stored)
    bag_dir = os.path.join(settings.bags_input_dir, f"{uuid.uuid4()}.rosbag2")
    try:
        with tarfile.open(dest) as tar:
            members = _validated_segments(tar, max_bytes)
            # A single segment keeps the existing .db3 format. Multiple segments are
            # stored in a private directory; the worker plays them back and
            # analyzes them as an ordered message sequence.
            if len(members) > 1:
                os.makedirs(bag_dir)
            expanded_total = 0
            for index, member in enumerate(members):
                src = tar.extractfile(member)
                if src is None:
                    raise HTTPException(status_code=400, detail="No se pudo extraer el .db3 del .bag.tar.gz")
                output_path = (
                    os.path.join(bag_dir, f"segment_{index:05d}.db3")
                    if len(members) > 1 else db3_dest
                )
                with src, open(output_path, "wb") as out:
                    while chunk := src.read(min(1024 * 1024, max_bytes - expanded_total + 1)):
                        expanded_total += len(chunk)
                        if expanded_total > max_bytes:
                            raise HTTPException(status_code=413, detail="El rosbag2 descomprimido supera el límite de subida")
                        out.write(chunk)
    except Exception as exc:
        Path(db3_dest).unlink(missing_ok=True)
        if os.path.isdir(bag_dir):
            shutil.rmtree(bag_dir)
        if isinstance(exc, (tarfile.TarError, EOFError)):
            raise HTTPException(status_code=400, detail="No se pudo leer el .bag.tar.gz (archivo corrupto)") from exc
        raise
    finally:
        os.remove(dest)
    if len(members) > 1:
        return os.path.basename(bag_dir), expanded_total
    return db3_stored, os.path.getsize(db3_dest)


def _store_uploaded_bag(uploaded_file, original_name: str):
    """Upload a rosbag (.bag for ROS 1 / .db3 for ROS 2) to the shared volume. Returns
    the stored name and kind; it does not start a job yet."""
    ext = _ext(original_name)
    if not ext:
        raise HTTPException(status_code=400, detail="Formato no soportado (usa .bag, .db3 o .bag.tar.gz)")
    os.makedirs(settings.bags_input_dir, exist_ok=True)

    _check_upload_space(ext)
    upload_ext = ".tmp.tar.gz" if ext == ".bag.tar.gz" else ext
    stored = f"{uuid.uuid4()}{upload_ext}"
    dest = os.path.join(settings.bags_input_dir, stored)
    size = _write_upload(uploaded_file, dest)
    kind, ros_version = _KINDS[ext]

    if ext == ".bag.tar.gz":
        stored, size = _unpack_upload(dest)
        kind, ros_version = _KINDS[".db3"]

    return {"filename": stored, "original_name": original_name, "kind": kind,
            "ros_version": ros_version, "size": size}


def _resolve(filename: str) -> tuple[str, str, str]:
    """Validate the stored filename and return (path, kind, ros_version)."""
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="filename inválido")
    ext = _ext(filename)
    if not ext:
        raise HTTPException(status_code=400, detail="Formato no soportado")
    path = os.path.join(settings.bags_input_dir, filename)
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Fichero no encontrado (vuelve a subirlo)")
    kind, ros_version = _KINDS[ext]
    return path, kind, ros_version


def _launch(db: Session, body, mode: str, params: dict) -> BagJob:
    path, kind, ros_version = _resolve(body.filename)
    job = BagJob(
        filename=body.filename, original_name=body.original_name or body.filename,
        kind=kind, ros_version=ros_version, mode=mode, status="pending",
        params_json=json.dumps(params),
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    task_name = f"tasks.ros{ros_version}.{mode}_bag"
    args = [job.id, path] if mode == "analyze" else [job.id, path, params]
    try:
        task = celery_app.send_task(task_name, args=args, queue=f"ros{ros_version}")
    except Exception as e:
        # Without this, a down broker would leave the job "pending" forever; nothing
        # touches it again (pollers and the admin reaper filter by
        # status="running").
        job.status = "failed"
        job.completed_at = datetime.now(timezone.utc)
        db.commit()
        logger.error("send_task failed to launch bag job %s (%s): %s", job.id, mode, e)
        raise HTTPException(status_code=502, detail=f"No se pudo despachar la tarea: {e}") from e
    job.celery_task_id = task.id
    job.status = "running"
    db.commit()
    db.refresh(job)
    return job


@router.post("/analyze", response_model=BagJobOut, status_code=202)
def analyze_bag(body: AnalyzeBody, db: Session = Depends(get_db)):
    """Offline bag analysis."""
    return _launch(db, body, "analyze", {})


@router.post("/playback", response_model=BagJobOut, status_code=202)
def playback_bag(body: PlaybackBody, db: Session = Depends(get_db)):
    """Play back the bag on the network as a fake robot."""
    params = {"speed": body.speed, "loop": body.loop,
              "duration_seconds": body.duration_seconds, "ros_domain_id": body.ros_domain_id}

    # ROS 1 needs to know WHICH rosmaster to publish to; resolve it here (not in the
    # worker) so a clear 400 can be returned if it is missing, as with other
    # endpoints that depend on a target (see audit_service.launch_audit).
    _, _, ros_version = _resolve(body.filename)
    if ros_version == "1":
        if not body.target_id:
            raise HTTPException(status_code=400, detail="target_id requerido para playback de un bag ROS 1")
        target = db.get(Target, body.target_id)
        if not target:
            raise HTTPException(status_code=404, detail="Target no encontrado")
        params["target_ip"] = target.ip
        params["master_uri"] = target.master_uri or f"http://{target.ip}:11311"

    return _launch(db, body, "playback", params)


def _poll(db: Session, job: BagJob) -> None:
    """If the job is in progress, collect the Celery result when it is ready.

    Also mark orphaned jobs as `failed` if they have been `running` beyond the
    threshold (worker crash, broker reset, or lost task), matching stale audit
    and scan detection. The threshold is the base stale timeout plus playback
    duration so a long playback is not treated as stuck.
    """
    if job.status != "running" or not job.celery_task_id:
        return
    res = celery_app.AsyncResult(job.celery_task_id)
    if res.ready():
        job.completed_at = datetime.now(timezone.utc)
        if res.successful():
            job.status = "done"
            job.result_json = json.dumps(res.result or {})
        else:
            job.status = "failed"
            job.error_message = str(res.result)[:500]
        db.commit()
        return
    # Not ready: check timeout. PENDING/RECEIVED (queued, not consuming a worker)
    # receive a longer grace period; others are timed from created_at + expected duration.
    created = job.created_at
    if created is None:
        return
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    age = (datetime.now(timezone.utc) - created).total_seconds()
    extra = int(job.params.get("duration_seconds") or 0) if job.mode == "playback" else 0
    threshold = settings.stale_session_seconds + extra
    if str(res.state) in ("PENDING", "RECEIVED"):
        threshold *= 4
    if age > threshold:
        try:
            celery_app.control.revoke(job.celery_task_id, terminate=True)
        except Exception:
            logger.warning("Timeout cancellation unconfirmed for job %s", job.id, exc_info=True)
        job.status = "failed"
        job.completed_at = datetime.now(timezone.utc)
        job.error_message = f"Job marked failed after timeout (age={age:.0f}s > {threshold}s)"
        db.commit()


@router.get("/jobs", response_model=List[BagJobOut])
def list_jobs(db: Session = Depends(get_db)):
    jobs = db.query(BagJob).order_by(BagJob.created_at.desc()).limit(50).all()
    for j in jobs:
        _poll(db, j)
    return jobs


@router.get("/jobs/{job_id}", response_model=BagJobOut)
def get_job(job_id: str, db: Session = Depends(get_db)):
    job = db.get(BagJob, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job no encontrado")
    _poll(db, job)
    db.refresh(job)
    return job
