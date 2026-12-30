# Phase 35 — Exam Integrity and Grade Visibility

## Changes

1. **Concurrent session creation:** `POST /api/exams/:id/start` now locks the student row inside a transaction before checking/creating an active session. Concurrent starts for the same student and exam resume the same active session instead of creating parallel active sessions.
2. **Expired sessions:** stale active sessions for that student/exam are marked expired before a new session is created.
3. **Atomic start activity:** the `exam_started` activity event is inserted in the same transaction as the session.
4. **Answer validation:** submitted option IDs must belong to the corresponding question. Unknown question IDs and invalid option IDs are rejected with HTTP 400.
5. **Atomic submission activity:** attempt insertion, session transition to `submitted`, and `exam_submitted` activity event now commit or roll back together.
6. **Protect live exam sessions:** teacher exam updates/deletes are rejected with HTTP 409 while a non-expired active session exists, avoiding mid-exam content changes.
7. **Student grade visibility:** failed attempts remain stored for teacher/admin reporting, but are excluded from the student grade summary and `/api/exams/results/my` until a passing attempt exists.

## Files changed

- `backend/backend/src/routes/exams.ts`

## Database

No migration added. Existing `exam_sessions` and `exam_attempts` structures are reused. The row-lock strategy depends on MySQL tables using InnoDB.

## Validation status

- ZIP integrity: checked after packaging.
- TypeScript compile: **not completed**. `tsc --noEmit` stops because `@types/node` is not installed in this workspace (`TS2688`). `npm ci` did not finish before the execution timeout.
- MySQL concurrency/integration tests: not run; no connected test database was available.
- Browser end-to-end exam test: not run.

## Deployment notes

1. Deploy the backend code with dependencies installed using the repository lockfile (`npm ci`).
2. Confirm MySQL tables are InnoDB.
3. Run the existing migrations in order; no new migration is required for this phase.
4. Before production, run integration tests for simultaneous start requests, simultaneous submit requests, expiry boundaries, exam edit during an active session, and student/teacher grade visibility.
