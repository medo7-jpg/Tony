# Phase 54 — Staff permission-aware UI

## Changes
- `/auth/me` now returns the current staff permission grants and an explicit `legacySuperAdmin` compatibility flag. Non-admin accounts receive an empty permission list.
- The teacher dashboard loads current grants from the server after login and on auto-login; it does not infer grants from JWT claims or browser storage.
- Dashboard navigation is filtered by the matching permission keys. Calling `go()` for a hidden section is also blocked client-side.
- The initial dashboard page falls back to the first permitted section so a delegated staff account without `analytics.view` is not left on an inaccessible page.
- Library upload/edit/delete controls are shown only to legacy super-admins or staff with `content.manage`; view-only library access remains available according to backend stage rules.
- Library and board prefer the dedicated teacher session token over a stale student token when both exist.
- The board remains available to staff for their own permitted board work; global board-management restrictions remain enforced by the backend.

## Verification
- Inline JavaScript syntax: 5/5 HTML pages passed.
- Shared API client syntax: passed.
- Policy tests: 32/32 passed.
- Deployment config + frontend API tests: 14/14 passed.
- ZIP integrity: verified after packaging.

## Limitations
- No live MySQL/browser/deployed-server test was run.
- Dependencies are not installed in this workspace; TypeScript typecheck/build were not run.
- UI visibility is not a security boundary. Backend permission middleware remains authoritative. Some legacy broad-admin endpoints may still need dedicated permission mapping in a later phase.
