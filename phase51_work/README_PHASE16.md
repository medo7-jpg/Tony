# AlMbda3 — Phase 16

This release adds server-backed student lesson-progress reports to the teacher dashboard.

See `PHASE16_STUDENT_PROGRESS.md` for endpoint details, migration instructions, checks, and limitations.

Before deployment, apply `database/migrations/0011_video_progress_indexes.sql`, configure the existing environment variables, install backend dependencies, and run the full typecheck/build plus authenticated integration tests.
