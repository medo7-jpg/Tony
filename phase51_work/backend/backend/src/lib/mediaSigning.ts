import { createHmac } from 'node:crypto'
import type { MiddlewareHandler } from 'hono'

/**
 * Private media (payment receipts, library PDFs, Q&A attachments) lives on the same Bunny
 * Pull Zone as the videos. Once Token Authentication is enabled on that zone EVERY file needs a
 * signed URL, so unsigned stored URLs would stop working. This signs them on the way out
 * (Bunny "Advanced Token Authentication": HS256-<base64url(HMAC-SHA256(key, path + expires))>).
 */
const MEDIA_KEYS = new Set(['receiptUrl', 'fileUrl', 'imageUrl', 'audioUrl', 'attachmentUrl'])
const PRIVATE_PATH = /^\/(receipts|library|qa|audio)\/[A-Za-z0-9._/-]+$/

export function isTokenAuthEnabled(): boolean {
  return Boolean(process.env.BUNNY_CDN_TOKEN_KEY && process.env.BUNNY_CDN_URL && process.env.BUNNY_CDN_TOKEN_AUTH_ENABLED === 'true')
}

/** Signs one CDN path. Pure function (key/time injected) so it can be tested against Bunny's algorithm. */
export function signCdnPath(origin: string, pathname: string, key: string, ttlSeconds: number, nowMs = Date.now()): string {
  const expires = String(Math.floor(nowMs / 1000) + ttlSeconds)
  const digest = createHmac('sha256', key).update(pathname).update(expires).digest('base64url')
  return `${origin}${pathname}?token=HS256-${digest}&expires=${expires}`
}

export function signPrivateMediaUrl(url: string, ttlSeconds = 60 * 60): string {
  if (!isTokenAuthEnabled()) return url
  try {
    const cdn = new URL(process.env.BUNNY_CDN_URL!)
    const target = new URL(url)
    if (target.origin !== cdn.origin || target.protocol !== 'https:' || target.search || target.hash || url.includes('%')) return url
    if (!PRIVATE_PATH.test(target.pathname) || target.pathname.split('/').some((p, i) => i > 0 && (p === '' || p === '.' || p === '..'))) return url
    return signCdnPath(target.origin, target.pathname, process.env.BUNNY_CDN_TOKEN_KEY!, ttlSeconds)
  } catch {
    return url
  }
}

/** Recursively signs known media fields inside a JSON-serialisable value. */
export function signMediaInJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(signMediaInJson)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = MEDIA_KEYS.has(k) && typeof v === 'string' ? signPrivateMediaUrl(v) : signMediaInJson(v)
    }
    return out
  }
  return value
}

/** Hono middleware: signs private media URLs in JSON responses (no-op unless token auth is enabled). */
export const signMediaResponses: MiddlewareHandler = async (c, next) => {
  await next()
  if (!isTokenAuthEnabled()) return
  const res = c.res
  if (!res.headers.get('content-type')?.includes('application/json')) return
  let data: unknown
  try { data = await res.clone().json() } catch { return }
  const headers = new Headers(res.headers)
  headers.delete('content-length')
  c.res = new Response(JSON.stringify(signMediaInJson(data)), { status: res.status, headers })
}
