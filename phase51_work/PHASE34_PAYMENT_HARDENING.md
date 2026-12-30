# Phase 34 — Payment and Subscription Hardening

## Scope
Reviewed and updated `backend/backend/src/routes/payments.ts` in the Phase 33 project. Existing payment UI, Vodafone Cash workflow, receipt storage, and monthly subscription model were preserved.

## Changes
1. **Concurrent student submissions:** payment submission now acquires a MySQL row lock on the student's user record, then re-checks active subscription and pending payment state inside the same transaction before inserting. The previous pre-check remains only as a fast UX path.
2. **Submission/approval serialization:** approval acquires locks in the same user-then-payment order as submission and re-reads the payment under lock. This prevents a concurrent submit from slipping through while approval activates the month.
3. **Duplicate activation guard:** approval checks for an already-active subscription for that student/month under a locking read. A second payment cannot overwrite the active subscription's payment reference or trigger a second activation.
4. **Atomic acceptance effects:** payment status, subscription upsert, legacy `users.paidMonth` update, and success notification are now committed in one DB transaction.
5. **Atomic rejection effects:** rejection status, admin note, and warning notification are now committed in one DB transaction.
6. **Price configuration validation:** admin updates reject zero, negative, malformed, or excessive-precision monthly prices; phone and platform name fields have bounded lengths.
7. **Deterministic payment status:** student status lookup now orders same-month payment records by newest creation time.
8. **Receipt reuse:** retained SHA-256 receipt digest and unique DB index as the final protection against identical receipt reuse, including cross-user races.

## Validation performed
- ZIP input integrity check: passed before extraction.
- Modified TypeScript file transpilation/syntax diagnostics: 0 diagnostics.
- Dependency installation attempt: timed out; no complete local dependency tree was available, so full `tsc`, application build, and automated test suite were not run.
- No live MySQL or Bunny Storage credentials were available; transaction behavior and remote upload/delete behavior were not integration-tested.

## Deployment notes
- No schema migration is introduced in this phase.
- Deploy during a maintenance window if possible and ensure MySQL tables use InnoDB so `SELECT ... FOR UPDATE` and transactions provide row-level locking.
- Verify the `payments_receipt_hash_unique` index from migration `0006_payment_receipt_hash.sql` exists before relying on duplicate-proof protection.
- Run the backend typecheck/build and the payment concurrency integration tests against a disposable MySQL database before production deployment.

## Remaining risks / follow-up
- Receipt upload happens before the DB transaction. If the DB is unavailable after upload and cleanup also fails, an orphaned Bunny object may remain; a periodic orphan-receipt cleanup process is not implemented here.
- Payment acceptance remains a manual teacher/admin decision; the platform does not verify Vodafone Cash transfers directly.
- Payment amount is snapshotted from the current configured monthly price at submission time; historical rows are not rewritten when price changes.
