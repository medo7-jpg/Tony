# Phase 12 — Exam timing and session integrity

- Exam attempts now require a server-created session.
- The server computes `expiresAt` from its own clock and exam duration.
- A session can be submitted once; duplicate or foreign session IDs are rejected.
- Expired sessions are marked `expired` and submissions receive HTTP 409.
- A still-active session can be resumed after page refresh, preserving the original deadline.
- Migration: `database/migrations/0008_exam_sessions.sql`.

The UI countdown is not trusted for grading or deadline enforcement.

- Added a stage-restricted ranking endpoint based on each student's best attempt; ties share the same rank.
- The student countdown now uses the server-issued expiry timestamp, so resuming an exam does not reset the visible timer.
