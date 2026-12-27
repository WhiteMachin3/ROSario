#!/bin/bash
# Wait for all checked services and the backend's deep health endpoint.
set -euo pipefail
TIMEOUT="${1:-120}"
if [[ ! "$TIMEOUT" =~ ^[0-9]+$ ]]; then
  echo "Usage: $0 [timeout_seconds]" >&2
  exit 2
fi
SECONDS=0
deadline=$((10#$TIMEOUT))

# Compose emits either a JSON array or one JSON object per container.
services_ready() {
  timeout "$1" docker compose ps --format json redis backend frontend | python3 -c '
import json, sys
expected = {"redis", "backend", "frontend"}
raw = sys.stdin.read().strip()
try:
    rows = json.loads(raw) if raw.startswith("[") else [json.loads(line) for line in raw.splitlines()]
except ValueError:
    sys.exit(1)
if not all(isinstance(row, dict) and row.get("Health") == "healthy" for row in rows):
    sys.exit(1)
sys.exit({row.get("Service") for row in rows} != expected)
'
}

echo "Waiting for the stack to become healthy (timeout ${TIMEOUT}s)..."
while (( SECONDS < deadline )); do
  remaining=$((deadline - SECONDS))
  if (( remaining > 0 )) && services_ready "$remaining"; then
    remaining=$((deadline - SECONDS))
    if (( remaining > 0 )) && code=$(curl -s --max-time "$remaining" --connect-timeout 2 \
        -o /dev/null -w '%{http_code}' http://localhost:8000/health/deep) && [[ "$code" == 200 ]]; then
      echo "Stack healthy (${SECONDS}s)"
      exit 0
    fi
  fi
  remaining=$((deadline - SECONDS))
  if (( remaining > 0 )); then sleep "$((remaining < 2 ? remaining : 2))"; fi
done
echo "Timeout after ${TIMEOUT}s waiting for healthy services." >&2
exit 1
