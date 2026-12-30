# Phase 42 — Integration Test Harness

## Changes
- Added a MySQL 8 service to the backend GitHub Actions workflow with a health check.
- Added `test:db` and a database connectivity smoke test that verifies `SELECT 1` and the selected database name, and always closes its connection.
- Kept the existing TypeScript, HTTP, configuration, and access-policy test steps in CI.

## Local verification in this environment
- `npm run test:config`: 8 passed (deployment configuration suite only).
- `npm run test:policy`: 18 passed.
- `npm run test:db`: not executable locally because the interrupted install left `mysql2` unavailable; the test is configured to run in CI where `npm ci` installs dependencies.
- `npm test`: could not start because `tsx` was not installed.
- `npm ci`: timed out; npm registry requests failed with `EAI_AGAIN`, so dependencies could not be installed.
- TypeScript typecheck/build, HTTP integration tests, and MySQL smoke test were not executed locally.
- ZIP integrity check passed.

## Scope and limitations
The MySQL CI service and smoke test are now configured, but this does not yet prove migrations or full business flows against MySQL. The existing migrations begin at `0004` and include ALTER statements against pre-existing core tables, so applying them to a blank CI database would be unsafe without the original baseline schema. Registration, parent linking, payments, exams, and video workflows still need dedicated seeded integration tests.
