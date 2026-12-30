# Phase 21 — Advanced Student Activity Analytics

## Scope
This phase adds teacher-facing aggregate analytics on top of the automatic activity records introduced in Phase 20. It does not add manual attendance or a second activity database.

## Backend
- Added `GET /api/admin/activity-analytics?days=7|30|90&stage=<stage>`.
- Admin-only endpoint; validates the requested stage and reporting window.
- Aggregates student login events, video watch sessions, and exam attempts.
- Returns totals, daily activity buckets, the 20 most active students, and up to 100 students with no activity in the last seven days.
- Reports the full inactive-student count separately from the capped detail list.
- Does not return passwords, emails, phone numbers, answers, or raw event payloads.
- No new database migration is required. It uses Phase 20 tables created by `0013_student_activity_timeline.sql` and the existing exam-attempt table.

## Teacher interface
- Added a reporting window selector (7/30/90 days).
- Reuses the existing stage filter.
- Displays active/inactive counts, logins, watched minutes, exam attempts, average exam percentage, and activity rate.
- Displays daily activity bars, a student activity ranking, and the inactive-student follow-up list.

## Existing parent/student reporting
The existing parent activity endpoint continues to enforce the explicit `student_parents` relationship. Parent detail view already displays the student's activity timeline, video sessions, exam sessions, and all returned attempts. Teacher individual activity timeline remains available.

## Verification
- Inline JavaScript syntax checks: all five HTML pages passed (5 scripts checked).
- TypeScript transpilation syntax checks: all 21 backend TypeScript files passed.
- ZIP integrity: checked with `unzip -t`.
- Full TypeScript type-check and database/API integration were not run because project dependencies are not installed in this working directory and no MySQL service is connected.

## Interpretation limits
- Activity is inferred from server-recorded events and watch heartbeats; it cannot prove that a student was continuously attentive to a screen.
- A forced browser/device shutdown may not produce a logout event.
- The activity ranking is a comparative engagement indicator, not a grade or academic ability ranking.
