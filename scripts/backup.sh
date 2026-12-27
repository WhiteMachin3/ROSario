#!/bin/bash
# Back up ROSario Docker volumes into a single tar.gz archive.
# Includes SQLite (app_data), PCAPs, and bags. Excludes Redis (intentionally non-persistent).
#
# Usage: bash scripts/backup.sh
#      make backup
set -euo pipefail
umask 077
running=$(docker compose ps --status running -q)
if [[ -n "$running" ]]; then
  echo "Stop the stack with 'docker compose stop' before backing up." >&2
  exit 1
fi
PROJECT=$(docker compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])')
TS=$(date +%Y%m%d-%H%M%S)
OUT_DIR="./backups"
mkdir -p "$OUT_DIR"

OUT="$OUT_DIR/rosario-${TS}.tar.gz"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "Backing up volumes to $OUT..."

# Mount each volume in Alpine and package its contents on the host.
for name in app_data pcaps_data bags_data; do
  vol="${PROJECT}_${name}"
  docker volume inspect "$vol" > /dev/null
  echo "  → $name"
  docker run --rm \
    -v "${vol}:/src:ro" \
    -v "${TMP}:/dst" \
    alpine sh -c "cd /src && tar -cf /dst/${name}.tar ."
done

# Package all individual .tar files into a single .tar.gz archive.
python3 "$(dirname "$0")/backup_format.py" manifest "$TMP"
partial=$(mktemp "$OUT_DIR/.partial.XXXXXXXX")
trap 'rm -rf "$TMP"; rm -f "$partial"' EXIT
tar -czf "$partial" -C "$TMP" .
ln "$partial" "$OUT"
SIZE=$(du -h "$OUT" | cut -f1)

echo "OK: backup saved to $OUT ($SIZE)"
echo "   Restore with: make restore f=$OUT"
