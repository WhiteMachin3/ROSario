"""Database initialization and recovery for processes sharing a SQLite volume."""
from contextlib import contextmanager
import fcntl

from app.database import engine
from app.migrations import migrate


@contextmanager
def database_lifetime():
    """Only recover interrupted work when there are no other live API processes."""
    path = engine.url.database
    if not path or path == ":memory:":
        _initialize_database()
        yield
        return
    # Hold a shared lease through shutdown. Serialize arrivals separately so
    # converting an exclusive lease to shared cannot race another arrival.
    with open(f"{path}.live.lock", "a") as live:
        with open(f"{path}.startup.lock", "a") as startup:
            fcntl.flock(startup, fcntl.LOCK_EX)
            try:
                fcntl.flock(live, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                pass  # Another live process already initialized the shared database.
            else:
                _initialize_database()
            fcntl.flock(live, fcntl.LOCK_SH)
        yield


def _recover_interrupted(db):
    from datetime import datetime, timezone
    from app.models import AuditSession, BagJob, PlaybookRun, Scan

    now = datetime.now(timezone.utc)
    for model, state in ((PlaybookRun, "running"), (AuditSession, "pending"),
                         (Scan, "pending"), (BagJob, "pending")):
        db.query(model).filter_by(status=state).update(
            {"status": "failed", "completed_at": now}, synchronize_session=False
        )


def _initialize_database() -> None:
    migrate(engine)
    # Seed built-in payloads (idempotent by name + message_type + is_builtin=1)
    from app.payload_builtins import BUILTIN_PAYLOADS
    import uuid as _uuid_mod
    with engine.begin() as conn:
        from sqlalchemy import text
        for msg_type, name, desc, payload_json in BUILTIN_PAYLOADS:
            exists = conn.execute(text(
                "SELECT 1 FROM payload_library WHERE message_type=:t AND name=:n AND is_builtin=1"
            ), {"t": msg_type, "n": name}).fetchone()
            if not exists:
                conn.execute(text(
                    "INSERT INTO payload_library (id, message_type, name, description, payload_json, is_builtin, created_at) "
                    "VALUES (:id, :t, :n, :d, :p, 1, CURRENT_TIMESTAMP)"
                ), {"id": str(_uuid_mod.uuid4()), "t": msg_type, "n": name, "d": desc, "p": payload_json})

    # Auto-create the Default campaign and backfill orphaned scans/audits.
    # Run in a separate ORM session (not the migration connection).
    from app.database import SessionLocal
    from app.services import campaign_service, auth_service
    from app.models import Scan
    from app.models.audit import AuditSession
    with SessionLocal() as _db:
        # Auth: ensure the singleton config row exists, synchronizing the
        # hash with ADMIN_PASSWORD if the source remains "env". See
        # services/auth_service.get_or_init_auth_config.
        auth_service.get_or_init_auth_config(_db)
        default = campaign_service.get_or_create_default(_db)
        # Backfill: scans/audits without campaign_id are assigned to Default
        _db.query(Scan).filter(Scan.campaign_id.is_(None)).update(
            {"campaign_id": default.id}, synchronize_session=False
        )
        _db.query(AuditSession).filter(AuditSession.campaign_id.is_(None)).update(
            {"campaign_id": default.id}, synchronize_session=False
        )
        _recover_interrupted(_db)
        _db.commit()
