# Almobde3 — Phase 44

This phase hardens account registration, OTP resend behavior, email normalization, and password policy.

See `PHASE44_ACCOUNT_LIFECYCLE_HARDENING.md` for changes, test results, and deployment notes.

## Tests

```bash
cd backend/backend
npm ci
npm run test:config
npm run test:policy
npm test
npm run typecheck
```

Use a dedicated test MySQL database before running database-backed integration tests. Do not point tests at production data.
