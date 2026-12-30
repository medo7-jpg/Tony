# Phase 44 — Account Lifecycle Hardening

## Changes

- Extracted shared authentication request schemas into `backend/backend/src/lib/authSchemas.ts`.
- Canonicalized email addresses with trim + lowercase before registration, login, password recovery, and parent linking lookups.
- Enforced 8–128 character passwords for student/parent registration, password reset, and authenticated password changes.
- Bounded device identifiers and normalized user-entered names/phone strings.
- Made initial account + approved-device creation atomic for student and parent registration.
- Made cleanup after OTP delivery failure atomic, preventing a half-deleted registration record.
- Changed OTP resend ordering so the currently valid code is not replaced until the delivery provider accepts the replacement.
- Updated the student registration and password-change UI to match the 8-character backend policy.
- Added focused schema tests for email canonicalization, supported stages, password bounds, device IDs, OTP shape, and recovery schemas.

## Validation performed

- `npm run test:config`: **8/8 passed**.
- `npm run test:policy`: **18/18 passed**.
- Node TypeScript syntax checks for `authSchemas.ts`, `auth.ts`, and the new schema test: passed.
- `node --check backend/frontend/api.js`: passed.
- Full TypeScript / HTTP test suite: **not run**. Dependency installation timed out and `tsx` is unavailable in this environment.
- New Zod schema tests: added but **not executed**, because `zod` could not be installed in this environment.
- MySQL integration: **not run**; no test database connection was configured.

## Important deployment notes

- Deploy the frontend and backend together: the password minimum is now 8 characters.
- Existing passwords shorter than 8 characters remain usable for login; the new minimum applies when creating or changing a password.
- Configure `OTP_DELIVERY_URL` and `OTP_DELIVERY_SECRET` in production. OTP delivery remains a server-to-server integration and is not simulated by these tests.
- The registration transaction requires the configured MySQL database and has not been exercised against a live test database in this environment.
