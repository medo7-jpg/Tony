# Phase 50 — Platform HTTP Boundary Regression Tests

## Scope
This phase adds route-level regression coverage to the real Hono application mounted by `createApp()`/`app.request()`. It does not claim authenticated end-to-end workflows or database-backed business-flow coverage.

## Changes
- Added a protected-module GET matrix covering videos, exams, payments, Q&A, boards, library, notifications, subjects, and admin system health.
- Asserted anonymous requests are rejected with HTTP 401, JSON error bodies, and request correlation IDs.
- Added anonymous POST checks for payment submission, asking the teacher, and notification read-all to ensure unauthenticated writes are rejected before mutation.
- Kept all existing route implementations and database schema unchanged.

## Verification
- Archive integrity: verified with `unzip -t` before modification.
- TypeScript syntax check: run with Node's `--experimental-strip-types --check` on the modified test file.
- Full HTTP test execution: not run in this environment because project dependencies (`hono`, `drizzle-orm`, `tsx`, etc.) are not installed in `backend/backend/node_modules`.
- Typecheck/build and MySQL integration: not run.

## Remaining work
Authenticated role-matrix tests and true staging E2E flows still require a seeded, isolated MySQL test database and test identities. No claim is made that payment, exam submission, parent linking, Bunny playback, or notification workflows were exercised end-to-end in this phase.
