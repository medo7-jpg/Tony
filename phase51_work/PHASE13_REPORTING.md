# Phase 13 — Grade reports and performance analytics

## Delivered

- Added `GET /api/exams/admin/reports/summary` (admin only).
  - Optional `stage` and `examId` filters.
  - Aggregates attempts, unique students per exam, passed attempts, average percentage, highest percentage, and pass rate per exam.
  - Uses SQL aggregation rather than loading every attempt into application memory.
- Added `GET /api/exams/admin/reports/student/:studentId` (admin only).
  - Returns a student's aggregate attempt count, pass/fail counts, and average percentage.
  - Returns a paginated attempt history (`page`, `pageSize`, maximum 100 per page).
  - Includes best result per exam within the currently returned page; this field is deliberately named `bestAttemptsInPage` to avoid implying an all-time calculation.
- Added a performance summary table to the teacher's grades screen, filtered by the selected stage.
- Added indexes for user/exam attempt history in migration `0009_exam_reporting_indexes.sql` and the Drizzle schema.

## API examples

- `GET /api/exams/admin/reports/summary`
- `GET /api/exams/admin/reports/summary?stage=sec_1`
- `GET /api/exams/admin/reports/summary?examId=<exam-uuid>`
- `GET /api/exams/admin/reports/student/<student-uuid>?page=1&pageSize=50`

All report endpoints require an authenticated admin session. Student IDs are checked against `role='student'` before returning a report.

## Database migration

Back up MySQL before applying `database/migrations/0009_exam_reporting_indexes.sql`. If the indexes already exist, inspect `information_schema.statistics` and do not blindly run the migration again.

## Verification

- TypeScript syntax transpilation: 21/21 source files passed.
- JavaScript syntax: all five HTML pages passed `node --check` on their inline scripts.
- ZIP integrity: passed.
- Full TypeScript typecheck/build: not verified. The environment has no installed project dependencies and global `tsc` stops at missing `@types/node` (TS2688).
- MySQL integration and browser/API end-to-end tests: not run. The migration and SQL aggregation must be tested against the target MySQL version before production.

## Remaining limitations

- No subject-level grouping in the aggregate report yet; the current endpoint groups by exam and can filter by stage or exam.
- The teacher's existing manual-grade controls remain placeholders; this phase reports on recorded exam attempts only.
- The UI's current legacy grade table still uses the existing results endpoint. The new summary is an additional report, not a replacement for that table.
