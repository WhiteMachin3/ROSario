#!/bin/bash
# Restore a backup created by scripts/backup.sh.
# The stack must be STOPPED to avoid corrupting SQLite or in-flight PCAP files.
#
# Usage: bash scripts/restore.sh backups/rosario-20260601-120000.tar.gz
#      make restore f=<file>
set -euo pipefail
PROJECT=$(docker compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])')
IN="${1:-}"
[ -z "$IN" ] && { echo "Usage: $0 <archive.tar.gz>"; exit 1; }
[ ! -f "$IN" ] && { echo "File not found: $IN"; exit 1; }

umask 077
running=$(docker compose ps --status running -q)
if [[ -n "$running" ]]; then
  echo "Stop the Compose project before restoring." >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/check"
python3 "$(dirname "$0")/backup_format.py" unpack "$TMP" "$IN" "$TMP/check/rosario.db"

# Exercise the target checkout's migrations in isolation, before opening any
# destination volume. Reuse the local backend runtime for offline restores.
backend=$(cd "$(dirname "$0")/../backend" && pwd)
image="${PROJECT}-backend"
if ! docker image inspect "$image" >/dev/null 2>&1; then
  image=$(docker build -q "$backend")
fi
docker run --rm --network none --read-only --cap-drop ALL \
  --user "$(id -u):$(id -g)" -v "$TMP/check:/check" -v "$backend/app:/app/app:ro" \
  -w /app -e DATABASE_URL=sqlite:////check/rosario.db --entrypoint python "$image" \
  -B -c 'from app.database import engine; from app.migrations import migrate; migrate(engine)'

# Use a single isolated process for staging and rollback. Docker creates
# missing volumes. Existing volumes are checked before any extraction.
docker run --rm --network none --read-only --stop-timeout 60 \
  -v "${PROJECT}_pcaps_data:/restore/pcaps_data" \
  -v "${PROJECT}_bags_data:/restore/bags_data" \
  -v "${PROJECT}_app_data:/restore/app_data" \
  -v "$TMP:/src:ro" -v "$backend/../scripts/restore_volumes.py:/restore_volumes.py:ro" \
  --entrypoint python "$image" -B /restore_volumes.py
echo "Restore complete."
