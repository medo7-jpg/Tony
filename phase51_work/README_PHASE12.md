# Phase 12 — Server-authoritative exam timer

## Changes
- Added `exam_sessions` table and migration `0008_exam_sessions.sql`.
- Added `POST /exams/:id/start` to create or resume an active session.
- Submission now requires the session UUID and validates ownership, status, and server-side expiry inside a transaction with a row lock.
- Student page starts a server session before loading the exam and submits its session ID.

## Apply
Back up MySQL first, then apply `database/migrations/0008_exam_sessions.sql` once. Do not use `drizzle-kit push` as a substitute for reviewing production migrations.

## Verification status
Static syntax checks are run during packaging. A real MySQL integration test and complete TypeScript typecheck still require installed dependencies and configured database credentials. The server's expiry check is authoritative; the browser countdown is only a display aid.

- Added `GET /exams/ranking/:examId`, restricted to the current student's stage, using the best attempt per student and shared ranks for ties.
