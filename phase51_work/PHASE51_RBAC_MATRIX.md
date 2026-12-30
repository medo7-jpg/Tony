# Phase 51 — Staff RBAC Matrix

## Scope
Centralize and test the authorization decision used by `requirePermission` and the legacy broad admin guard.

## Changes
- Added `backend/backend/src/lib/staffPermissionPolicy.ts` as a pure policy function.
- `requirePermission(permission)` now delegates its role/profile/grant decision to `canStaffPerform`.
- `requireAdmin` now delegates the legacy-super-admin boundary to `canUseLegacyAdminGuard`.
- Added `backend/backend/test/staff-permission-policy.test.ts`.
- Added the new test to `npm run test:policy`.

## Authorization matrix
| Account | RBAC profile | Required grant | Result |
|---|---|---|---|
| Student or parent | Any | `*` | Deny |
| Legacy admin | None | Any named permission | Allow for backward compatibility |
| Delegated admin | Present | Exact permission | Allow |
| Delegated admin | Present | Different permission | Deny |
| Delegated admin | Present | `*` | Allow |
| Delegated admin | Present, no grants | Any | Deny |
| Delegated admin | Present | Legacy broad `requireAdmin` | Deny |

## Verification
- `npm run test:policy`: **32/32 passed**.
- `npm run test:config`: **8/8 passed**.
- `npm run typecheck`: **not completed**; environment is missing `@types/node` (`TS2688`).
- MySQL-backed role/permission integration tests: **not run**; no test database was configured.

## Important compatibility note
Legacy admin accounts without an `rbac.profile` row remain backward compatible and retain the previous super-admin behavior. Once a profile exists, permission checks fail closed unless the exact permission or `*` is granted. Before production rollout, review existing admin accounts and grant profiles deliberately.
