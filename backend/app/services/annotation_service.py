"""Atomic annotation writes within the caller's transaction."""
from sqlalchemy import func, select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from app.models.annotation import Annotation


def upsert(db: Session, finding_hash: str, *, status: str | None, note: str | None) -> Annotation:
    # None leaves a field untouched. An empty note explicitly clears it.
    changes = {}
    if status is not None:
        changes["status"] = status
    if note is not None:
        changes["note"] = note

    stmt = insert(Annotation).values(finding_hash=finding_hash, **changes)
    if changes:
        stmt = stmt.on_conflict_do_update(
            index_elements=[Annotation.finding_hash],
            set_={**changes, "updated_at": func.now()},
        )
    else:
        stmt = stmt.on_conflict_do_nothing(index_elements=[Annotation.finding_hash])
    db.execute(stmt)
    return db.scalars(
        select(Annotation).filter_by(finding_hash=finding_hash).execution_options(populate_existing=True)
    ).one()
