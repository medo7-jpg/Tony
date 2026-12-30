# Phase 26 — Frontend and Deployment Path Repair

## Changes
- Corrected the Nginx static-file mount: Compose mounts only the five actual HTML entry points, avoiding exposure of backend source and environment files.
- Replaced references to non-existent `المبدع_.html` and `لوحه.html` with the real `student.html` and `teacher.html` entry points.
- `/dashboard` now redirects to `/teacher.html`; API authorization remains the security boundary.
- Removed the hard-coded placeholder API origin from `backend/frontend/api.js`; same-origin `/api` is used.
- Removed the unsupported/irrelevant `--frozen-lockfile` option from npm ci in the Dockerfile.
- Corrected deployment script working directory, `.env` location, certificate setup, compose file path, and renewal hook.
- Removed automatic `db:push` from deployment; schema changes must be reviewed and migrated deliberately.
- Kept authentication rate limiting while making its reverse-proxy headers and timeouts consistent.

## Important deployment limitation
The current Nginx configuration still expects valid TLS files at `backend/nginx/ssl/fullchain.pem` and `privkey.pem`. A deployment must provision certificates before starting Nginx. Do not expose the service publicly until the real domain, DNS, TLS certificate, and `.env` secrets are configured.

## Verification status
Static path checks, shell syntax, and Nginx configuration syntax are checked in this phase. Docker is not installed in this build environment, so a live container/MySQL deployment test is not claimed. npm dependency installation timed out, so TypeScript build/typecheck is not yet verified.
