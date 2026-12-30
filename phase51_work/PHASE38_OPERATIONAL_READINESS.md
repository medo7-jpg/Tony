# Phase 38 — Operational Readiness & Deployment Hardening

## Scope
Review deployment wiring, Docker/Nginx configuration, environment setup, certificate renewal, and repeatable checks. This phase does not claim a live production deployment and does not modify database schema or student data.

## Changes made

1. Added `backend/.env.example`, the missing environment template expected by `backend/deploy.sh`. It includes database, JWT, admin, Bunny, and OTP delivery settings without real secrets.
2. Hardened `backend/deploy.sh` validation. It now requires a single HTTPS frontend origin, database credentials, Bunny credentials, Bunny token authentication enabled with a signing key, and an HTTPS OTP delivery provider. Placeholder values are rejected before certificate issuance or deployment.
3. Fixed certificate renewal. The old cron deploy-hook only restarted Nginx after Certbot renewal, while Nginx used copied certificate files under `backend/nginx/ssl`; restarting alone did not copy the renewed certificate. New `backend/scripts/renew-certificates.sh` installs the renewed certificate and key into the mounted directory, then restarts Nginx.
4. Hardened the production API container to run as the unprivileged `node` user and added `no-new-privileges` to the Compose services; API also uses Docker init.
5. Hardened Nginx with hidden-file denial, `server_tokens off`, HSTS on HTTPS, and a Permissions-Policy that still permits same-origin microphone use for the platform's audio-recording workflow.
6. Normalized whitespace in comma-separated `FRONTEND_URL` CORS origins.
7. Added eight Node built-in deployment configuration regression tests and wired configuration tests plus the existing TypeScript tests into GitHub Actions.
8. Updated deployment documentation, including the requirement for a real OTP delivery bridge and separately stored backup encryption/HMAC keys.

## Checks executed

- `bash -n backend/deploy.sh`: passed.
- `bash -n backend/scripts/renew-certificates.sh`: passed.
- `npm run test:config`: **8 passed, 0 failed**.
- Docker Compose YAML parsed with PyYAML: passed; this is not equivalent to `docker compose config`.
- Nginx `nginx -t`: passed using a temporary self-signed certificate and a local upstream substitution for the Compose service DNS name. This validates Nginx syntax, not live container networking or certificate trust.
- ZIP integrity: to be checked after packaging.

## Checks not completed / deployment gates

- `npm run typecheck` / `npm run build`: not completed. The current local `node_modules` is incomplete; TypeScript reports missing `@types/node`. `npm ci` timed out in this environment.
- Existing TypeScript test suite: not run; `tsx` is missing from the incomplete local dependency installation. CI will install the lockfile dependencies and run it.
- Docker image build and `docker compose config`: not run because Docker is unavailable in this environment.
- MySQL migrations, database health, end-to-end login, payment, exam, upload, and Bunny playback: not run; no live MySQL/Bunny/OTP provider is connected here.
- Before production, populate `backend/.env` with real values, enable Bunny Advanced Token Authentication, configure the OTP delivery provider, install backup secrets separately, apply reviewed migrations, and test the full platform on the actual VPS.

## Compatibility

No SQL migration was added. Existing recorded lessons remain the primary delivery model; no live-streaming service was introduced. The optional live-stream placeholder remains a future UI capability only.
