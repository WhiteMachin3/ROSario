"""Measure artifact space without removing recordings. Run in the backend container."""
import argparse
import os
import shutil
import sqlite3
from collections import Counter
from pathlib import Path
from urllib.parse import urlparse


def report(limit_mb):
    path = "/" + urlparse(os.environ["DATABASE_URL"]).path.lstrip("/")
    with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as db:
        campaigns = dict(db.execute("SELECT id, campaign_id FROM audit_sessions"))
    totals = Counter()
    for setting, default in [("PCAPS_DIR", "/data/pcaps"), ("BAGS_DIR", "/data/bags")]:
        root = Path(os.getenv(setting, default))
        free = shutil.disk_usage(root).free
        print(f"{root} free {free / 2**30:.2f} GiB")
        for entry in root.iterdir():
            if entry.is_symlink():
                continue
            session = entry.name.split(".", 1)[0]
            key = campaigns.get(session) or "unassigned"
            files = entry.rglob("*") if entry.is_dir() else [entry]
            for file in files:
                if not file.is_symlink() and file.is_file():
                    totals[key] += file.stat().st_size
    exceeded = False
    for campaign, size in totals.most_common():
        over = bool(limit_mb and campaign != "unassigned" and size > limit_mb * 2**20)
        exceeded |= over
        print(f"{campaign} {size / 2**20:.2f} MiB" + (" OVER BUDGET" if over else ""))
    print(f"Total {sum(totals.values()) / 2**20:.2f} MiB")
    return 2 if exceeded else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--campaign-mb", type=int, default=0, help="Advisory limit, 0 disables alerts")
    args = parser.parse_args()
    if args.campaign_mb < 0:
        parser.error("Use a nonnegative budget")
    raise SystemExit(report(args.campaign_mb))
