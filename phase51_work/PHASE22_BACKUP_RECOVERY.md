# Phase 22 — Database Backup & Recovery

## Delivered
- `backend/scripts/backup.sh`: MySQL logical dump using `mysqldump --single-transaction`, gzip validation, OpenSSL AES-256-CBC encryption with PBKDF2-HMAC-SHA256 (250,000 iterations), SHA-256 manifest, restrictive file permissions, and retention.
- Retention policy: latest 7 daily backups and one weekly recovery point for each of the latest 4 ISO weeks.
- `backend/scripts/restore.sh`: decrypts and validates the archive before prompting for the exact database name; creates a fresh encrypted safety backup before importing. Restore is a host-side CLI operation, not an HTTP/API endpoint.
- `backend/.env.backup.example`: documents the backup secret without containing a usable secret.
- `.gitignore`: excludes backup material and manifests.

## Security and operational notes
- Configure `BACKUP_ENCRYPTION_KEY` through a secret manager or protected shell environment. Keep a separate copy in an approved password manager/offline secret store; losing it makes encrypted backups unrecoverable.
- Keep backup storage outside the application host as an additional off-site copy. The included scripts create local copies only; they do not upload to cloud storage.
- MySQL dump includes database objects and data. Bunny.net media objects are not copied: only database references/metadata are covered. Media backup requires a separately configured Bunny Storage API export/synchronization workflow and credentials.
- Do not expose the backup directory through Nginx or the frontend.
- Run backup on a schedule using the host's cron/systemd timer. The script must be run from the host with Docker Compose available and `backend/.env` configured.
- A restore is destructive. It requires `--confirm`, interactive exact database-name confirmation, and a successful pre-restore backup. Test recovery on a staging database first.
- `--single-transaction` gives a consistent snapshot for InnoDB tables; non-transactional tables, if any, need separate operational planning.

## Not performed
No live MySQL dump, restore, Bunny export, production database modification, or cloud upload was performed in this development phase. These require the deployment environment and secrets.
