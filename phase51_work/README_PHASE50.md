# README — Phase 50

Phase 50 adds HTTP regression checks for anonymous access to protected platform modules and write endpoints.

Run from `backend/backend` after installing dependencies:

```bash
npm ci
npm test
```

The added tests use the real Hono app and `app.request()`. They verify authentication boundaries only; they are not authenticated end-to-end workflow tests. See `PHASE50_PLATFORM_HTTP_BOUNDARIES.md` for validation limits and remaining staging requirements.
