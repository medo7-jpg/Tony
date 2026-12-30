# Phase 38 — Operational Readiness

- Added the missing deployment `.env.example`.
- Deployment now blocks unsafe/incomplete production settings (Bunny signed playback and real OTP delivery).
- Fixed the Certbot renewal hook so renewed certificates are copied into Nginx's mounted certificate directory before restart.
- API container runs as the unprivileged `node` user; Compose services use `no-new-privileges`.
- Nginx hardening: HSTS, hidden-file denial, server version hiding, and browser feature policy that preserves same-origin microphone recording.
- Added eight configuration regression tests and CI test steps.

See `PHASE38_OPERATIONAL_READINESS.md` for exact test results and limitations.

**Not production-certified:** Docker/MySQL/E2E were not available here, and the local TypeScript dependency installation is incomplete. Configure real Bunny and OTP credentials before deployment.
