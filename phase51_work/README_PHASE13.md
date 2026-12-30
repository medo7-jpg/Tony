# AlMobde3 — Phase 13

This package continues Phase 12 and adds teacher-facing exam performance analytics and paginated individual student reports.

1. Back up the database.
2. Apply `database/migrations/0009_exam_reporting_indexes.sql` after checking whether the indexes already exist.
3. Install backend dependencies with `npm ci` in `backend/backend`.
4. Run `npm run typecheck` and `npm run build`.
5. Start the API against a staging MySQL database and test the endpoints listed in `PHASE13_REPORTING.md` with an admin account.

Do not treat this package as production-certified until the full typecheck, MySQL integration tests, and browser tests pass.
