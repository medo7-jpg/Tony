# Phase 47 — Exam concurrency and grading consistency

## Scope
This phase hardens the existing server-timed exam flow without changing the student-facing exam format or the unlimited-attempts policy.

## Changes
- Student exam start now locks the exam row before allocating/resuming a session and verifies the exam revision (`updatedAt`) still matches the version loaded for the request.
- The server uses the locked exam's `timeMin` when calculating the session deadline.
- Submission locks the exam row before locking the session and rejects a stale exam revision with HTTP 409. This prevents grading an in-progress attempt against content that changed after the request loaded the exam.
- Teacher exam updates and deletes now perform the active-session check and mutation inside one database transaction while holding the exam row lock.
- Start, submit, update, and delete use a consistent exam-first lock order to reduce check-then-write races and deadlock risk.
- Existing server-side grading, session expiry, one-time session submission, unlimited attempts, and failed-attempt retention are preserved.

## Verification
- `npm run test:policy`: 23/23 passed.
- `npm run test:config`: 8/8 passed.
- `npm run typecheck`: not completed; environment is missing `@types/node` (`TS2688`).
- MySQL concurrency/integration tests: not run; no configured test database was available.
- No claim is made that concurrent DB behavior has been proven without running against MySQL 8.

## Deployment note
Deploy the backend code together with the existing Phase 46 database schema. This phase adds no schema migration. Run the full CI workflow and MySQL integration tests against a disposable staging database before production deployment.
