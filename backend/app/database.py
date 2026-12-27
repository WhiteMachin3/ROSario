from contextlib import closing
from datetime import timezone

from sqlalchemy import create_engine, event, types
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.config import settings


class UTCDateTime(types.TypeDecorator):
    """DateTime values are always stored and returned in UTC.

    SQLite does not enforce time zones in DATETIME columns: it stores the value as-is
    and drops tzinfo when reading it back. All code writes timestamps with
    datetime.now(timezone.utc) or func.now() (UTC), so tagging the value as UTC
    when reading is sufficient. Otherwise, .isoformat() emits no offset suffix
    ("2026-07-20T07:57:29"), and the frontend (`new Date(iso)`) interprets it
    as the browser’s local time, making relative timestamps inconsistent across
    users’ time zones."""
    impl = types.DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is not None and value.tzinfo is not None:
            value = value.astimezone(timezone.utc).replace(tzinfo=None)
        return value

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value

engine = create_engine(
    settings.database_url,
    connect_args={"check_same_thread": False, "timeout": 15},  # SQLite
)


# WAL + busy_timeout support concurrent audits, scans, and topic streams.
if settings.database_url.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_conn, _):
        with closing(dbapi_conn.cursor()) as cur:
            cur.execute("PRAGMA foreign_keys=ON")
            cur.execute("PRAGMA journal_mode=WAL")
            cur.execute("PRAGMA busy_timeout=5000")
            cur.execute("PRAGMA synchronous=NORMAL")
            # Faster reads: 64 MB mmap + 20 MB page cache. SQLite maps the file and
            # avoids repeated kernel round trips for frequent SELECT queries.
            cur.execute("PRAGMA mmap_size=67108864")
            cur.execute("PRAGMA cache_size=-20000")
            cur.execute("PRAGMA temp_store=MEMORY")

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db():
    with SessionLocal() as db:
        yield db
