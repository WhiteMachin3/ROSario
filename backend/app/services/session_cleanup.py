"""Transactional cleanup of artifacts after a session is deleted."""
import logging
from collections.abc import Iterator
from contextlib import ExitStack
from pathlib import Path
import shutil
from uuid import UUID

import redis
from sqlalchemy import insert
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.config import settings
from app.database import Base, SessionLocal
from app.services import findings_query

logger = logging.getLogger(__name__)
_BATCH_SIZE = 500


class PendingCleanup(Base):
    __tablename__ = "pending_session_cleanup"

    session_id: Mapped[str] = mapped_column(primary_key=True)


def schedule(db: Session, ids: list[str]) -> None:
    for start in range(0, len(ids), _BATCH_SIZE):
        batch = ids[start:start + _BATCH_SIZE]
        findings_query.delete_annotations_for_sessions(db, batch)
        db.execute(insert(PendingCleanup), [{"session_id": sid} for sid in batch])


def _remove_files(sid: str) -> None:
    if str(UUID(sid)) != sid:
        raise ValueError("Invalid session identifier")
    (Path(settings.pcaps_dir) / f"{sid}.pcap").unlink(missing_ok=True)
    bags = Path(settings.bags_dir)
    for suffix in (".bag", ".bag.tar.gz"):
        (bags / (sid + suffix)).unlink(missing_ok=True)
    folder = bags / sid
    if folder.is_dir():
        shutil.rmtree(folder)


def _pending_batches(ids: list[str] | None) -> Iterator[list[str]]:
    # No read transaction stays open during file or Redis operations.
    if ids is not None:
        for start in range(0, len(ids), _BATCH_SIZE):
            with SessionLocal() as db:
                rows = db.query(PendingCleanup.session_id).filter(
                    PendingCleanup.session_id.in_(ids[start:start + _BATCH_SIZE])
                ).all()
            if rows:
                yield [sid for sid, in rows]
        return

    last = None
    while True:
        with SessionLocal() as db:
            query = db.query(PendingCleanup.session_id)
            if last is not None:
                query = query.filter(PendingCleanup.session_id > last)
            rows = query.order_by(PendingCleanup.session_id).limit(_BATCH_SIZE).all()
        if not rows:
            return
        last = rows[-1][0]  # Failed items remain queued until the next pass.
        yield [sid for sid, in rows]


def drain(ids: list[str] | None = None) -> None:
    """Only process committed work. Maintenance retries unfinished rows."""
    try:
        with ExitStack() as stack:
            client = None
            for pending in _pending_batches(ids):
                done = []
                for sid in pending:
                    try:
                        _remove_files(sid)
                        done.append(sid)
                    except (OSError, ValueError):
                        logger.exception("Could not remove session files")
                if not done:
                    continue
                if client is None:
                    client = stack.enter_context(redis.from_url(
                        settings.redis_logs_url, socket_connect_timeout=1, socket_timeout=2
                    ))
                client.delete(*(f"rosario:logs:{sid}:history" for sid in done))
                with SessionLocal() as db:
                    db.query(PendingCleanup).filter(PendingCleanup.session_id.in_(done)).delete(
                        synchronize_session=False
                    )
                    db.commit()
    except Exception:
        logger.exception("Post-commit cleanup deferred until maintenance")
