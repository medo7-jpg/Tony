# Phase 52 — Frontend / Backend connection review

## Scope reviewed
- `student.html`, `teacher.html`, `parent.html`, `library.html`, `board.html`
- `backend/frontend/api.js`
- Backend route mounting and route handlers under `backend/backend/src/routes`

## Fixes applied
1. `library.html` and `board.html` now resolve the teacher token from `sessionStorage._adm_tk` when the student token (`localStorage._tk`) is absent. This fixes the direct links from the teacher dashboard, which stores its admin session separately from the student session.
2. The reviewed HTML API wrappers now tolerate non-JSON error responses rather than throwing an unhandled JSON parsing exception. The original HTTP status is retained in the displayed fallback error for the library and board pages.
3. Teacher and parent logout now also make a best-effort call to `/api/auth/logout` before clearing the local token, matching the student flow and revoking the server-side session version.
4. Corrected the shared API client's verification call to send the verification-only bearer token required by `/api/auth/verify`; it no longer sends the obsolete `X-Email` header.

## Findings still requiring follow-up
- The shared `backend/frontend/api.js` is not loaded by the five reviewed HTML pages; each page maintains its own request/token wrapper. This is duplication and creates drift risk. It was not replaced in this phase because the pages currently use different token stores and registration flows.
- `backend/frontend/api.js` has a stale `AuthAPI.verify()` contract: it sends `X-Email`, while `/api/auth/verify` requires the short-lived verification token in `Authorization: Bearer ...`. The HTML registration flows use their own correct implementation, but the shared client method must be corrected before consumers adopt it.
- `library.html` reveals its upload controls for every `admin` role, but the backend correctly requires `content.manage`; delegated staff without that permission will see controls that fail on submit. UI permission-aware rendering needs the permissions response contract before it can be fixed safely.
- API and browser integration were not run against a live MySQL/Bunny deployment.

## Verification
- Reviewed route mounts in `backend/backend/src/app.ts` and route definitions for auth, admin, videos, payments, exams, Q&A, subjects, library, boards, and notifications.
- `node --check` passed for all 5 inline HTML scripts (one per page).
- `node --check backend/frontend/api.js` passed.
- `unzip -t` passed for the generated Phase 52 archive.
- No live MySQL/Bunny/API E2E run was possible in this isolated review; no live integration claim is made.
