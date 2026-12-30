# Phase 29 — OTP Hardening and Password Recovery

## Changes
- Added database-persisted failed-attempt counters for registration verification and password recovery. Limits survive API restarts and multiple Node workers.
- Verification and recovery attempts increment atomically in SQL and stop at five attempts until a new code is issued.
- Added `POST /api/auth/forgot-password` with an enumeration-safe generic response and a one-minute resend cooldown.
- Added `POST /api/auth/reset-password` with a 10-minute expiry, one-use code, five-attempt limit, minimum 8-character new password, and atomic conditional update.
- Successful password recovery increments `session_version`, revoking every previously issued JWT.
- Extended the OTP provider bridge with the `password_reset` purpose.
- Development-only `debugCode` is returned only when no OTP delivery endpoint is configured and `NODE_ENV` is not production. It is never returned in production.

## Migration
Run `database/migrations/0016_password_recovery.sql` after migrations 0015 and earlier. Back up the database first.

## Provider requirement
Production still requires a trusted provider bridge configured through `OTP_DELIVERY_URL` and `OTP_DELIVERY_SECRET`. This phase does not create an SMS/email provider account or send messages directly. If delivery fails, the public forgot-password response remains generic to avoid leaking account existence; inspect server-side provider health/logs.

## API examples
- `POST /api/auth/forgot-password` — `{ "email": "student@example.com" }`
- `POST /api/auth/reset-password` — `{ "email": "student@example.com", "code": "1234", "newPassword": "a-longer-password" }`

## Verification
Static source checks and archive integrity are performed. Live provider delivery, MySQL concurrency tests, and full TypeScript typecheck/build remain unverified until dependencies and a test database/provider bridge are available.
