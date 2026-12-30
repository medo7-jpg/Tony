#!/usr/bin/env bash
# AlMbda3 — deployment helper. Run from the repository after uploading it to the VPS.
set -Eeuo pipefail

BACKEND_DIR="${BACKEND_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run this script as root (or through sudo)." >&2
  exit 1
fi
if [[ ! -f "$BACKEND_DIR/docker-compose.yml" || ! -f "$BACKEND_DIR/.env.example" ]]; then
  echo "Project files not found. Expected $BACKEND_DIR/docker-compose.yml and .env.example" >&2
  exit 1
fi
MIGRATIONS_DIR="$BACKEND_DIR/backend/db-migrations"
if [[ ! -d "$MIGRATIONS_DIR" ]] || ! find "$MIGRATIONS_DIR" -maxdepth 1 -type f -name "*.sql" -print -quit | grep -q .; then
  echo "No SQL migration files found in $MIGRATIONS_DIR. Refusing deployment: restore/generate the baseline migration from src/db/schema.ts, commit it, then deploy again." >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker..."
  apt-get update -y
  apt-get install -y ca-certificates curl
  curl -fsSL https://get.docker.com | sh
fi
if ! docker compose version >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y docker-compose-plugin
fi
if ! command -v certbot >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y certbot
fi

cd "$BACKEND_DIR"
if [[ ! -f .env ]]; then
  cp .env.example .env
  chmod 600 .env
  echo "Created $BACKEND_DIR/.env. Fill in real secrets/domain, then run this script again."
  exit 0
fi

set -a
# shellcheck disable=SC1091
source .env
set +a
: "${FRONTEND_URL:?Set FRONTEND_URL in backend/.env, e.g. https://example.com}"
[[ "$FRONTEND_URL" == https://* && "$FRONTEND_URL" != *","* ]] || { echo "FRONTEND_URL must be one HTTPS origin/domain." >&2; exit 1; }
: "${ADMIN_EMAIL:?Set ADMIN_EMAIL in backend/.env for certificate registration}"
: "${DB_NAME:?Set DB_NAME in backend/.env}"
: "${DB_USER:?Set DB_USER in backend/.env}"
: "${DB_ROOT_PASS:?Set DB_ROOT_PASS in backend/.env}"
: "${DB_PASS:?Set DB_PASS in backend/.env}"
: "${JWT_SECRET:?Set JWT_SECRET in backend/.env}"
: "${ADMIN_PASS:?Set ADMIN_PASS in backend/.env}"
: "${BUNNY_API_KEY:?Set BUNNY_API_KEY in backend/.env}"
: "${BUNNY_STORAGE_ZONE:?Set BUNNY_STORAGE_ZONE in backend/.env}"
: "${BUNNY_CDN_URL:?Set BUNNY_CDN_URL in backend/.env}"
: "${BUNNY_CDN_TOKEN_KEY:?Set BUNNY_CDN_TOKEN_KEY after enabling Bunny token authentication}"
# One-time codes need a delivery channel: SMTP (e-mail sent directly by the API) OR a webhook bridge.
if [[ -n "${OTP_DELIVERY_URL:-}" || -n "${OTP_DELIVERY_SECRET:-}" ]]; then
  : "${OTP_DELIVERY_URL:?OTP_DELIVERY_URL and OTP_DELIVERY_SECRET must be set together}"
  : "${OTP_DELIVERY_SECRET:?OTP_DELIVERY_URL and OTP_DELIVERY_SECRET must be set together}"
elif [[ -n "${SMTP_HOST:-}" ]]; then
  [[ -n "${SMTP_FROM:-}${SMTP_USER:-}" ]] || { echo "Set SMTP_FROM (or SMTP_USER) together with SMTP_HOST." >&2; exit 1; }
  if [[ -n "${SMTP_USER:-}" ]]; then : "${SMTP_PASS:?Set SMTP_PASS together with SMTP_USER}"; fi
else
  echo "Configure one-time-code delivery: set SMTP_HOST/SMTP_FROM/SMTP_USER/SMTP_PASS (e-mail) or OTP_DELIVERY_URL/OTP_DELIVERY_SECRET." >&2
  exit 1
fi
[[ "${BUNNY_CDN_TOKEN_AUTH_ENABLED:-false}" == "true" ]] || { echo "Enable Advanced Token Authentication in Bunny and set BUNNY_CDN_TOKEN_AUTH_ENABLED=true." >&2; exit 1; }
if [[ -n "${OTP_DELIVERY_URL:-}" ]]; then
  [[ "$OTP_DELIVERY_URL" == https://* ]] || { echo "OTP_DELIVERY_URL must use HTTPS." >&2; exit 1; }
fi
[[ "$BUNNY_CDN_URL" == https://* ]] || { echo "BUNNY_CDN_URL must use HTTPS." >&2; exit 1; }
for secret_name in DB_ROOT_PASS DB_PASS JWT_SECRET ADMIN_PASS BUNNY_API_KEY BUNNY_STORAGE_ZONE BUNNY_CDN_URL BUNNY_CDN_TOKEN_KEY OTP_DELIVERY_SECRET SMTP_PASS; do
  secret_value="${!secret_name:-}"
  if [[ "$secret_value" == *CHANGE_THIS* || "$secret_value" == *yourdomain* ]]; then
    echo "$secret_name still contains a placeholder. Replace it before deployment." >&2
    exit 1
  fi
done
DOMAIN="$(printf '%s' "$FRONTEND_URL" | sed -E 's#^https?://##; s#/.*$##; s#:[0-9]+$##')"
if [[ -z "$DOMAIN" || "$DOMAIN" == *"yourdomain"* ]]; then
  echo "FRONTEND_URL must contain your real public domain." >&2
  exit 1
fi

mkdir -p nginx/ssl
# Certbot standalone needs port 80 free. Stop only this project's proxy if it is running.
docker compose stop nginx >/dev/null 2>&1 || true
certbot certonly --standalone --non-interactive --agree-tos --email "$ADMIN_EMAIL" \
  -d "$DOMAIN" --keep-until-expiring
cp "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" nginx/ssl/fullchain.pem
cp "/etc/letsencrypt/live/$DOMAIN/privkey.pem" nginx/ssl/privkey.pem
chmod 644 nginx/ssl/fullchain.pem
chmod 600 nginx/ssl/privkey.pem

# Validate config and build before bringing the stack up.
docker compose config >/dev/null
docker compose build
docker compose up -d

cat <<EOF
Containers have been started. This is NOT a production-readiness confirmation.
Before public launch:
  1. Back up the database.
  2. The database schema was created automatically by the "migrate" service. Check it with:
       docker compose logs migrate        (must end with: migrations_applied)
  3. Verify /health/ready, student/teacher/parent login, permissions, uploads and payments.
  4. Confirm DNS and HTTPS from an external network.
Platform: $FRONTEND_URL
Teacher dashboard: $FRONTEND_URL/teacher.html
EOF

# Renewal uses the same "standalone" method as the first issue, which needs port 80 - but this project's
# Nginx owns port 80. So Nginx is stopped only while a renewal is actually attempted (pre-hook) and is
# always started again afterwards (post-hook); the deploy-hook installs the new files first.
COMPOSE="docker compose -f $BACKEND_DIR/docker-compose.yml --project-directory $BACKEND_DIR"
CRON_LINE="0 3 * * * certbot renew --quiet --pre-hook '$COMPOSE stop nginx' --post-hook '$COMPOSE start nginx' --deploy-hook '$BACKEND_DIR/scripts/renew-certificates.sh'"
( crontab -l 2>/dev/null | grep -Fv 'certbot renew --quiet' || true; echo "$CRON_LINE" ) | crontab -
echo "SSL renewal scheduled."
