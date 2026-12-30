# Phase 55 — Security hardening

## Changes
- Added a strict allowlist for Bunny Storage object-key namespaces and path characters; rejects traversal, encoded separators, empty segments and unknown roots.
- Added an explicit upload content-type allowlist.
- Bunny upload/delete requests now use a validated HTTPS storage endpoint, validate required credentials/configuration, and avoid returning upstream response bodies in thrown errors.
- Production CORS no longer falls back to localhost. `FRONTEND_URL` entries are parsed as exact origins; production accepts HTTPS origins only. Development retains localhost defaults.
- Added focused unit tests for path traversal, MIME allowlisting and endpoint construction.

## Verification boundaries
- These checks harden application-level request construction; they do not replace reverse-proxy request-size limits, malware scanning, distributed rate limiting, or Bunny zone permissions.
- Upload routes still need end-to-end tests against a disposable Bunny zone and database.
- No live database, Bunny credentials, production browser, or production deployment was used in this phase.
