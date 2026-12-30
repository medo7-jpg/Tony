# Phase 21 — Installation

1. Replace the previous project files with this package, preserving your production `.env` file.
2. Ensure Phase 20 migration `database/migrations/0013_student_activity_timeline.sql` has already been applied. Phase 21 adds no new migration.
3. Install backend dependencies in `backend/backend` using `npm ci`.
4. Run `npm run typecheck` and `npm run build` in `backend/backend`.
5. Restart the API and open the teacher dashboard's student progress/report area.
6. Choose 7, 30, or 90 days and optionally filter by study stage.

The new API endpoint is `GET /api/admin/activity-analytics?days=30` with optional `stage`.

Do not treat the analytics ranking as an academic ranking. It is based on recorded platform engagement.
