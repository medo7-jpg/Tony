# Phase 53 — Shared frontend API transport

## Implemented
- Added a shared transport API in `backend/frontend/api.js` and exposed it as `window.AlMbda3.request()` / `window.AlMbda3.upload()`.
- Connected `student.html`, `teacher.html`, `parent.html`, `library.html`, and `board.html` to the shared transport layer.
- Kept token ownership separate per portal: student local storage, teacher session storage, parent token variable, and the existing library/board token resolution remain unchanged.
- Preserved caller-supplied `Authorization` headers for short-lived verification tokens.
- Added safe JSON/text response parsing, network-error normalization, HTTP status preservation, and a `albda3:unauthorized` event on HTTP 401. The shared client does not silently erase tokens or force navigation.
- Added the Nginx static mount for `/api.js` and changed all five pages to load that same-origin asset.
- Added six focused transport tests under `backend/backend/test/frontend-api-client.test.mjs`.

## Verification
- `node --check backend/frontend/api.js`: passed.
- Inline script syntax checks for all five HTML pages: passed.
- `npm run test:policy`: 32/32 passed.
- `npm run test:config`: 8/8 passed.
- `npm run test:frontend-api`: 6/6 passed.
- Static review confirms the five HTML pages no longer call `fetch()` directly; API requests go through the shared transport wrapper.

## Not claimed / remaining
- No live browser session, MySQL, Bunny.net, payment provider, or deployed Nginx integration test was run.
- `npm run typecheck` / production build must still be verified in an environment with all declared dependencies installed.
- The 401 event is emitted for future page-specific UX; current pages retain their existing error presentation and logout behavior.
