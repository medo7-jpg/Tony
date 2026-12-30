# Phase 43 — Authentication HTTP validation tests

## Scope
Added real HTTP-level tests against the mounted Hono application for request validation on student registration, parent registration, and login.

## Coverage
- Unsupported student stage is rejected before database access.
- Malformed student email is rejected before database access.
- Short student password is rejected before database access.
- Missing student device identifier is rejected before database access.
- Malformed parent email is rejected before database access.
- Missing login device identifier is rejected before database access.

These tests exercise the actual route middleware and Zod validators. They do **not** prove successful registration, OTP delivery, password persistence, device persistence, parent linking, or transaction behavior; those require a disposable MySQL database and configured OTP test adapter.
