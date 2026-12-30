import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import { randomUUID, randomInt, createHmac, timingSafeEqual } from 'node:crypto'

const JWT_SECRET = process.env.JWT_SECRET!
const JWT_EXPIRES = process.env.JWT_EXPIRES_IN || '7d'
// Staff tokens control money/content/accounts, so they live much shorter than student tokens.
const ADMIN_JWT_EXPIRES = process.env.ADMIN_JWT_EXPIRES_IN || '12h'

// ── JWT ──────────────────────────────────────
export function signToken(payload: { id: string; role: string; sessionVersion: number }): string {
  return jwt.sign({ id: payload.id, role: payload.role, sv: payload.sessionVersion }, JWT_SECRET, { expiresIn: payload.role === 'admin' ? ADMIN_JWT_EXPIRES : JWT_EXPIRES, issuer: 'albda3-api', audience: 'albda3-client' } as jwt.SignOptions)
}

export function verifyToken(token: string): { id: string; role: string; sessionVersion: number } | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET, { issuer: 'albda3-api', audience: 'albda3-client' }) as jwt.JwtPayload & { id?: string; role?: string; purpose?: string; sv?: number }
    // A one-purpose registration token must never authorize normal API routes.
    if (payload.purpose || typeof payload.id !== 'string' || typeof payload.role !== 'string' || !Number.isInteger(payload.sv) || (payload.sv as number) < 0) return null
    return { id: payload.id, role: payload.role, sessionVersion: payload.sv as number }
  } catch {
    return null
  }
}

export function signVerificationToken(userId: string): string {
  return jwt.sign({ sub: userId, purpose: 'email_verification' }, JWT_SECRET, { expiresIn: '15m' })
}

export function verifyVerificationToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as jwt.JwtPayload & { purpose?: string }
    if (payload.purpose !== 'email_verification' || typeof payload.sub !== 'string') return null
    return payload.sub
  } catch {
    return null
  }
}

// ── Password ──────────────────────────────────
export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12)
}

export async function comparePassword(plain: string, hashed: string): Promise<boolean> {
  return bcrypt.compare(plain, hashed)
}

// ── Helpers ───────────────────────────────────
export const uuid = () => randomUUID()

/** 6-digit one-time code (1,000,000 possibilities). */
export function genVerifyCode(): string {
  return String(randomInt(100000, 1000000))
}

/** Keyed hash: a leaked database alone cannot be used to recover a short OTP. */
export function hashVerifyCode(code: string): string {
  return createHmac('sha256', JWT_SECRET).update('otp:' + code).digest('hex')
}

/** Constant-time comparison of two hex digests. */
export function verifyCodeMatches(storedHash: string | null | undefined, code: string): boolean {
  if (!storedHash) return false
  const a = Buffer.from(storedHash, 'hex')
  const b = Buffer.from(hashVerifyCode(code), 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

// Hash compared against when the e-mail does not exist, so unknown and known
// accounts take the same time (prevents account enumeration by timing).
let dummyHash: Promise<string> | null = null
export function getDummyPasswordHash(): Promise<string> {
  dummyHash ??= bcrypt.hash('not-a-real-password', 12)
  return dummyHash
}

// Current month in Egypt's timezone: "2026-12" (subscriptions roll over at Cairo midnight, not UTC).
export function currentMonth(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit' }).format(new Date())
}
