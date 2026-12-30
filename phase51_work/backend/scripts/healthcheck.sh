#!/usr/bin/env bash
set -Eeuo pipefail

BASE_URL="${HEALTHCHECK_URL:-http://127.0.0.1:3000}"
TIMEOUT="${HEALTHCHECK_TIMEOUT_SECONDS:-5}"
RETRIES="${HEALTHCHECK_RETRIES:-3}"

command -v curl >/dev/null 2>&1 || { echo "ERROR: curl is required." >&2; exit 1; }
for attempt in $(seq 1 "$RETRIES"); do
  if curl --fail --silent --show-error --max-time "$TIMEOUT" "$BASE_URL/health/ready" >/dev/null; then
    printf 'API readiness check passed: %s/health/ready\n' "$BASE_URL"
    exit 0
  fi
  if [[ "$attempt" -lt "$RETRIES" ]]; then sleep 2; fi
done
printf 'ERROR: API readiness check failed after %s attempts.\n' "$RETRIES" >&2
exit 1
