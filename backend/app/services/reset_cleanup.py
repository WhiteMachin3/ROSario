"""Retry only the artifacts inventoried by a committed administrative reset."""
from __future__ import annotations

from fnmatch import fnmatchcase
import hashlib
import logging
from pathlib import Path
import shutil
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.config import settings
from app.database import Base, SessionLocal
from app.redis_client import ACTIVITY_HISTORY_KEY, ACTIVITY_HISTORY_MAX, get_sync_redis

logger = logging.getLogger(__name__)

_REDIS_PATTERNS = {
    "broker": ("celery-task-meta-*",),
    "logs": ("rosario:logs:*:history", "rosario:taskid:*", "rosario:topic:ready:*"),
}


class ResetItem(Base):
    __tablename__ = "pending_reset_cleanup"

    id: Mapped[str] = mapped_column(primary_key=True, default=lambda: str(uuid4()))
    batch: Mapped[str] = mapped_column(index=True)
    kind: Mapped[str]
    name: Mapped[str]
    stamp: Mapped[str] = mapped_column(default="")


def _root(kind: str) -> Path:
    root = Path(settings.pcaps_dir if kind == "pcaps" else settings.bags_dir)
    if root.is_symlink() or root.resolve() == Path("/"):
        raise ValueError("Invalid recordings directory")
    return root


def _stamp(path: Path) -> str:
    info = path.lstat()
    return f"{info.st_ino}:{info.st_mtime_ns}"


def inventory(db: Session) -> str:
    """Stage exact names in the same SQL transaction as the reset."""
    batch = str(uuid4())
    for kind in ("pcaps", "bags"):
        root = _root(kind)
        try:
            root.stat()
        except FileNotFoundError:
            continue
        for path in root.iterdir():
            if kind == "pcaps" and not path.name.endswith(".pcap"):
                continue
            db.add(ResetItem(batch=batch, kind=kind, name=path.name, stamp=_stamp(path)))

    for role, patterns in _REDIS_PATTERNS.items():
        client = get_sync_redis(role)
        for pattern in patterns:
            for key in client.scan_iter(pattern):
                value = client.dump(key)
                if value is not None:
                    db.add(ResetItem(batch=batch, kind=role, name=key.decode(),
                                     stamp=hashlib.sha256(value).hexdigest()))
    # The activity list is shared across resets. Keep only a fingerprint of
    # its boundary so later events survive a delayed cleanup.
    head = get_sync_redis("logs").lindex(ACTIVITY_HISTORY_KEY, 0)
    if head is not None:
        db.add(ResetItem(batch=batch, kind="activity", name=ACTIVITY_HISTORY_KEY,
                         stamp=hashlib.sha256(head).hexdigest()))
    return batch


def _trim_activity(stamp: str) -> int:
    with get_sync_redis("logs").pipeline() as pipe:
        pipe.watch(ACTIVITY_HISTORY_KEY)
        entries = pipe.lrange(ACTIVITY_HISTORY_KEY, 0, ACTIVITY_HISTORY_MAX - 1)
        for i, entry in enumerate(entries):
            if hashlib.sha256(entry).hexdigest() == stamp:
                pipe.multi()
                if i:
                    pipe.ltrim(ACTIVITY_HISTORY_KEY, 0, i - 1)
                else:
                    pipe.delete(ACTIVITY_HISTORY_KEY)
                pipe.execute()
                return int(i == 0)
    return 0  # Boundary already expired or removed.


def _remove_recording(item: ResetItem) -> bool:
    if Path(item.name).name != item.name or item.name in ("", ".", ".."):
        raise ValueError("Invalid recording name")
    root = _root(item.kind)
    path = root / item.name
    # A partial rmtree changes the directory mtime. Resume only on the
    # quarantined directory, never on a new recording with the original name.
    staged = root / f".reset-{UUID(item.id)}"
    if not staged.exists():
        try:
            if _stamp(path) != item.stamp:
                return False
            if item.kind != "bags" or path.is_symlink() or not path.is_dir():
                path.unlink()
                return True
            path.rename(staged)
        except FileNotFoundError:
            return False
    shutil.rmtree(staged)
    return True


def _remove(item: ResetItem, counts: dict[str, int]) -> None:
    if item.kind in ("pcaps", "bags"):
        counts[item.kind + "_purged"] += int(_remove_recording(item))
        return
    if item.kind == "activity":
        counts["redis_keys_purged"] += _trim_activity(item.stamp)
        return
    if not any(fnmatchcase(item.name, pattern) for pattern in _REDIS_PATTERNS.get(item.kind, ())):
        raise ValueError("Unknown reset item")
    client = get_sync_redis(item.kind)
    with client.pipeline() as pipe:
        pipe.watch(item.name)
        value = pipe.dump(item.name)
        if value is None or hashlib.sha256(value).hexdigest() != item.stamp:
            return  # Do not remove a replacement created after the reset.
        if item.kind == "logs" and item.name.startswith("rosario:taskid:"):
            task_id = pipe.get(item.name)
            if task_id:
                from app.celery_app import celery_app
                celery_app.control.revoke(task_id.decode(), terminate=True, signal="SIGTERM")
                counts["revoked_tasks"] += 1
                client.publish(
                    "rosario:topic:" + item.name.rsplit(":", 1)[-1],
                    '{"_kind":"error","error":"Subscription closed after deleting execution data"}',
                )
        pipe.multi()
        pipe.delete(item.name)
        counts["redis_keys_purged"] += pipe.execute()[0]


def drain(batch: str | None = None, counts: dict[str, int] | None = None) -> bool:
    """Remove successful entries and retain failed entries for maintenance."""
    if counts is None:
        counts = {"revoked_tasks": 0}
    counts.update(pcaps_purged=0, bags_purged=0, redis_keys_purged=0)
    complete = True
    try:
        with SessionLocal() as db:
            query = select(ResetItem).order_by(ResetItem.id).limit(250)
            if batch is not None:
                query = query.where(ResetItem.batch == batch)
            last = None
            while True:
                page = query if last is None else query.where(ResetItem.id > last)
                items = db.scalars(page).all()
                if not items:
                    break
                last = items[-1].id
                for item in items:
                    try:
                        _remove(item, counts)
                    except Exception as exc:
                        logger.warning("Reset cleanup deferred for %s (%s)", item.kind, type(exc).__name__)
                        complete = False
                    else:
                        db.delete(item)
                db.commit()
    except Exception:
        logger.exception("Could not finalize reset cleanup")
        return False
    return complete
