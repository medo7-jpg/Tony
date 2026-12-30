// Process-local, bounded telemetry. No personal data or raw request paths.
const counters = {
  startedAt: Date.now(),
  requests: 0,
  errors: 0,
  totalDurationMs: 0,
  maxDurationMs: 0,
  statusCounts: {} as Record<string, number>,
  routeCounts: {} as Record<string, number>,
}

function routeGroup(path: string) {
  const parts = path.split('/').filter(Boolean)
  return '/' + parts.slice(0, Math.min(parts.length, 2)).join('/')
}

export function recordRequest(method: string, path: string, status: number, durationMs: number) {
  counters.requests++
  counters.totalDurationMs += durationMs
  counters.maxDurationMs = Math.max(counters.maxDurationMs, durationMs)
  const statusKey = String(status)
  counters.statusCounts[statusKey] = (counters.statusCounts[statusKey] || 0) + 1
  const routeKey = `${method} ${routeGroup(path)}`
  counters.routeCounts[routeKey] = (counters.routeCounts[routeKey] || 0) + 1
  if (status >= 500) counters.errors++
}

export function recordServerError() { counters.errors++ }

export function getTelemetrySnapshot() {
  return {
    uptimeSeconds: Math.floor((Date.now() - counters.startedAt) / 1000),
    requests: counters.requests,
    serverErrors: counters.errors,
    averageDurationMs: counters.requests ? Math.round(counters.totalDurationMs / counters.requests) : 0,
    maxDurationMs: counters.maxDurationMs,
    statusCounts: { ...counters.statusCounts },
    routeGroups: { ...counters.routeCounts },
  }
}
