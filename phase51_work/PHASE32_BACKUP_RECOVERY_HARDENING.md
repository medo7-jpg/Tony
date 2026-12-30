# Phase 32 — Backup Integrity and Recovery Hardening

## Implemented
- Upgraded newly created database backups to manifest format `albda3-mysql-backup-v2`.
- Added HMAC-SHA256 authentication over the encrypted archive using a separate `BACKUP_HMAC_KEY`.
- Retained AES-256-CBC encryption with PBKDF2-HMAC-SHA256 (250,000 iterations) and gzip payload validation.
- Added `backend/scripts/verify-backup.sh` to authenticate, decrypt to a temporary directory, validate gzip, and compare the SHA-256 payload checksum without importing data.
- Restore now verifies the archive completely before prompting or touching the database, and rejects v2 backups whose recorded database name differs from the configured target.
- Restore requires an explicit database-name confirmation and a successful fresh authenticated safety backup.
- Added a shared `flock` lock to prevent backup and restore operations from racing. Restore passes the held-lock state to its safety-backup invocation.
- Added optional systemd service/timer templates for a daily 02:30 UTC host backup schedule.
- Added a backup environment example with separate encryption and HMAC secrets.

## Required host configuration
1. Set two independently generated high-entropy secrets: `BACKUP_ENCRYPTION_KEY` and `BACKUP_HMAC_KEY`.
2. Store them outside the repository, preferably in a host secret manager or root-readable `/etc/albda3/backup.env` (`chmod 600`).
3. Keep an additional offline copy of both secrets. Loss of either secret prevents verification/decryption of v2 backups.
4. Install the systemd templates only after changing `/opt/albda3` to the actual deployment path. Enable with `systemctl enable --now albda3-backup.timer`.
5. Keep an off-host copy of backup archives and manifests. These scripts still create local backups only; no cloud upload is configured.

## Verification performed in this build environment
- `bash -n` passed for all backup/restore shell scripts.
- Generated a temporary encrypted v2 test archive and successfully verified HMAC, decryption, gzip integrity, and SHA-256 payload checksum.
- Modified a copy of the encrypted archive and confirmed verification rejects it with an authentication failure.
- ZIP archive integrity checked after packaging.

## Not performed / limitations
- No live Docker/MySQL backup or restore was run; no production database was accessed.
- No scheduled systemd timer was installed or enabled.
- Bunny.net video/media objects are not included in MySQL backups. A separate media export/replication process remains required for full disaster recovery.
- Restore imports into the existing database and can leave a partially imported database if MySQL fails mid-import. Run in a maintenance window, keep traffic stopped, and test recovery on staging before production use.
- Legacy v1 backups lack authenticated integrity. They are rejected by default; restore a trusted legacy archive only with `ALLOW_LEGACY_BACKUP=1` and the original encryption key.
- This phase does not claim full production disaster-recovery certification.
