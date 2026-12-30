#!/usr/bin/env bash
set -Eeuo pipefail

usage() { echo "Usage: $0 /path/to/albda3-*.sql.gz.enc"; }
[[ $# -eq 1 ]] || { usage; exit 2; }
BACKUP_FILE="$1"
MANIFEST_FILE="${BACKUP_FILE%.sql.gz.enc}.manifest.txt"
[[ -f "$BACKUP_FILE" ]] || { echo "ERROR: Backup archive not found." >&2; exit 1; }
[[ -f "$MANIFEST_FILE" ]] || { echo "ERROR: Backup manifest not found." >&2; exit 1; }
for tool in openssl gzip sha256sum awk grep; do command -v "$tool" >/dev/null 2>&1 || { echo "ERROR: $tool is required." >&2; exit 1; }; done

get_value() { sed -n "s/^$1=//p" "$MANIFEST_FILE" | head -n 1; }
FORMAT="$(get_value format)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/albda3-verify.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT
SQL_GZ="$TMP_DIR/database.sql.gz"

case "$FORMAT" in
  albda3-mysql-backup-v2)
    [[ -n "${BACKUP_HMAC_KEY:-}" ]] || { echo "ERROR: Set BACKUP_HMAC_KEY to verify this backup." >&2; exit 1; }
    EXPECTED_HMAC="$(get_value hmac_sha256)"
    [[ "$EXPECTED_HMAC" =~ ^[a-fA-F0-9]{64}$ ]] || { echo "ERROR: Invalid HMAC in manifest." >&2; exit 1; }
    ACTUAL_HMAC="$(openssl dgst -sha256 -hmac "$BACKUP_HMAC_KEY" "$BACKUP_FILE" | awk '{print $NF}')"
    [[ "$ACTUAL_HMAC" == "$EXPECTED_HMAC" ]] || { echo "ERROR: Backup authentication failed; archive may be altered." >&2; exit 1; }
    ;;
  albda3-mysql-backup-v1)
    [[ "${ALLOW_LEGACY_BACKUP:-0}" == "1" ]] || { echo "ERROR: Legacy v1 backup has no authenticated integrity check. Set ALLOW_LEGACY_BACKUP=1 only for a trusted archive." >&2; exit 1; }
    ;;
  *) echo "ERROR: Unsupported backup format: ${FORMAT:-missing}" >&2; exit 1 ;;
esac

[[ -n "${BACKUP_ENCRYPTION_KEY:-}" ]] || { echo "ERROR: Set BACKUP_ENCRYPTION_KEY." >&2; exit 1; }
openssl enc -d -aes-256-cbc -pbkdf2 -iter 250000 -md sha256 \
  -pass env:BACKUP_ENCRYPTION_KEY -in "$BACKUP_FILE" -out "$SQL_GZ"
gzip -t "$SQL_GZ"
[[ -s "$SQL_GZ" ]] || { echo "ERROR: Decrypted backup is empty." >&2; exit 1; }
EXPECTED_SHA="$(get_value sha256_gzip_payload)"
[[ -n "$EXPECTED_SHA" ]] || EXPECTED_SHA="$(get_value sha256_uncompressed_gzip_payload)"
ACTUAL_SHA="$(sha256sum "$SQL_GZ" | awk '{print $1}')"
[[ "$ACTUAL_SHA" == "$EXPECTED_SHA" ]] || { echo "ERROR: Decrypted payload checksum mismatch." >&2; exit 1; }

echo "Backup verification successful."
echo "Format: $FORMAT"
echo "Created UTC: $(get_value created_utc)"
echo "Database: $(get_value database_name)"
