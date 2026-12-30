# Phase 27 — JWT Session Revocation

## Changes
- Added `users.session_version` with a default of zero.
- Access JWTs now carry the session version and fixed issuer/audience claims.
- Every authenticated request checks the current account in MySQL, including verification status, current role, and session version. Old tokens without the new claims are rejected and require a fresh login.
- Logout increments the account session version, revoking all previously issued sessions for that account.
- Password change increments the session version, revoking existing sessions after the password changes.
- Admin and student middleware use the same current-account validation, so stale role claims are not trusted.

## Migration
Run `database/migrations/0015_session_revocation.sql` once against the target MySQL database before deploying the API. Back up the database first. Do not use `db:push` as a substitute for this reviewed migration.

## User-visible behavior
- Deploying this phase forces existing users to log in again once.
- Logging out invalidates sessions on all devices for that account.
- Changing the password also requires logging in again.

## Limitations
- This is account-wide revocation, not per-device session management.
- A database lookup is now required for each authenticated request; monitor DB latency and connection-pool capacity.
- Password reset/forgot-password is not implemented in this phase.
- Device IDs remain client-controlled identifiers and are not cryptographic device attestation.

## Verification
Static source review performed. A live MySQL migration/integration test and full dependency-backed TypeScript build were not run in this environment. Run `npm ci`, `npm run typecheck`, and `npm run build` in `backend/backend` after applying the migration to a test database.
