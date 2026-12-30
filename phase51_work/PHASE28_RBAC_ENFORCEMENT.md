# Phase 28 — Complete Route-Level RBAC

## Scope
Every administrative endpoint across `admin.ts`, `auth.ts`, `library.ts`, `qa.ts`, `payments.ts`, `videos.ts`, `exams.ts`, and `subjects.ts` now uses a named permission instead of the broad legacy `requireAdmin` guard.

## Permission groups
- `system.view`: health and sanitized error diagnostics.
- `students.view`: student list and profile.
- `students.delete`, `students.reset_password`, `students.manage_requests`: sensitive student administration.
- `subscriptions.manage`: manual subscription changes.
- `devices.manage`: device approval/rejection.
- `analytics.view`, `activity.view`, `reports.view`: reporting and progress data.
- `content.manage`: subjects, videos, and library resources.
- `exams.manage`: exam administration; `reports.view` gates exam reporting/results.
- `payments.review`: payment review and payment configuration.
- `notifications.send`: notifications.
- `offers.manage`: offers.
- `messaging.manage`: teacher Q&A inbox, replies, and deletion.
- `staff.permissions.manage`: permission catalog and delegated staff grants.
- `audit.view`: audit log access.

## Fail-closed guardrail
The legacy `requireAdmin` middleware now permits only admin accounts without an RBAC profile (the designated legacy super-admin behavior). If a delegated staff account has an RBAC profile, the legacy guard rejects it and requires a named `requirePermission(...)` route guard. Current route scan found no `requireAdmin` use remaining in the route files.

## Password reset
Admin-initiated password reset increments `session_version`, revoking the target account's existing JWT sessions.

## Compatibility
- Existing admin accounts with no RBAC profile remain super-admins for backward compatibility.
- To restrict an admin account, assign its RBAC profile, even if the intended permission list is empty.
- A permission profile with an empty grant list grants no delegated permissions.
- The `*` grant remains a full-access grant and should be reserved for the primary super-admin only.

## Verification
- Static scan: no `requireAdmin` references remain in route files.
- Static permission-catalog check: every permission used by route middleware exists in `STAFF_PERMISSION_CATALOG`.
- ZIP integrity check is performed on the release archive.
- Full TypeScript build and live MySQL authorization tests remain unverified because dependency installation did not complete in the build environment.
