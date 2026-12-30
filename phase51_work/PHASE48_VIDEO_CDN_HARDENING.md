# Phase 48 — Bunny CDN URL validation and playback error hardening

## Scope
This phase builds on the existing Phase 37 access policy and does not introduce live streaming or change recorded-lesson access rules.

## Changes
- Extracted strict Bunny video URL validation into `isValidBunnyVideoUrl` for deterministic testing.
- Require HTTPS and the exact configured Pull Zone origin.
- Reject credentials, query strings, fragments, encoded path characters, repeated separators, empty path segments, traversal segments, and paths outside `/videos/`.
- Keep token generation fail-closed unless the signing key, CDN URL, and explicit token-auth confirmation are configured.
- Catch invalid stored CDN URLs at the stream endpoint and return a generic service error; do not expose stored URLs or configuration details to students.
- Documented that Bunny Advanced Token Authentication creates a bearer URL and does not bind playback to a particular student identity.

## Files changed
- `backend/backend/src/lib/bunny.ts`
- `backend/backend/src/routes/videos.ts`
- `backend/backend/test/bunny-url-validation.test.ts`

## Validation
- ZIP integrity checked after packaging.
- Syntax checks and the pure URL-validation test are attempted where supported by the installed Node runtime.
- No live Bunny CDN request or MySQL integration test is claimed.

## Production requirements
- Enable Advanced Token Authentication in the Bunny Pull Zone dashboard.
- Set `BUNNY_CDN_TOKEN_AUTH_ENABLED=true` only after verifying that setting.
- Keep `BUNNY_CDN_TOKEN_KEY` server-side and never expose it to browser code.
- Treat signed playback URLs as shareable bearer credentials until expiration.
