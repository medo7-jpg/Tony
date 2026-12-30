# Phase 33 — Library Stage Access Isolation

## Finding
The authenticated library endpoint allowed admin-role accounts to query every curriculum stage without consulting their delegated RBAC profile. This meant a staff account with a restricted permission profile could read cross-stage library metadata and file URLs even without `content.manage`.

## Fix
- Added a pure access-decision helper in `backend/backend/src/lib/libraryAccess.ts`.
- Student accounts are always restricted to their own stage; a different requested stage is rejected.
- Parent accounts remain blocked from the library.
- Legacy admin accounts without an RBAC profile retain their existing full-access behavior.
- Delegated admin/staff accounts with an RBAC profile can browse other stages only with `content.manage` or `*`.
- Delegated staff without that grant are restricted to their own stage, including when no stage query is supplied.

## Regression tests
`backend/backend/test/library-access.test.ts` covers students, parents, legacy admins, delegated staff, content managers, and wildcard grants.

Run with:

```bash
cd backend/backend
npm test
```

## Verification performed for this package
- 5 access-control regression tests passed using Node's built-in test runner and TypeScript type stripping.
- Backup/restore shell scripts pass `bash -n`.
- ZIP integrity check performed after packaging.

## Not performed
- Full TypeScript typecheck/build was not run because this extracted workspace does not contain installed npm dependencies.
- No live MySQL or Bunny integration test was run.
