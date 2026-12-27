"""Validate all offline backup components before opening any destination."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import runpy
import shutil
import sqlite3
import sys
import tarfile
import tempfile
from contextlib import closing

# The host-side tool must work without the backend's Python dependencies.
SCHEMA_VERSION = runpy.run_path(
    str(Path(__file__).resolve().parents[1] / "backend/app/schema_version.py")
)["SCHEMA_VERSION"]

PARTS = ("app_data.tar", "pcaps_data.tar", "bags_data.tar")
MANIFEST = "manifest.json"


def manifest(directory):
    files = {}
    for name in PARTS:
        path = directory / name
        digest = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        files[name] = {"size": path.stat().st_size, "sha256": digest.hexdigest()}
    return {"version": 1, "files": files}


def members(archive):
    seen = set()
    for entry in archive:
        path = PurePosixPath(entry.name)
        if path.is_absolute() or ".." in path.parts or path in seen:
            raise ValueError(f"Unexpected or repeated path: {path}")
        seen.add(path)
        if entry.isdir():
            continue
        if not entry.isfile():
            raise ValueError(f"Expected regular file: {path}")
        yield str(path), entry


def validate_parts(directory, *, restoring=True, preflight=None):
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        for name in PARTS:
            with tarfile.open(directory / name, "r:") as archive:
                for path, entry in members(archive):
                    if name == PARTS[0] and path in {
                        "rosario.db", "rosario.db-wal", "rosario.db-journal"
                    }:
                        with (Path(tmp) / path).open("xb") as out:
                            shutil.copyfileobj(archive.extractfile(entry), out)
        db_path = Path(tmp) / "rosario.db"
        if not db_path.is_file() or db_path.stat().st_size == 0:
            raise ValueError("Missing or empty rosario.db")
        with closing(sqlite3.connect(db_path)) as db:
            if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise ValueError("SQLite integrity check failed")
            revision = db.execute("PRAGMA user_version").fetchone()[0]
            if restoring and not 0 <= revision <= SCHEMA_VERSION:
                raise ValueError(f"Unsupported database revision {revision}")
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {"campaigns", "targets", "scans"} <= tables:
                raise ValueError("Unrecognized database schema")
            if db.execute("PRAGMA foreign_key_check").fetchone():
                if restoring:
                    raise ValueError("Database contains orphan rows. Review an offline copy first.")
                print("Warning: orphan rows detected. Keep this archive for offline repair.", file=sys.stderr)
            if preflight is not None:
                # Include committed WAL pages without migrating the archived database.
                with closing(sqlite3.connect(preflight)) as copy:
                    db.backup(copy)


def unpack(source, directory, *, preflight=None):
    with tarfile.open(source, "r:gz") as archive:
        for name, entry in members(archive):
            if name not in (*PARTS, MANIFEST):
                raise ValueError(f"Unexpected component: {name}")
            with (directory / name).open("xb") as out:
                shutil.copyfileobj(archive.extractfile(entry), out)
    missing = [part for part in PARTS if not (directory / part).is_file()]
    if missing:
        raise ValueError(f"Incomplete backup: {missing}")
    metadata = directory / MANIFEST
    if metadata.exists():
        if json.loads(metadata.read_text()) != manifest(directory):
            raise ValueError("Backup version, size or checksum mismatch")
    else:
        print("Legacy archive without checksums. Checking structure and SQLite.", file=sys.stderr)
    validate_parts(directory, preflight=preflight)


if __name__ == "__main__":
    root = Path(sys.argv[2])
    try:
        if sys.argv[1] == "manifest":
            validate_parts(root, restoring=False)
            (root / MANIFEST).write_text(json.dumps(manifest(root), indent=2))
        elif sys.argv[1] == "unpack":
            unpack(sys.argv[3], root, preflight=sys.argv[4] if len(sys.argv) > 4 else None)
        else:
            raise SystemExit("Expected manifest or unpack")
    except (ValueError, sqlite3.Error, OSError, tarfile.TarError, EOFError) as error:
        raise SystemExit(f"Invalid backup: {error}") from error
