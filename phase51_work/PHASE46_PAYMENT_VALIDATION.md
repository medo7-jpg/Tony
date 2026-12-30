# Phase 46 — Payment Workflow Validation

## Scope
Hardened the existing Vodafone Cash receipt workflow without changing the manual teacher/admin approval model or the student-facing monthly subscription flow.

## Changes
1. Added strict Egyptian mobile-number validation and normalization for transfer contact numbers. Local `01XXXXXXXXX`, `+201XXXXXXXXX`, and `00201XXXXXXXXX` formats normalize to the local form before storage.
2. Centralized monthly-price validation and reused it in the admin configuration endpoint.
3. Payment status transitions are now explicit: only `pending` can transition to `accepted` or `rejected`; repeating the same target state is idempotent, while reversing a terminal state is a conflict.
4. Admin payment configuration updates now run in one database transaction, preventing partial updates when multiple settings are submitted together.
5. Empty admin configuration updates are rejected.
6. Added focused unit tests for phone normalization, price validation, and payment-state transitions; included them in `test:policy`.

## Validation performed
- Payment policy tests: 3/3 passed.
- Combined payment, parent, video, and library policy tests: 23/23 passed.
- Deployment configuration tests: 8/8 passed.
- Node TypeScript syntax checks for modified payment route and policy module: passed.
- ZIP integrity: checked after packaging.
- Full TypeScript typecheck: attempted, blocked because `@types/node` is missing from the installed dependency tree (`TS2688`).
- MySQL transaction/concurrency tests and Bunny Storage integration: not run; no live test database or Bunny credentials were used.

## Known follow-up risks
- Receipt images currently use the configured Bunny CDN URL. If that Pull Zone is public, proof images may be accessible to anyone who obtains the URL. Production should move receipts to a private storage zone or use an authenticated, short-lived access mechanism before storing real payment proofs.
- Exact-file SHA-256 reuse detection does not detect edited/cropped copies of the same receipt. Teacher review remains required; no automated bank-transfer verification is claimed.
- A failed database insert after a successful Bunny upload can leave an orphaned receipt if remote deletion also fails. A reconciliation/cleanup job remains future work.

## Deployment notes
- No database migration was added.
- Run `npm ci`, `npm run check`, and `npm run test:policy` in CI or a staging environment with the lockfile before deployment.
- Verify private access controls for the Bunny receipts zone before accepting real student proofs.
