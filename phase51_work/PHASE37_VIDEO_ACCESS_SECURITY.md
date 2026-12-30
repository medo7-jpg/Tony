# Phase 37 — Video Access Security

## Scope
Hardened student video access and playback progress without changing the recorded-lesson model or introducing live streaming.

## Changes

### 1. Student-stage and learning-gate enforcement
- The stream endpoint re-reads the authenticated student and target video from the database.
- It rejects videos outside the student's registered stage, videos not in `ready` state, lessons blocked by the previous-lesson/exam gate, and paid lessons without an active current-month subscription.
- The list endpoint continues to return only `ready` videos for the student's own stage.

### 2. Bunny URL signing and origin validation
- Student playback receives only a server-signed URL; the stored Bunny URL is not returned by the student stream endpoint.
- The signer accepts HTTPS URLs only from the configured CDN origin and only under `/videos/`.
- It rejects credentials, query strings, fragments, traversal path segments, and unexpected hosts.
- Token lifetime is derived from the lesson duration plus a 10-minute buffer, bounded between 20 minutes and 3 hours to avoid short tokens expiring during ordinary lessons.
- Signing fails closed unless `BUNNY_CDN_TOKEN_KEY`, `BUNNY_CDN_URL`, and the operator confirmation `BUNNY_CDN_TOKEN_AUTH_ENABLED=true` are present.
- Docker Compose now forwards the token-auth settings to the backend container.

### 3. Watch-session ownership and progress
- Progress heartbeats now require a UUID session ID.
- The session must belong to the authenticated student and the requested video and must still be active.
- The backend ignores client-supplied watched time and completion state; elapsed time is calculated from server timestamps and bounded per heartbeat.
- Heartbeats less than five seconds apart are ignored; sessions inactive for more than 90 seconds are closed and rejected.
- Starting a new player session closes older open sessions for that same student/video, preventing stale sessions from continuing to update progress.
- Video stage, readiness, subscription, and learning-gate checks are repeated before accepting progress.

### 4. Deployment configuration
Set these backend environment variables:

```env
BUNNY_CDN_URL=https://YOUR_PULL_ZONE_HOST.b-cdn.net
BUNNY_CDN_TOKEN_KEY=YOUR_PULL_ZONE_ADVANCED_TOKEN_AUTH_KEY
BUNNY_CDN_TOKEN_AUTH_ENABLED=true
```

**Operational prerequisite:** Enable Advanced Token Authentication on the Bunny Pull Zone before setting the confirmation variable to `true`. The environment variable is an operator assertion; the application cannot independently inspect Bunny's dashboard configuration. If CDN token authentication is not enabled at the CDN, an unsigned direct URL could remain accessible outside this API.

## Files changed
- `backend/backend/src/routes/videos.ts`
- `backend/backend/src/lib/bunny.ts`
- `backend/docker-compose.yml`
- `backend/README.md`

## Database
No migration required.

## Validation performed
- TypeScript transpile/syntax diagnostics passed for the two modified TypeScript files.
- Full `npm run check` was attempted but could not run because the packaged `node_modules/@types/node` directory is incomplete (`TS2688: Cannot find type definition file for 'node'`).
- MySQL integration tests and live Bunny CDN playback tests were not run in this environment.
- ZIP integrity check is recorded separately after packaging.

## Remaining limitations
- A signed CDN URL is a bearer URL and can be shared until expiry; this implementation does not bind a token to a specific student identity or IP address.
- Browser playback telemetry cannot prove that a human is watching the screen; server-side heartbeat accounting only makes client time spoofing harder.
- Bunny Pull Zone configuration must be enabled and verified in the Bunny dashboard before production use.
