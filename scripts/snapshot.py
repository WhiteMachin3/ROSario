"""Incremental offline snapshots of /data using the backend image and a local /backup mount."""
import filecmp
import os
import shutil
import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path


def _snapshot_database(source: Path, stage: Path) -> None:
    # A read-only Docker mount cannot create SQLite's shared-memory file.
    # Recover the stopped database and any committed WAL pages in staging.
    from contextlib import closing
    for suffix in ("", "-wal", "-journal"):
        src = source / ("rosario.db" + suffix)
        if src.is_symlink():
            raise ValueError(f"Unexpected symlink {src.name}")
        if not suffix or src.exists():
            shutil.copyfile(src, stage / src.name)
    if not (stage / "rosario.db").stat().st_size:
        raise ValueError("Empty database")
    with closing(sqlite3.connect(stage / "rosario.db")) as db:
        if db.execute("PRAGMA journal_mode=DELETE").fetchone()[0] != "delete":
            raise RuntimeError("SQLite checkpoint failed")
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise RuntimeError("SQLite snapshot failed validation")


def snapshot(source: Path, destination: Path):
    # Use immutable, private snapshots on a single filesystem. Never link to live data.
    destination.mkdir(mode=0o700, parents=True, exist_ok=True)
    name = datetime.now(timezone.utc).strftime("snapshot-%Y%m%dT%H%M%S.%fZ")
    previous = max((p for p in destination.glob("snapshot-*") if p.is_dir() and not p.is_symlink()), default=None)
    copied = linked = 0
    with tempfile.TemporaryDirectory(dir=destination) as tmp:
        stage = Path(tmp)
        _snapshot_database(source, stage)
        for root, dirs, files in os.walk(source, onerror=raise_error):
            folder = Path(root)
            if any((folder / d).is_symlink() for d in dirs):
                raise ValueError("Symlink in data volume")
            for filename in files:
                path = folder / filename
                rel = path.relative_to(source)
                if rel.as_posix() in ("rosario.db", "rosario.db-shm", "rosario.db-wal", "rosario.db-journal",
                                      "rosario.db.live.lock", "rosario.db.maintenance.lock", "rosario.db.startup.lock"):
                    continue
                if path.is_symlink() or not path.is_file():
                    raise ValueError(f"Unexpected file {rel}")
                output = stage / rel
                output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                old = previous / rel if previous else None
                if (old and old.is_file() and not old.is_symlink()
                        and old.stat().st_mtime_ns == path.stat().st_mtime_ns
                        and filecmp.cmp(old, path, shallow=False)):
                    os.link(old, output)
                    linked += path.stat().st_size
                else:
                    shutil.copy2(path, output)
                    copied += path.stat().st_size
        stage.rename(destination / name)
    print(f"{name} | artifact bytes copied {copied}, reused {linked}")
    return destination / name


def raise_error(error):
    raise error


if __name__ == "__main__":
    os.umask(0o077)
    snapshot(Path("/data"), Path("/backup"))
