import { randomUUID } from 'node:crypto'

export type LogLevel = 'info' | 'warn' | 'error'
export type ErrorEvent = {
  id: string
  at: string
  level: 'warn' | 'error'
  code: string
  message: string
  requestId?: string
  route?: string
  status?: number
}

const MAX_RECENT_ERRORS = 100
const recentErrors: ErrorEvent[] = []
const SECRET_PATTERNS = [
  /(authorization\s*[:=]\s*)([^\s,;]+)/ig,
  /(password|passwd|token|secret|api[_-]?key|authorization)(\s*[:=]\s*)['"]?[^\s,'";]+/ig,
  /(Bearer\s+)[A-Za-z0-9._~+/-]+=*/ig,
]

export function redact(value: string): string {
  let result = value
  for (const pattern of SECRET_PATTERNS) result = result.replace(pattern, (_match, prefix) => `${prefix ?? ''}[REDACTED]`)
  return result.slice(0, 1200)
}

export function writeLog(level: LogLevel, event: string, fields: Record<string, unknown> = {}) {
  const safeFields: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (/password|token|secret|authorization|cookie|api.?key/i.test(key)) safeFields[key] = '[REDACTED]'
    else if (typeof value === 'string') safeFields[key] = redact(value)
    else if (value === null || ['number', 'boolean'].includes(typeof value)) safeFields[key] = value
  }
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, event, ...safeFields })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export function recordError(input: Omit<ErrorEvent, 'id' | 'at'>) {
  const item: ErrorEvent = {
    ...input,
    id: randomUUID(),
    at: new Date().toISOString(),
    message: redact(input.message),
  }
  recentErrors.unshift(item)
  if (recentErrors.length > MAX_RECENT_ERRORS) recentErrors.length = MAX_RECENT_ERRORS
  writeLog(item.level, 'application_error', item)
}

export function getRecentErrors(limit = 50) {
  return recentErrors.slice(0, Math.max(1, Math.min(100, limit)))
}

export function createRequestId() { return randomUUID() }
