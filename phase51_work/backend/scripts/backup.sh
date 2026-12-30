#!/usr/bin/env bash
set -Eeuo pipefail

# Encrypted, authenticated MySQL logical backup. Run on the Docker host.
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="$PROJECT_DIR/backend/docker-compose.yml"
ENV_FILE="$PROJECT_DIR/backend/.env"
BACKUP_ROOT="${BACKUP_DIR:-$PROJECT_DIR/backups}"
DAILY_DIR="$BACKUP_ROOT/daily"
WEEKLY_DIR="$BACKUP_ROOT/weekly"

for tool in docker openssl gzip sha256sum awk sort find flock df; do
  command -v "$tool" >/dev/null 2>&1 || { echo "ERROR: $tool is required." >&2; exit 1; }
done
[[ -f "$COMPOSE_FILE" ]] || { echo "ERROR: docker-compose.yml not found." >&2; exit 1; }
[[ -f "$ENV_FILE" ]] || { echo "ERROR: backend/.env not found." >&2; exit 1; }
[[ -n "${BACKUP_ENCRYPTION_KEY:-}" ]] || { echo "ERROR: Set BACKUP_ENCRYPTION_KEY in the environment." >&2; exit 1; }
[[ -n "${BACKUP_HMAC_KEY:-}" ]] || { echo "ERROR: Set a separate BACKUP_HMAC_KEY in the environment." >&2; exit 1; }

mkdir -p "$DAILY_DIR" "$WEEKLY_DIR"
chmod 700 "$BACKUP_ROOT" "$DAILY_DIR" "$WEEKLY_DIR"
if [[ "${BACKUP_LOCK_HELD:-0}" != "1" ]]; then
  exec 9>"$BACKUP_ROOT/.backup.lock"
  flock -n 9 || { echo "ERROR: Another backup/restore operation is running." >&2; exit 1; }
fi

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/albda3-backup.XXXXXX")"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT
RAW="$TMP_DIR/database.sql.gz"
ENC_TMP="$TMP_DIR/database.sql.gz.enc"
DAILY_FILE="$DAILY_DIR/albda3-$STAMP.sql.gz.enc"

# Read credentials inside the DB container; never put passwords in process arguments.
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T db sh -ec \
  'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysqldump --user=root --single-transaction --quick --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --set-gtid-purged=OFF "$MYSQL_DATABASE"' \
  | gzip -9 > "$RAW"

gzip -t "$RAW"
[[ -s "$RAW" ]] || { echo "ERROR: Empty database dump." >&2; exit 1; }
DB_NAME="$(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T db printenv MYSQL_DATABASE | tr -d '\r\n')"
[[ -n "$DB_NAME" ]] || { echo "ERROR: Could not determine database name." >&2; exit 1; }
BACKUP_SHA="$(sha256sum "$RAW" | awk '{print $1}')"
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 250000 -md sha256 \
  -pass env:BACKUP_ENCRYPTION_KEY -in "$RAW" -out "$ENC_TMP"
BACKUP_HMAC="$(openssl dgst -sha256 -hmac "$BACKUP_HMAC_KEY" "$ENC_TMP" | awk '{print $NF}')"
install -m 600 "$ENC_TMP" "$DAILY_FILE"

cat > "$TMP_DIR/manifest.txt" <<MANIFEST
format=albda3-mysql-backup-v2
created_utc=$STAMP
database_name=$DB_NAME
compression=gzip
encryption=AES-256-CBC with PBKDF2-HMAC-SHA256 (250000 iterations)
integrity=HMAC-SHA256 over encrypted archive
hmac_sha256=$BACKUP_HMAC
sha256_gzip_payload=$BACKUP_SHA
MANIFEST
install -m 600 "$TMP_DIR/manifest.txt" "${DAILY_FILE%.sql.gz.enc}.manifest.txt"

WEEK="$(date -u +%G-W%V)"
WEEKLY_FILE="$WEEKLY_DIR/albda3-$WEEK.sql.gz.enc"
if [[ ! -e "$WEEKLY_FILE" ]]; then
  install -m 600 "$DAILY_FILE" "$WEEKLY_FILE"
  install -m 600 "${DAILY_FILE%.sql.gz.enc}.manifest.txt" "${WEEKLY_FILE%.sql.gz.enc}.manifest.txt"
fi

# Keep 7 daily and 4 weekly recovery points; delete each archive with its manifest.
find "$DAILY_DIR" -maxdepth 1 -type f -name 'albda3-*.sql.gz.enc' -printf '%T@ %p\n' | sort -nr | awk 'NR>7 {print $2}' | while IFS= read -r file; do rm -f -- "$file" "${file%.sql.gz.enc}.manifest.txt"; done
find "$WEEKLY_DIR" -maxdepth 1 -type f -name 'albda3-*.sql.gz.enc' -printf '%T@ %p\n' | sort -nr | awk 'NR>4 {print $2}' | while IFS= read -r file; do rm -f -- "$file" "${file%.sql.gz.enc}.manifest.txt"; done

printf 'Authenticated backup created: %s\n' "$DAILY_FILE"
printf 'Database: %s\n' "$DB_NAME"
printf 'Retention: 7 daily + 4 weekly\n'
