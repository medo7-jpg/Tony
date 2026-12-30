# Phase 49 — Video Progress and Watch Session Hardening

## Scope
This phase continues from the supplied Phase 48 archive. It focuses on server-recorded lesson progress and concurrent watch-session updates. No database schema migration was required.

## Changes
- Added a pure `calculateVideoProgress` policy that sanitizes counters, caps progress at a known video duration, and applies the existing 90% completion threshold.
- Moved heartbeat accounting into a MySQL transaction and locks the active watch-session row and the student's video-view row with `SELECT ... FOR UPDATE` through Drizzle.
- Re-reads authoritative session/view state under lock before calculating elapsed time. Concurrent heartbeats therefore serialize; a second request sees the updated heartbeat timestamp rather than adding the same interval again.
- Updates the session, aggregate video view, completion event, and completion notification in the same transaction.
- Makes session closure transactional and locks the session before closing it, so close and heartbeat requests cannot both account the same interval.
- Added four unit tests for duration caps, 90% completion, one-time completion transitions, and invalid/negative counters.

## Verification
- `node --experimental-strip-types --check backend/backend/src/routes/videos.ts`: passed.
- `node --experimental-strip-types --check backend/backend/src/lib/videoAccessPolicy.ts`: passed.
- `node --experimental-strip-types --test backend/backend/test/video-access-policy.test.ts`: 17/17 passed.
- `npm run test:policy`: 27/27 passed across payment, parent access, video access/progress, and library policies.
- `npm run test:config`: 8/8 passed.
- `npm run typecheck`: not completed; the environment is missing `@types/node` (`TS2688`).
- MySQL concurrency/integration tests: not run; no configured test database was available in this run.

## Remaining validation before production
Run the TypeScript typecheck/build and concurrent heartbeat/session-close integration tests against a dedicated MySQL test database. Confirm the deployed MySQL isolation/locking behavior and verify activity totals against real session records.
