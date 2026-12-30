#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
COMPOSE_FILE="$PROJECT_DIR/backend/docker-compose.yml"
ENV_FILE="$PROJECT_DIR/backend/.env"
BACKUP_SCRIPT="$SCRIPT_DIR/backup.sh"
VERIFY_SCRIPT="$SCRIPT_DIR/verify-backup.sh"

usage() {
  echo "Usage: $0 /path/to/albda3-YYYYMMDDTHHMMSSZ.sql.gz.enc --confirm"
  echo "Restoration replaces the selected database. Run during a maintenance window."
}
[[ $# -eq 2 && "$2" == "--confirm" ]] || { usage; exit 2; }
BACKUP_FILE="$1"
[[ -f "$COMPOSE_FILE" && -f "$ENV_FILE" ]] || { echo "ERROR: Compose file or backend/.env missing." >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "ERROR: Docker is required." >&2; exit 1; }
command -v flock >/dev/null 2>&1 || { echo "ERROR: flock is required." >&2; exit 1; }

# Use the same lock as backup.sh so retention/backup cannot race with restore.
BACKUP_ROOT="${BACKUP_DIR:-$PROJECT_DIR/backups}"
mkdir -p "$BACKUP_ROOT"
exec 9>"$BACKUP_ROOT/.backup.lock"
flock -n 9 || { echo "ERROR: Another backup/restore operation is running." >&2; exit 1; }

# Authenticate and validate the complete dump before any database operation.
"$VERIFY_SCRIPT" "$BACKUP_FILE"
DB_NAME="$(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T db printenv MYSQL_DATABASE | tr -d '\r\n')"
[[ -n "$DB_NAME" ]] || { echo "ERROR: Could not determine target database." >&2; exit 1; }
MANIFEST_FILE="${BACKUP_FILE%.sql.gz.enc}.manifest.txt"
SOURCE_DB="$(sed -n 's/^database_name=//p' "$MANIFEST_FILE" | head -n 1)"
FORMAT="$(sed -n 's/^format=//p' "$MANIFEST_FILE" | head -n 1)"
if [[ "$FORMAT" == "albda3-mysql-backup-v2" && "$SOURCE_DB" != "$DB_NAME" ]]; then
  echo "ERROR: Backup belongs to database '$SOURCE_DB', target is '$DB_NAME'. Refusing cross-database restore." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/albda3-restore.XXXXXX")"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT
SQL_FILE="$TMP_DIR/restore.sql"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 250000 -md sha256 \
  -pass env:BACKUP_ENCRYPTION_KEY -in "$BACKUP_FILE" | gzip -dc > "$SQL_FILE"
[[ -s "$SQL_FILE" ]] || { echo "ERROR: Decrypted SQL dump is empty." >&2; exit 1; }

cat <<WARNING
WARNING: This operation imports into the existing database: $DB_NAME
Backup file: $BACKUP_FILE
The archive authentication, decryption, gzip stream, and payload checksum passed.
Stop application writes and enter maintenance mode before proceeding.
WARNING
printf 'To proceed, type the database name exactly (%s): ' "$DB_NAME"
read -r typed_name
[[ "$typed_name" == "$DB_NAME" ]] || { echo "Restore cancelled."; exit 1; }

# A new authenticated safety point is mandatory. Abort if it cannot be created.
BACKUP_LOCK_HELD=1 "$BACKUP_SCRIPT"

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T db sh -ec \
  'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; mysql --user=root --default-character-set=utf8mb4 "$MYSQL_DATABASE"' \
  < "$SQL_FILE"

echo "Restore import completed. Keep maintenance mode enabled until application, users, subscriptions, exams, and migration state are verified."
