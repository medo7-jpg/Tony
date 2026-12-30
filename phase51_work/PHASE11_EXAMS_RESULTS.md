# Phase 11 — Exam integrity and results

## Implemented

- Validated question payloads at creation/update and when reading persisted JSON.
- Enforced unique question IDs and unique option IDs, and verified that each correct-option ID belongs to its question.
- Added limits for question count, text lengths, option count, and points per question.
- Kept answer keys out of the student-facing exam retrieval response.
- Rejected submitted answer IDs that do not belong to the selected exam; missing answers are graded as unanswered.
- Kept grading entirely on the server; the client cannot submit a score, percentage, or pass flag.
- Preserved unlimited attempts and allocated attempt numbers while holding a transaction lock on the student's user row, preventing concurrent submissions from receiving the same attempt number.
- Added `exam_snapshot` to each new attempt so later edits to an exam do not erase the exact question set used for that attempt.
- Validated that a selected subject belongs to the exam's selected stage.
- Added existence checks before exam update/delete operations.

## Database migration

Apply `backend/backend/drizzle/0003_exam_integrity/migration.sql` after taking a database backup. It adds a nullable JSON `exam_snapshot` column to `exam_attempts`. Existing attempts remain readable; their snapshot is `NULL` because the historical exam definition cannot be reconstructed reliably from current exam records.

## Checks performed

- TypeScript transpile/syntax check: 21 source files, zero syntax diagnostics.
- Full TypeScript typecheck/build: **not completed**. `npm ci` timed out and the environment is missing `@types/node`; `tsc --noEmit` stops with TS2688.
- MySQL migration and transaction/locking behavior: **not run against a live database**.
- End-to-end browser/API exam flow: **not run**.

## Known remaining work

- Add server-side exam sessions with `startedAt`/`expiresAt` to enforce `timeMin`. Currently `timeMin` is metadata returned to the client; the server does not yet enforce a deadline.
- Add a proper exam version/snapshot workflow for attempts created before this migration if historical review is required; old snapshots cannot be inferred safely.
- Add integration tests for concurrent submissions, subscription expiry, stage isolation, and lesson-gate enforcement.
- Confirm the teacher UI sends the validated question shape and includes UUID `subjectId`/`linkedVideo` values where used.

This phase is not a production-readiness certification.
