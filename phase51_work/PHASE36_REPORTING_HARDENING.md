# Phase 36 — Reporting and Results Hardening

## Changes

1. Exam summary reports now explicitly include student accounts only, preventing parent/staff accounts from entering academic attempt aggregates if historical or malformed records exist.
2. The all-results admin endpoint is now paginated (default 50, maximum 100) to avoid unbounded result loads and the previous per-result user lookup pattern.
3. Student names and stages are retrieved in one LEFT JOIN with each page of attempts, removing the N+1 query pattern.
4. The response includes pagination metadata (`page`, `pageSize`, `total`, `totalPages`). Existing `results` array remains available for current clients.

## Files changed

- `backend/backend/src/routes/exams.ts`

## Database

No migration required.

## Validation

- Source-level review completed.
- ZIP integrity checked after packaging.
- TypeScript build and MySQL integration tests were not run in this environment; do not treat this phase as production-certified.
