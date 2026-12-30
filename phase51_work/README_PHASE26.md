# Phase 26 — Deployment and Frontend Routing Fixes

## What changed
1. Nginx now serves the real `student.html` as `/` instead of the missing `المبدع_.html`.
2. Docker Compose mounts only the five real HTML files into Nginx. It does not expose the repository, backend source, or `.env` through the static web root.
3. `/dashboard` redirects to the real `teacher.html`; the old `لوحه.html` target was not present.
4. `backend/frontend/api.js` uses same-origin `/api` instead of a placeholder domain.
5. Nginx auth/API proxy blocks no longer contain duplicate timeout directives; auth retains a stricter rate limit.
6. Dockerfile uses `npm ci` correctly.
7. `deploy.sh` now works from `/opt/albda3/backend`, reads the correct `.env.example`, checks placeholder secrets, provisions TLS, uses the correct Compose file path, and does not run a potentially destructive `db:push` automatically.
8. Backend README structure and deployment instructions now match the actual archive layout.

## Verification performed
- `bash -n backend/deploy.sh`: passed.
- `nginx -t`: passed using a temporary local upstream and temporary test certificate. The real Docker upstream `api` and production certificate must be present in deployment.
- Static assertions for all five mounted HTML files and Nginx entry points: passed.
- `npm ci` did not finish within the available execution window; TypeScript typecheck/build remain unverified.
- Docker is not installed in this environment; no live Compose/MySQL test was performed.

## Still open — not fixed by Phase 26
- Complete RBAC enforcement across every administrative endpoint.
- JWT revocation/session versioning and password-change invalidation.
- Real OTP delivery provider and password recovery flow.
- Robust device binding (browser localStorage alone is not device identity).
- Upload streaming/memory behavior for large files.
- Migration baseline/reconciliation and real backup/restore integration tests.
- Persistent production monitoring/error logs and data-isolation integration tests.

Do not treat this phase as a production security sign-off. Continue with Phase 27 (authentication/session hardening) and Phase 28 (complete RBAC enforcement), then integration testing.

## Next phase
Phase 27 adds database-backed JWT session version checks, account-wide logout revocation, and password-change revocation. Apply `database/migrations/0015_session_revocation.sql` before deploying Phase 27.
