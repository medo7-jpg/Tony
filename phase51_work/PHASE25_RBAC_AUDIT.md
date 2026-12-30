# Phase 25 — Staff RBAC and Administrative Audit

## Delivered
- Added `staff_user_permissions` and `admin_audit_logs` schema definitions.
- Added migration `0014_staff_permissions_audit.sql`.
- Added permission middleware with explicit grants for selected high-impact operations:
  - `students.delete`
  - `students.reset_password`
  - `subscriptions.manage`
  - `notifications.send`
- Added admin APIs to inspect the permission catalog, inspect/update staff permissions, and read recent audit records.
- Added audit events for permission changes, student deletion, password reset, and subscription updates.
- Legacy admin accounts without an RBAC profile remain super-admins for backward compatibility. Once a profile is applied, the staff account is restricted to its explicit grants. An internal `rbac.profile` marker allows an intentionally empty permission set to mean no delegated permissions.

## Security notes
- This phase does not create new staff login credentials or alter the existing `users.role` enum.
- Only accounts whose authenticated token role is `admin` can be managed as staff.
- Permission management is self-change protected; an admin cannot change their own grants through this endpoint.
- Audit log reads and permission management remain admin-only. The audit API is read-only.
- Existing endpoints not yet wrapped in `requirePermission` continue to use legacy `requireAdmin`; this is a staged migration, not a claim that every admin endpoint is already permission-scoped.
- Audit data intentionally excludes passwords, tokens, request bodies, and uploaded file contents.

## Migration
Run `database/migrations/0014_staff_permissions_audit.sql` against the target MySQL database before deploying the updated API.

## Verification
Static source checks and archive integrity checks are recorded in `README_PHASE25.md`. No live MySQL integration test was performed in the build environment.
