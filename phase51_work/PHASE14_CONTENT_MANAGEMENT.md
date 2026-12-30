# Phase 14 — Content Catalog and Teacher Management

## Delivered

- Added month (`YYYY-MM`) and ordering metadata to exams and PDF library resources.
- Added composite lookup indexes for subject/month/order on exams and library resources.
- Added a teacher-only `GET /api/exams/admin/all` endpoint for listing the full exam catalog without relying on the student endpoint.
- Extended exam creation and update validation to accept subject, month, order, and linked-video metadata; linked videos must belong to the same stage and, when a subject is selected, the same subject.
- Student exam and video feeds now return subject names and month metadata, sorted by month, subject, and order.
- Video upload/update now validates month format and keeps the existing stage/subject relationship checks.
- PDF library upload/update/list now supports month and order metadata, optional subject filtering, and subject names.
- Added teacher UI controls for exam subject/month/order, filtered linked-video choices, and a subject manager to add, rename, deactivate, and reactivate subjects by stage.
- Updated student-facing lesson and exam cards to show subject and month metadata.
- Updated the PDF library upload form and resource cards to show subject/month/order.

## Database migration

Apply `database/migrations/0010_content_catalog.sql` after migrations 0004–0009 in the existing database. It adds nullable month columns and order columns with a default of zero; existing records are retained.

## Validation performed

- Inline JavaScript syntax check: student, teacher, parent, board, and library pages passed `node --check`.
- TypeScript transpile/syntax validation: all 21 backend TypeScript source files passed `transpileModule`.
- Full `tsc --noEmit` was attempted but could not run because the dependency install did not complete and `@types/node` is unavailable in the working environment (TS2688).
- No live MySQL migration, API integration, Bunny upload, or browser end-to-end test was possible in this environment.

## Remaining before production

- Apply migrations to a staging database and run full TypeScript typecheck/build with installed dependencies.
- Test role-based endpoints with real student/admin accounts.
- Verify existing rows and migration order in the target database.
- Add richer edit/reorder controls for existing videos, exams, and library entries; this phase establishes the metadata and listing foundations but does not claim complete CRUD polish for every content type.
