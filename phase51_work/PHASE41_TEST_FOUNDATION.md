# Phase 41 — Test Foundation & Access-Policy Boundary Coverage

## Scope
This phase strengthens the repeatable test foundation using the Node.js 22 native test runner. It does not claim database-backed integration coverage.

## Changes
1. Added `test:policy` to `backend/backend/package.json`, running the pure TypeScript access-policy and library-access tests with Node's built-in type stripping.
2. Added the policy test step to `.github/workflows/backend-check.yml`.
3. Expanded `test/video-access-policy.test.ts` with:
   - matching-stage access across all six supported stages;
   - confirmation that free videos still require publication readiness and learning prerequisites;
   - exact heartbeat boundaries at 5 and 90 seconds;
   - server-side elapsed-time cap behavior.

## Verification performed
- `npm run test:policy`: PASS — 18 tests.
- `npm run test:config`: PASS — 8 tests.
- `node --experimental-strip-types --check src/app.ts`: PASS.
- ZIP integrity (`unzip -t`): PASS after packaging.

## Not verified
- HTTP app tests: NOT RUN successfully. The current extracted environment has no `node_modules`; direct Node execution cannot resolve the `.js` specifier to the TypeScript source, and `tsx` is not installed.
- TypeScript typecheck/build: NOT RUN; `typescript` and `@types/node` are not installed in this workspace.
- MySQL integration, payment concurrency, OTP delivery, Bunny playback, Docker runtime, Nginx runtime, and full E2E: NOT RUN.
- No claim of production readiness is made.

## Next step
Phase 42 should install dependencies from the committed lockfile in a network-enabled CI/runtime, run the full TypeScript build and HTTP tests, then add isolated MySQL-backed integration tests for registration, parent-child isolation, payment, exam attempts, and video-watch sessions.

## Product behavior
Recorded lessons remain the primary lesson format. The optional live-stream entry remains a future-facing UI option only; no live-stream service is introduced.
