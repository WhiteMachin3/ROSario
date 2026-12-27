#!/bin/bash
# Offline incremental backup. Keep the stopped backend container for its volume mappings.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
compose=(docker compose "$@")
id=$("${compose[@]}" ps -aq backend)
if [[ -z "$id" || "$id" == *$'\n'* ]]; then
    echo "Expected exactly one stopped backend container" >&2
    exit 1
fi
running=$("${compose[@]}" ps --status running -q)
if [[ -n "$running" ]]; then
    echo "Stop the Compose project before taking a snapshot" >&2
    exit 1
fi
image=$(docker inspect -f '{{.Image}}' "$id")
mkdir -p backups
docker run --rm -i --network none --read-only --cap-drop ALL \
    --volumes-from "$id:ro" --mount "type=bind,src=$PWD/backups,dst=/backup" \
    --user "$(id -u):$(id -g)" --entrypoint python "$image" - < scripts/snapshot.py
