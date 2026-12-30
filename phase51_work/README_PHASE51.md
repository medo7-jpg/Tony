# AlMobde3 — Phase 51

Phase 51 centralizes staff RBAC decisions and adds a tested permission matrix.

See `PHASE51_RBAC_MATRIX.md` for implementation details, compatibility behavior, and verification results.

## Checks
- Policy tests: 32/32 passed.
- Deployment configuration tests: 8/8 passed.
- TypeScript typecheck: blocked because `@types/node` is not installed in this environment.
- MySQL integration: not run; no test database was configured.

## Run locally
From `backend/backend`:

```bash
npm ci
npm run test:policy
npm run test:config
npm run typecheck
```
