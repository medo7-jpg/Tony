# AlMobde3 — Phase 47

Phase 47 hardens race conditions between exam starts, submissions, and teacher edits/deletions. See `PHASE47_EXAM_CONCURRENCY_HARDENING.md` for implementation details and verification limitations.

No database migration is required. Install dependencies using the lockfile, run `npm run test:policy`, `npm run test:config`, `npm run typecheck`, and the MySQL integration suite against a disposable test database before release.

## Checks executed in this workspace
- `node --experimental-strip-types --check src/routes/exams.ts`: passed.
- `npm run test:policy`: 23/23 passed.
- `npm run test:config`: 8/8 passed.
- `npm run typecheck`: blocked by missing `@types/node` (`TS2688`).
- `node --experimental-strip-types --test test/http-app.test.ts`: not runnable directly because the test imports TypeScript source through `.js` specifiers; the normal `tsx` runner is not installed completely in this workspace.
