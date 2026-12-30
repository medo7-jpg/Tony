# Phase 23 — Health Monitoring & Operational Visibility

## Delivered

- `GET /health/live`: process liveness only; returns HTTP 200 while the API process can answer.
- `GET /health/ready`: readiness probe. Executes `SELECT 1` against MySQL and returns 503 when the database is unavailable.
- `GET /api/admin/system/health`: admin-only operational snapshot containing database status, process uptime, Node runtime, memory usage, request counts, HTTP status counts, bounded route-group counts, average and maximum request duration, and server-error count.
- Added process-local telemetry middleware. It deliberately does not retain user IDs, request bodies, query strings, or raw URL paths. Route counts are grouped by HTTP method and first two path segments.
- Added Docker healthcheck for the API container and made Nginx wait for API health before starting.
- Added `backend/scripts/healthcheck.sh` for manual/cron external readiness checks.

## Operational notes

- Metrics are in-memory and reset when the API restarts. They are intended for immediate diagnosis, not long-term analytics or billing.
- In multi-replica deployments each process reports its own metrics. Use a dedicated metrics backend for aggregation/alerting at that scale.
- `/health/live` intentionally does not depend on MySQL, so orchestrators can distinguish a live process from a process that is ready to serve database-backed requests.
- `/health/ready` and the admin snapshot reveal only service status, not credentials or database content.
- The admin snapshot is protected by the existing `requireAdmin` middleware.
- No new database migration is required.

## Verification limits

Static checks are performed during packaging. Docker/MySQL integration and real outage/recovery tests require the deployment environment and were not run in this workspace.
