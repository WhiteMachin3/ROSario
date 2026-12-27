"""Versioned SQLite schema. Never start the API with a partial migration."""
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from app.database import Base
from app.schema_version import SCHEMA_VERSION
import app.models  # noqa: F401 - register all mapped tables
import app.services.session_cleanup  # noqa: F401 - register deferred cleanup

from app.services.reset_cleanup import ResetItem


def _add_column(conn, table, col, typedef):
    if col not in {item["name"] for item in inspect(conn).get_columns(table)}:
        conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {col} {typedef}")


def _upgrade_v1(conn):
    Base.metadata.create_all(bind=conn)
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_scans_status ON scans (status)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_sessions_status ON audit_sessions (status)"))
    for col, typedef in [
        ("os_info",       "TEXT"),
        ("services_json", "TEXT"),
        ("web_info",      "TEXT"),
        ("extra_info",    "TEXT"),
    ]:
        _add_column(conn, "targets", col, typedef)
    # Liveness: when the target was last seen and whether that check found it
    # reachable. Previously, there was no way to tell if a target was active.
    _add_column(conn, "targets", "last_seen_at", "DATETIME")
    _add_column(conn, "targets", "last_reachable", "BOOLEAN")
    # Watch mode: optional periodic extension of the on-demand liveness checks
    # above; see app/services/watch_service.py.
    _add_column(conn, "targets", "watch_enabled", "BOOLEAN DEFAULT 0")
    # campaign_id column in scans and audit_sessions (idempotent)
    for table in ("scans", "audit_sessions"):
        _add_column(conn, table, "campaign_id", "TEXT REFERENCES campaigns(id)")
    # started_at: records the actual execution start time for a session,
    # to avoid marking tasks that are only waiting in the queue as stale.
    _add_column(conn, "audit_sessions", "started_at", "DATETIME")
    # Hash chaining for the audit trail (older rows remain with
    # both columns remain NULL and are ignored when verifying the chain).
    _add_column(conn, "audit_trail", "prev_hash", "TEXT")
    _add_column(conn, "audit_trail", "entry_hash", "TEXT")
    # Graph snapshots (diff) and revert state for each report.
    for col, typedef in [
        ("pre_snapshot_json", "TEXT"),
        ("post_snapshot_json", "TEXT"),
        ("revert_snapshot_json", "TEXT"),
        ("reverted_at", "DATETIME"),
        ("suggested_attacks_json", "TEXT"),
    ]:
        _add_column(conn, "audit_reports", col, typedef)
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_scans_campaign ON scans (campaign_id)"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_sessions_campaign ON audit_sessions (campaign_id)"))
    # Indexes for common joins and filters: targets by IP and scan,
    # audit_sessions by target, reports by session and severity.
    for stmt in (
        "CREATE INDEX IF NOT EXISTS ix_targets_scan       ON targets (scan_id)",
        "CREATE INDEX IF NOT EXISTS ix_targets_ip         ON targets (ip)",
        "CREATE INDEX IF NOT EXISTS ix_audit_sessions_tgt ON audit_sessions (target_id)",
        "CREATE INDEX IF NOT EXISTS ix_audit_reports_sess ON audit_reports (session_id)",
        "CREATE INDEX IF NOT EXISTS ix_audit_reports_sev  ON audit_reports (severity)",
    ):
        conn.execute(text(stmt))
    # Per-campaign webhook: send a POST notification when each audit completes.
    _add_column(conn, "campaigns", "webhook_url", "TEXT")
    _add_column(conn, "campaigns", "webhook_format", "TEXT")


def _upgrade_v2(conn):
    """Retire redundant v1 indexes only when an equivalent lookup remains."""
    for table, column, legacy in (
        ("scans", "campaign_id", "ix_scans_campaign"),
        ("audit_sessions", "campaign_id", "ix_audit_sessions_campaign"),
        ("audit_reports", "session_id", "ix_audit_reports_sess"),
    ):
        # PRAGMA includes automatic UNIQUE indexes omitted by inspector.get_indexes.
        # Older databases may have only the explicit v1 index. Keep it in that case.
        indexes = conn.exec_driver_sql(f"PRAGMA index_list({table})").mappings().all()
        matches = {
            index["name"]: index["unique"]
            for index in indexes
            if not index["partial"] and conn.exec_driver_sql(
                "SELECT name FROM pragma_index_info(?)", (index["name"],)
            ).scalars().all() == [column]
        }
        if matches.get(legacy) == 0 and len(matches) > 1:
            conn.exec_driver_sql(f"DROP INDEX {legacy}")

    # Only exclusions are needed by the report readers. Avoid scanning every note.
    conn.exec_driver_sql(
        "CREATE INDEX IF NOT EXISTS ix_annotations_excluded ON annotations(finding_hash) "
        "WHERE status = 'false_positive'"
    )


def _validate_schema(conn) -> None:
    schema = inspect(conn)
    tables = set(schema.get_table_names())
    for table in Base.metadata.sorted_tables:
        if table.name not in tables:
            raise RuntimeError(f"Incomplete schema: missing table {table.name}")
        actual = {col["name"] for col in schema.get_columns(table.name)}
        missing = set(table.columns.keys()) - actual
        if missing:
            raise RuntimeError(f"Incomplete schema: {table.name} lacks {sorted(missing)}")


def _ensure_unique_indexes(conn) -> None:
    """Restore missing constraints without choosing between conflicting rows."""
    campaign_index = (
        "CREATE UNIQUE INDEX ux_campaigns_one_active "
        "ON campaigns (is_active) WHERE is_active = 1"
    )
    existing = conn.exec_driver_sql(
        "SELECT sql FROM sqlite_master WHERE type='index' AND name='ux_campaigns_one_active'"
    ).scalar_one_or_none()
    if existing is None:
        try:
            conn.exec_driver_sql(campaign_index)
        except IntegrityError as exc:
            raise RuntimeError("Multiple active campaigns. Review the database offline.") from exc
    elif "".join(existing.lower().split()) != "".join(campaign_index.lower().split()):
        raise RuntimeError("Unexpected definition of ux_campaigns_one_active. Review the database offline.")

    # SQLite can implement a UNIQUE constraint as an unnamed automatic index.
    for table, column in (("annotations", "finding_hash"), ("audit_reports", "session_id")):
        indexes = conn.exec_driver_sql(f"PRAGMA index_list({table})").mappings().all()
        if any(
            idx["unique"] and not idx["partial"] and conn.exec_driver_sql(
                "SELECT name FROM pragma_index_info(?)", (idx["name"],)
            ).scalars().all() == [column]
            for idx in indexes
        ):
            continue
        try:
            conn.exec_driver_sql(f"CREATE UNIQUE INDEX ux_{table}_{column} ON {table} ({column})")
        except IntegrityError as exc:
            raise RuntimeError(f"Duplicate values in {table}.{column}. Review the database offline.") from exc


def migrate(engine) -> None:
    with engine.begin() as conn:
        # sqlite3 legacy transaction mode does not start a transaction for DDL.
        conn.exec_driver_sql("BEGIN IMMEDIATE")
        version = conn.exec_driver_sql("PRAGMA user_version").scalar_one()
        if not 0 <= version <= SCHEMA_VERSION:
            raise RuntimeError(f"Unsupported database revision {version}")
        if version == 0:
            _upgrade_v1(conn)
        if version < 3:
            ResetItem.__table__.create(conn, checkfirst=True)
        _validate_schema(conn)
        if version < 2:
            _upgrade_v2(conn)
        _ensure_unique_indexes(conn)
        if version != SCHEMA_VERSION:
            conn.exec_driver_sql(f"PRAGMA user_version = {SCHEMA_VERSION}")
