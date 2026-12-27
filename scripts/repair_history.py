"""Repair a separate, offline SQLite copy and preserve orphaned history as JSON."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile


def repair(source: Path, destination: Path) -> int:
    if destination.exists():
        raise FileExistsError(destination)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        stage = Path(tmp)
        with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as src, \
                closing(sqlite3.connect(stage / "rosario.db")) as db:
            src.backup(db)
            db.execute("PRAGMA journal_mode=DELETE")
            db.row_factory = sqlite3.Row
            issues = db.execute("PRAGMA foreign_key_check").fetchall()
            if any(row[0] != "playbook_runs" or row[2] not in {"campaigns", "targets"}
                   for row in issues):
                raise ValueError("Unrelated foreign key violations require manual review")
            ids = sorted({row[1] for row in issues})
            with db, (stage / "orphan-history.jsonl").open("x") as archive:
                for rowid in ids:
                    row = db.execute("SELECT * FROM playbook_runs WHERE rowid=?", (rowid,)).fetchone()
                    archive.write(json.dumps(dict(row)) + "\n")
                    db.execute("DELETE FROM playbook_runs WHERE rowid=?", (rowid,))
                if db.execute("PRAGMA foreign_key_check").fetchone():
                    raise ValueError("Copy still contains orphaned records")
                if [r[0] for r in db.execute("PRAGMA quick_check")] != ["ok"]:
                    raise ValueError("SQLite integrity check failed")
        stage.rename(destination)
    return len(ids)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path, help="New directory for the repaired copy and archive")
    args = parser.parse_args()
    print(f"Archived {repair(args.source, args.destination)} rows. Source unchanged.")
