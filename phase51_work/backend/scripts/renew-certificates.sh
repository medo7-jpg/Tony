#!/usr/bin/env bash
set -Eeuo pipefail

BACKEND_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$BACKEND_DIR/.env"
[[ -f "$ENV_FILE" ]] || { echo "Missing $ENV_FILE" >&2; exit 1; }

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a
: "${FRONTEND_URL:?FRONTEND_URL is required in backend/.env}"
DOMAIN="$(printf '%s' "$FRONTEND_URL" | sed -E 's#^https?://##; s#/.*$##; s#:[0-9]+$##')"
[[ -n "$DOMAIN" && "$DOMAIN" != *","* ]] || { echo "FRONTEND_URL must contain one domain for certificate renewal." >&2; exit 1; }

LIVE_DIR="/etc/letsencrypt/live/$DOMAIN"
[[ -s "$LIVE_DIR/fullchain.pem" && -s "$LIVE_DIR/privkey.pem" ]] || {
  echo "Renewed certificate files were not found for $DOMAIN" >&2
  exit 1
}
install -d -m 700 "$BACKEND_DIR/nginx/ssl"
install -m 644 "$LIVE_DIR/fullchain.pem" "$BACKEND_DIR/nginx/ssl/fullchain.pem"
install -m 600 "$LIVE_DIR/privkey.pem" "$BACKEND_DIR/nginx/ssl/privkey.pem"

docker compose --env-file "$ENV_FILE" -f "$BACKEND_DIR/docker-compose.yml" restart nginx
printf 'Renewed TLS certificate installed and Nginx restarted for %s\n' "$DOMAIN"
