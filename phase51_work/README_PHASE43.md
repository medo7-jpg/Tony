# Almobde3 — Phase 43

Added six HTTP-level authentication request-validation tests using the real Hono app and route mounting.

Run from `backend/backend`:

```bash
npm test
```

The tests intentionally use invalid requests that should be rejected by schema validation before any database or OTP provider call. Successful account lifecycle tests remain pending a disposable MySQL test schema and a deterministic OTP test provider.
