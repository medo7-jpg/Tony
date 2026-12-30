# Phase 30 — Data Isolation and Per-User Notification State

## Changes
- Added `notification_reads`, a per-user receipt table for shared and stage notifications. One student marking a shared notification as read no longer marks it read for every other student.
- Notification list and read endpoints now calculate read state from the authenticated user's receipt rows.
- `read-all` and single-read use an upsert keyed by `(user_id, notification_id)`.
- Admin user-detail responses now omit password hashes, OTP hashes, reset-code hashes, attempt counters, session version, and expiry fields.
- Parent overview no longer exposes internal `adminNote` values from payment review records.
- Board access for delegated admin/staff accounts is now permission-scoped through `boards.manage`; without that grant they can only see/edit their own boards. Student ownership and same-stage shared-board visibility remain intact.

## Migration
Run `database/migrations/0017_notification_read_receipts.sql` after migrations 0015 and 0016. The migration clears ambiguous legacy `read_at` values for shared notifications because the previous global timestamp cannot identify which user read the item.

## Permission
`boards.manage` was added to the Phase 25/28 staff permission catalog. Existing legacy super-admin accounts retain full access. Delegated staff need this grant for cross-owner board management and stage-wide sharing.

## Verification
- Static TypeScript syntax transpilation: run for all source files.
- RBAC permission catalog check: all route-level permission keys exist.
- Archive integrity: run `unzip -t` on the release ZIP.
- Live MySQL migration, concurrent notification read tests, and parent/student isolation integration tests remain required before production.
