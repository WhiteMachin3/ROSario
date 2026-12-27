"""Record, query and verify audit trail entries.

Each entry hash includes the previous hash, timestamp, action, resource,
status code and IP. Verification detects changes to entries in the linked
portion of the local log. An externally trusted timestamp would require
an independent service.
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.audit_trail import AuditTrail

# Record supported write requests. Read requests do not create entries.
_TRACKED_METHODS = {"POST", "PATCH", "DELETE"}


def should_record(method: str, status_code: int) -> bool:
    """Record supported write methods when the response status is 2xx."""
    return method.upper() in _TRACKED_METHODS and 200 <= status_code < 300


def _canonical(*, prev_hash: str | None, timestamp: datetime, action: str,
               resource: str, status_code: int, ip: str) -> str:
    """Build the stable representation used to hash an entry."""
    return "|".join([
        prev_hash or "",
        timestamp.isoformat(),
        action,
        resource,
        str(status_code),
        ip,
    ])


def _hash(canonical: str) -> str:
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _last_entry(db: Session) -> AuditTrail | None:
    """Read the head in verification order while holding the SQLite writer lock."""
    return (
        db.query(AuditTrail)
        .filter(AuditTrail.entry_hash.is_not(None))
        .order_by(AuditTrail.timestamp.desc(), AuditTrail.id.desc())
        .first()
    )


def record(db: Session, *, method: str, path: str, status_code: int, ip: str) -> None:
    """Append one entry using a dedicated session and a single transaction."""
    with db.begin():
        # A deferred transaction would let competing writers read the same head.
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        prev = _last_entry(db)
        ts = datetime.now(timezone.utc)
        if prev is not None and ts <= prev.timestamp:
            # Ties or clock corrections must not reorder the chain by random UUID.
            ts = prev.timestamp + timedelta(microseconds=1)
        prev_hash = prev.entry_hash if prev else None
        action = f"{method.upper()} {path}"
        entry_hash = _hash(_canonical(
            prev_hash=prev_hash, timestamp=ts, action=action,
            resource=path, status_code=status_code, ip=ip,
        ))
        entry = AuditTrail(
            action=action,
            resource=path,
            status_code=status_code,
            ip=ip,
            timestamp=ts,
            prev_hash=prev_hash,
            entry_hash=entry_hash,
        )
        db.add(entry)


def list_recent(db: Session, limit: int = 100) -> list[AuditTrail]:
    return (
        db.query(AuditTrail)
        .order_by(AuditTrail.timestamp.desc())
        .limit(limit)
        .all()
    )


def verify_chain(db: Session) -> tuple[bool, str | None]:
    """Recompute entry hashes and check their links in order.

    Return `(True, None)` for a valid chain or `(False, entry_id)` at the
    first mismatch. Skip legacy entries that have no entry hash.
    """
    # Stream scalar columns from one ordered cursor. Avoid retaining ORM
    # instances for the entire log and close the cursor on early mismatch.
    statement = (
        select(
            AuditTrail.id, AuditTrail.timestamp, AuditTrail.action, AuditTrail.resource,
            AuditTrail.status_code, AuditTrail.ip, AuditTrail.prev_hash, AuditTrail.entry_hash,
        )
        .where(AuditTrail.entry_hash.is_not(None))
        .order_by(AuditTrail.timestamp, AuditTrail.id)
        .execution_options(yield_per=512)
    )
    with db.execute(statement) as rows:
        return _verify_rows(rows)


def _verify_rows(rows) -> tuple[bool, str | None]:
    prev_hash: str | None = None
    started = False
    for entry_id, timestamp, action, resource, status, ip, link, digest in rows:
        expected = _hash(_canonical(
            prev_hash=link, timestamp=timestamp, action=action,
            resource=resource, status_code=status, ip=ip,
        ))
        if expected != digest or (started and link != prev_hash):
            return False, entry_id
        prev_hash = digest
        started = True
    return True, None
