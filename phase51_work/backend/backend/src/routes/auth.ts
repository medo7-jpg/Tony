import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { emailSchema, registerSchema, loginSchema, verifySchema, parentRegisterSchema, forgotPasswordSchema, resetPasswordSchema } from '../lib/authSchemas.js'
import { eq, and, or, isNull, desc, inArray, count, avg, gt, lt, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { users, devices, studentParents, studentActivityEvents, videoWatchSessions, examSessions, examAttempts, exams, subscriptions, payments, videoViews, videos, subjects, staffUserPermissions } from '../db/schema.js'
import {
  hashPassword, comparePassword,
  signToken, signVerificationToken, verifyVerificationToken, uuid, genVerifyCode, hashVerifyCode, verifyCodeMatches, getDummyPasswordHash, currentMonth
} from '../lib/auth.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { deliverVerificationCode, canExposeDevCode } from '../lib/otp.js'
import { canParentAccessStudent, isDuplicateLinkError } from '../lib/parentAccessPolicy.js'

const auth = new Hono()

// ── Brute-force protection ────────────────────
const OTP_MAX_ATTEMPTS = 5                 // guesses per code window
const OTP_LOCK_MS = 60 * 60 * 1000         // lock after the guesses are spent
const OTP_COOLDOWN_LEFT_MS = 8 * 60 * 1000 // a new code may be requested 2 minutes after the last (TTL is 10)
const STALE_COUNTER_MS = 24 * 60 * 60 * 1000
const LOGIN_MAX_FAILS = 10
const LOGIN_LOCK_MS = 15 * 60 * 1000
const MAX_PENDING_DEVICES = 5

/** drizzle's mysql2 driver returns [ResultSetHeader, ...] for writes. */
function affectedRows(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result
  return Number((header as { affectedRows?: number } | undefined)?.affectedRows ?? 0)
}

type OtpKind = 'verify' | 'reset'
const OTP_COLUMNS = {
  verify: { attempts: 'verify_code_attempts', locked: 'verify_locked_until' },
  reset:  { attempts: 'password_reset_attempts', locked: 'password_reset_locked_until' },
} as const

/**
 * Atomically spends ONE guess BEFORE the code is compared (so concurrent requests
 * cannot exceed the limit). Returns false when the account is locked / out of guesses.
 * The counter is never reset by asking for a new code - only by success, by the
 * lock expiring, or by 24h of inactivity.
 *
 * Raw SQL on purpose: in MySQL a single UPDATE evaluates its assignments LEFT TO RIGHT and a later
 * assignment sees the value an earlier one just wrote. The lock expression therefore has to be written
 * first (it must see the pre-increment counter); the query builder reorders SET by table column order.
 */
async function spendOtpAttempt(userId: string, kind: OtpKind): Promise<boolean> {
  const col = OTP_COLUMNS[kind]
  const A = sql.raw(`\`${col.attempts}\``)
  const L = sql.raw(`\`${col.locked}\``)
  const now = new Date()
  await db.execute(sql`UPDATE users SET ${A} = 0, ${L} = NULL WHERE id = ${userId} AND ${L} IS NOT NULL AND ${L} < ${now}`)
  const res = await db.execute(sql`UPDATE users
    SET ${L} = IF(${A} + 1 >= ${OTP_MAX_ATTEMPTS}, ${new Date(now.getTime() + OTP_LOCK_MS)}, ${L}),
        ${A} = ${A} + 1
    WHERE id = ${userId} AND ${A} < ${OTP_MAX_ATTEMPTS}`)
  return affectedRows(res) === 1
}

async function recordLoginFailure(userId: string): Promise<void> {
  const now = new Date()
  await db.execute(sql`UPDATE users SET login_failed_attempts = 0, login_locked_until = NULL
    WHERE id = ${userId} AND login_locked_until IS NOT NULL AND login_locked_until < ${now}`)
  // Lock expression first (sees the pre-increment counter), see spendOtpAttempt.
  await db.execute(sql`UPDATE users
    SET login_locked_until = IF(login_failed_attempts + 1 >= ${LOGIN_MAX_FAILS}, ${new Date(now.getTime() + LOGIN_LOCK_MS)}, login_locked_until),
        login_failed_attempts = login_failed_attempts + 1
    WHERE id = ${userId}`)
}

/** An unverified account whose code expired long ago must not hold an e-mail hostage. */
async function releaseAbandonedAccount(existing: typeof users.$inferSelect): Promise<boolean> {
  const abandoned = !existing.verified && existing.role !== 'admin'
    && (!existing.verifyCodeExpiresAt || existing.verifyCodeExpiresAt.getTime() < Date.now() - 60 * 60 * 1000)
  if (!abandoned) return false
  await db.transaction(async (tx) => {
    await tx.delete(devices).where(eq(devices.userId, existing.id))
    await tx.delete(users).where(and(eq(users.id, existing.id), eq(users.verified, false)))
  })
  return true
}

// ── POST /auth/register ───────────────────────
auth.post('/register', zValidator('json', registerSchema), async (c) => {
  const body = c.req.valid('json')

  // Check email already used
  const existing = await db.query.users.findFirst({
    where: eq(users.email, body.email),
  })
  if (existing && !(await releaseAbandonedAccount(existing))) {
    return c.json({ error: 'البريد الإلكتروني مستخدم من قبل' }, 409)
  }

  const id   = uuid()
  const code = genVerifyCode()
  const hash = await hashPassword(body.password)

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id,
      name: body.name,
      email: body.email,
      password: hash,
      phone: body.phone,
      guardianPhone: body.guardianPhone,
      guardianName: body.guardianName,
      stage: body.stage,
      section: body.section,
      verified: false,
      verifyCode: hashVerifyCode(code),
      verifyCodeExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
      role: 'student',
    })

    // Account and its first approved device must be created atomically.
    await tx.insert(devices).values({
      id: uuid(), userId: id, deviceId: body.deviceId, status: 'approved',
    })
  })

  try {
    await deliverVerificationCode({ email: body.email, phone: body.phone, code, purpose: 'student_registration' })
  } catch (error) {
    await db.transaction(async (tx) => {
      await tx.delete(devices).where(eq(devices.userId, id))
      await tx.delete(users).where(eq(users.id, id))
    })
    console.error('OTP delivery failed:', error)
    return c.json({ error: 'تعذر إرسال كود التفعيل. حاول لاحقاً أو تواصل مع الإدارة' }, 503)
  }

  return c.json({
    message: 'تم إنشاء الحساب — أدخل كود التفعيل',
    verificationToken: signVerificationToken(id),
    ...(canExposeDevCode() ? { code } : {}),
  }, 201)
})

// ── POST /auth/parent/register — independent parent account ──
auth.post('/parent/register', zValidator('json', parentRegisterSchema), async (c) => {
  const body = c.req.valid('json')
  const existing = await db.query.users.findFirst({ where: eq(users.email, body.email) })
  if (existing && !(await releaseAbandonedAccount(existing))) return c.json({ error: 'البريد الإلكتروني مستخدم من قبل' }, 409)

  const id = uuid()
  const code = genVerifyCode()
  const password = await hashPassword(body.password)
  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id, name: body.name, email: body.email, password,
      phone: body.phone, stage: 'sec_1', role: 'parent',
      verified: false, verifyCode: hashVerifyCode(code), verifyCodeExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    })
    await tx.insert(devices).values({ id: uuid(), userId: id, deviceId: body.deviceId, status: 'approved' })
  })

  try {
    await deliverVerificationCode({ email: body.email, phone: body.phone, code, purpose: 'parent_registration' })
  } catch (error) {
    await db.transaction(async (tx) => {
      await tx.delete(devices).where(eq(devices.userId, id))
      await tx.delete(users).where(eq(users.id, id))
    })
    console.error('Parent OTP delivery failed:', error)
    return c.json({ error: 'تعذر إرسال كود التفعيل. حاول لاحقاً أو تواصل مع الإدارة' }, 503)
  }
  return c.json({
    message: 'تم إنشاء حساب ولي الأمر — أدخل كود التفعيل',
    verificationToken: signVerificationToken(id),
    ...(canExposeDevCode() ? { code } : {}),
  }, 201)
})

// ── POST /auth/verify ─────────────────────────
auth.post('/verify', zValidator('json', verifySchema), async (c) => {
  const { code } = c.req.valid('json')
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return c.json({ error: 'جلسة التفعيل غير موجودة — أعد التسجيل' }, 401)

  const pendingUserId = verifyVerificationToken(authHeader.slice(7))
  if (!pendingUserId) return c.json({ error: 'جلسة التفعيل غير صالحة أو انتهت — أعد التسجيل' }, 401)

  const now = new Date()
  const user = await db.query.users.findFirst({ where: eq(users.id, pendingUserId) })
  if (!user) return c.json({ error: 'الحساب غير موجود' }, 404)
  if (user.verified) return c.json({ message: 'الحساب مفعّل بالفعل' })
  if (!user.verifyCodeExpiresAt || user.verifyCodeExpiresAt.getTime() < now.getTime()) {
    return c.json({ error: 'انتهت صلاحية كود التفعيل. اطلب كوداً جديداً' }, 410)
  }

  if (!(await spendOtpAttempt(user.id, 'verify'))) {
    return c.json({ error: 'تم تجاوز عدد المحاولات. حاول مرة أخرى بعد ساعة' }, 429)
  }
  if (!verifyCodeMatches(user.verifyCode, code)) {
    return c.json({ error: 'الكود غير صحيح' }, 400)
  }

  await db.update(users)
    .set({ verified: true, verifyCode: null, verifyCodeExpiresAt: null, verifyCodeAttempts: 0, verifyLockedUntil: null })
    .where(eq(users.id, user.id))

  const token = signToken({ id: user.id, role: user.role, sessionVersion: user.sessionVersion })
  return c.json({ message: 'تم التفعيل بنجاح!', token, user: safeUser({ ...user, verified: true, verifyCode: null, verifyCodeExpiresAt: null }) })
})

// ── POST /auth/resend-code — resend OTP with cooldown ──
auth.post('/resend-code', async (c) => {
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return c.json({ error: 'جلسة التفعيل غير موجودة' }, 401)
  const userId = verifyVerificationToken(authHeader.slice(7))
  if (!userId) return c.json({ error: 'جلسة التفعيل غير صالحة أو انتهت' }, 401)
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user) return c.json({ error: 'الحساب غير موجود' }, 404)
  if (user.verified) return c.json({ error: 'الحساب مفعّل بالفعل' }, 409)
  const now = Date.now()
  if (user.verifyLockedUntil && user.verifyLockedUntil.getTime() > now) {
    return c.json({ error: 'تم إيقاف المحاولات مؤقتاً. حاول مرة أخرى لاحقاً' }, 429)
  }
  if (user.verifyCodeExpiresAt && user.verifyCodeExpiresAt.getTime() > now + OTP_COOLDOWN_LEFT_MS) {
    return c.json({ error: 'انتظر دقيقتين قبل طلب كود جديد' }, 429)
  }
  const code = genVerifyCode()
  try {
    // Do not invalidate the currently usable code until the provider accepts
    // delivery of its replacement.
    await deliverVerificationCode({ email: user.email, phone: user.phone, code, purpose: 'resend' })
  } catch (error) {
    console.error('OTP resend failed:', error)
    return c.json({ error: 'تعذر إرسال كود جديد حالياً' }, 503)
  }
  await db.update(users).set({
    verifyCode: hashVerifyCode(code),
    verifyCodeExpiresAt: new Date(now + 10 * 60 * 1000),
    // The guess counter is NOT reset by a new code (that would allow unlimited guessing);
    // it only restarts after 24h without any code activity.
    ...(!user.verifyCodeExpiresAt || user.verifyCodeExpiresAt.getTime() < now - STALE_COUNTER_MS ? { verifyCodeAttempts: 0, verifyLockedUntil: null } : {}),
  }).where(and(eq(users.id, userId), eq(users.verified, false)))
  return c.json({ message: 'تم إرسال كود جديد', ...(canExposeDevCode() ? { code } : {}) })
})

// ── POST /auth/forgot-password — enumeration-safe recovery request ──
auth.post('/forgot-password', zValidator('json', forgotPasswordSchema), async (c) => {
  const { email } = c.req.valid('json')
  const generic = { message: 'إذا كان البريد مسجلاً ومفعلاً، فستصلك تعليمات استعادة كلمة المرور.' }
  const user = await db.query.users.findFirst({ where: eq(users.email, email) })
  if (!user || !user.verified) return c.json(generic, 202)

  const nowMs = Date.now()
  if (user.passwordResetLockedUntil && user.passwordResetLockedUntil.getTime() > nowMs) return c.json(generic, 202)
  if (user.passwordResetExpiresAt && user.passwordResetExpiresAt.getTime() > nowMs + OTP_COOLDOWN_LEFT_MS) return c.json(generic, 202)
  const code = genVerifyCode()
  await db.update(users).set({
    passwordResetCode: hashVerifyCode(code),
    passwordResetExpiresAt: new Date(nowMs + 10 * 60 * 1000),
    // Not reset by a new code (see spendOtpAttempt); restarts only after 24h of inactivity.
    ...(!user.passwordResetExpiresAt || user.passwordResetExpiresAt.getTime() < nowMs - STALE_COUNTER_MS ? { passwordResetAttempts: 0, passwordResetLockedUntil: null } : {}),
  }).where(eq(users.id, user.id))

  try {
    await deliverVerificationCode({ email: user.email, phone: user.phone, code, purpose: 'password_reset' })
  } catch {
    // Do not expose delivery/provider state or account existence to the caller.
    console.error('Password recovery delivery failed')
  }
  return c.json({ ...generic, ...(canExposeDevCode() ? { debugCode: code } : {}) }, 202)
})

// ── POST /auth/reset-password — single-use, expiring code ──
auth.post('/reset-password', zValidator('json', resetPasswordSchema), async (c) => {
  const { email, code, newPassword } = c.req.valid('json')
  const user = await db.query.users.findFirst({ where: eq(users.email, email) })
  if (!user || !user.verified || !user.passwordResetCode || !user.passwordResetExpiresAt) {
    return c.json({ error: 'كود الاستعادة غير صحيح أو منتهي الصلاحية' }, 400)
  }
  if (user.passwordResetExpiresAt.getTime() < Date.now()) {
    return c.json({ error: 'كود الاستعادة غير صحيح أو منتهي الصلاحية' }, 400)
  }
  if (!(await spendOtpAttempt(user.id, 'reset'))) {
    return c.json({ error: 'تم تجاوز عدد المحاولات. حاول مرة أخرى بعد ساعة' }, 429)
  }
  if (!verifyCodeMatches(user.passwordResetCode, code)) {
    return c.json({ error: 'كود الاستعادة غير صحيح أو منتهي الصلاحية' }, 400)
  }

  const password = await hashPassword(newPassword)
  const now = new Date()
  const result = await db.update(users).set({
    password,
    sessionVersion: sql`${users.sessionVersion} + 1`,
    passwordResetCode: null,
    passwordResetExpiresAt: null,
    passwordResetAttempts: 0,
    passwordResetLockedUntil: null,
    loginFailedAttempts: 0,
    loginLockedUntil: null,
  }).where(and(
    eq(users.id, user.id),
    eq(users.passwordResetCode, user.passwordResetCode),
    gt(users.passwordResetExpiresAt, now),
  ))
  // mysql2 returns [ResultSetHeader, ...]; reading .affectedRows off the tuple was always undefined.
  if (affectedRows(result) !== 1) return c.json({ error: 'كود الاستعادة غير صحيح أو منتهي الصلاحية' }, 409)
  return c.json({ message: 'تم تغيير كلمة المرور. يمكنك تسجيل الدخول بكلمة المرور الجديدة.' })
})

// ── POST /auth/login ──────────────────────────
auth.post('/login', zValidator('json', loginSchema), async (c) => {
  const { email, password, deviceId } = c.req.valid('json')

  const user = await db.query.users.findFirst({
    where: eq(users.email, email),
    with: { devices: true },
  })

  if (!user) {
    // Same cost as a real check, so response time does not reveal whether the e-mail exists.
    await comparePassword(password, await getDummyPasswordHash())
    return c.json({ error: 'البريد أو كلمة المرور غلط' }, 401)
  }

  if (user.loginLockedUntil && user.loginLockedUntil.getTime() > Date.now()) {
    return c.json({ error: 'تم إيقاف تسجيل الدخول مؤقتاً بسبب محاولات خاطئة كثيرة. حاول بعد قليل' }, 429)
  }

  const ok = await comparePassword(password, user.password)
  if (!ok) {
    await recordLoginFailure(user.id)
    return c.json({ error: 'البريد أو كلمة المرور غلط' }, 401)
  }
  if (user.loginFailedAttempts > 0 || user.loginLockedUntil) {
    await db.update(users).set({ loginFailedAttempts: 0, loginLockedUntil: null }).where(eq(users.id, user.id))
  }

  if (!user.verified) return c.json({ error: 'الحساب غير مفعّل — أدخل كود التفعيل' }, 403)

  // Student device approval gate. Admin accounts authenticate with their
  // configured credentials and are not blocked by the student device workflow.
  if (user.role !== 'admin') {
    const knownDevice = user.devices.find(d => d.deviceId === deviceId)

    if (!knownDevice) {
    // جهاز جديد — طلب موافقة
    const existing = await db.query.devices.findFirst({
      where: and(
        eq(devices.userId, user.id),
        eq(devices.deviceId, deviceId)
      ),
    })

    if (!existing) {
      if (user.devices.filter(d => d.status === 'pending').length >= MAX_PENDING_DEVICES) {
        return c.json({ error: 'تم تجاوز عدد طلبات الأجهزة المعلقة — تواصل مع المستر' }, 403)
      }
      await db.insert(devices).values({
        id:       uuid(),
        userId:   user.id,
        deviceId: deviceId,
        status:   'pending',
      })
    }

      return c.json({ error: 'جهاز جديد — انتظر موافقة المستر', devicePending: true }, 403)
    }

    if (knownDevice.status === 'pending') {
      return c.json({ error: 'الجهاز في انتظار الموافقة', devicePending: true }, 403)
    }

    if (knownDevice.status === 'rejected') {
      return c.json({ error: 'تم رفض هذا الجهاز — تواصل مع المستر' }, 403)
    }
  }

  const token = signToken({ id: user.id, role: user.role, sessionVersion: user.sessionVersion })
  if (user.role === 'student') await db.insert(studentActivityEvents).values({ id: uuid(), userId: user.id, eventType: 'login' })

  return c.json({
    message: 'تم الدخول بنجاح',
    token,
    user: safeUser({ ...user, paidMonth: user.paidMonth }),
  })
})

// ── POST /auth/logout — record explicit student logout ──
auth.post('/logout', requireAuth, async (c) => {
  const userId = c.get('userId') as string
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (user?.role === 'student') await db.insert(studentActivityEvents).values({ id: uuid(), userId, eventType: 'logout' })
  // Stateless JWT logout is implemented as account-wide session revocation.
  await db.update(users).set({ sessionVersion: (user?.sessionVersion ?? 0) + 1 }).where(eq(users.id, userId))
  return c.json({ ok: true, message: 'تم تسجيل الخروج وإبطال الجلسات السابقة' })
})

// ── GET /auth/me ──────────────────────────────
auth.get('/me', requireAuth, async (c) => {
  const userId = (c as any).get('userId') as string

  const user = await db.query.users.findFirst({
    where: eq(users.id, String(userId)),
  })

  if (!user) return c.json({ error: 'الحساب غير موجود' }, 404)

  const permissions = user.role === 'admin'
    ? (await db.select({ permission: staffUserPermissions.permission }).from(staffUserPermissions).where(eq(staffUserPermissions.userId, userId))).map((row) => row.permission)
    : []
  return c.json({ user: safeUser(user), permissions, legacySuperAdmin: user.role === 'admin' && !permissions.includes('rbac.profile') })
})

// A student explicitly authorizes a verified parent account to view their information.
auth.post('/parent/link', requireAuth, zValidator('json', z.object({ parentEmail: emailSchema })), async (c) => {
  const studentId = (c as any).get('userId') as string
  const student = await db.query.users.findFirst({ where: eq(users.id, studentId) })
  if (!student || student.role !== 'student') return c.json({ error: 'الربط متاح من حساب الطالب فقط' }, 403)

  const { parentEmail } = c.req.valid('json')
  const parent = await db.query.users.findFirst({ where: eq(users.email, parentEmail) })
  if (!parent || parent.role !== 'parent' || !parent.verified) {
    return c.json({ error: 'حساب ولي الأمر غير موجود أو غير مفعّل' }, 404)
  }

  const existingLink = await db.query.studentParents.findFirst({
    where: and(eq(studentParents.studentId, studentId), eq(studentParents.parentId, parent.id)),
  })
  if (existingLink) return c.json({ message: 'حساب ولي الأمر مرتبط بالفعل' })

  try {
    await db.insert(studentParents).values({ id: uuid(), studentId, parentId: parent.id })
  } catch (error) {
    // A concurrent request may win after the pre-insert lookup. Treat the
    // unique-link constraint as an idempotent success, not a server error.
    if (isDuplicateLinkError(error)) return c.json({ message: 'حساب ولي الأمر مرتبط بالفعل' })
    throw error
  }
  return c.json({ message: 'تم ربط حساب ولي الأمر بنجاح' }, 201)
})

auth.get('/parent/students', requireAuth, async (c) => {
  const parentId = (c as any).get('userId') as string
  const parent = await db.query.users.findFirst({ where: eq(users.id, parentId) })
  if (!parent || parent.role !== 'parent') return c.json({ error: 'هذا المسار مخصص لحساب ولي الأمر' }, 403)

  const links = await db.query.studentParents.findMany({ where: eq(studentParents.parentId, parentId) })
  const linkedStudentIds = [...new Set(links.map((link) => link.studentId))]
  if (!linkedStudentIds.length) return c.json({ students: [] })
  // Ignore stale/malformed link rows: only actual student accounts are exposed.
  const students = await db.query.users.findMany({
    where: and(inArray(users.id, linkedStudentIds), eq(users.role, 'student')),
    columns: { id: true, name: true, stage: true, section: true, guardianName: true },
  })
  return c.json({ students })
})

// Parent may inspect only students explicitly linked by the student account.
auth.get('/parent/students/:studentId/overview', requireAuth, async (c) => {
  const parentId = (c as any).get('userId') as string
  const studentId = c.req.param('studentId') as string
  const parent = await db.query.users.findFirst({ where: eq(users.id, parentId) })
  if (!parent || parent.role !== 'parent') return c.json({ error: 'هذا المسار مخصص لحساب ولي الأمر' }, 403)

  const student = await db.query.users.findFirst({ where: and(eq(users.id, studentId), eq(users.role, 'student')) })
  if (!student) return c.json({ error: 'الطالب غير موجود' }, 404)
  const link = await db.query.studentParents.findFirst({
    where: and(eq(studentParents.parentId, parentId), eq(studentParents.studentId, studentId)),
  })
  if (!canParentAccessStudent({ parentRole: parent.role, studentRole: student.role, hasActiveLink: Boolean(link) })) {
    return c.json({ error: 'لا تملك صلاحية عرض بيانات هذا الطالب' }, 403)
  }

  const [attemptRows, subscriptionRows, paymentRows, attemptCountRows, passedCountRows, averageRows, viewRows, readyVideoRows] = await Promise.all([
    db.query.examAttempts.findMany({ where: eq(examAttempts.userId, studentId), orderBy: [desc(examAttempts.takenAt)], limit: 20 }),
    db.query.subscriptions.findMany({ where: eq(subscriptions.userId, studentId), orderBy: [desc(subscriptions.month)] }),
    db.query.payments.findMany({ where: eq(payments.userId, studentId), orderBy: [desc(payments.createdAt)], limit: 10 }),
    db.select({ value: count() }).from(examAttempts).where(eq(examAttempts.userId, studentId)),
    db.select({ value: count() }).from(examAttempts).where(and(eq(examAttempts.userId, studentId), eq(examAttempts.passed, true))),
    db.select({ value: avg(examAttempts.pct) }).from(examAttempts).where(eq(examAttempts.userId, studentId)),
    db.query.videoViews.findMany({ where: eq(videoViews.userId, studentId), orderBy: [desc(videoViews.lastWatchAt)], limit: 200 }),
    db.query.videos.findMany({ where: and(eq(videos.stage, student.stage), eq(videos.status, 'ready')), orderBy: [videos.order] }),
  ])
  const viewedByVideo = new Map(viewRows.map((row) => [row.videoId, row]))
  const subjectIds = [...new Set(readyVideoRows.map((row) => row.subjectId).filter((id): id is string => Boolean(id)))]
  const subjectRows = subjectIds.length ? await db.query.subjects.findMany({ where: inArray(subjects.id, subjectIds) }) : []
  const subjectNames = new Map(subjectRows.map((row) => [row.id, row.name]))
  const lessonProgress = readyVideoRows.map((video) => {
    const view = viewedByVideo.get(video.id)
    return { videoId: video.id, title: video.title, subject: video.subjectId ? subjectNames.get(video.subjectId) || 'مادة' : 'غير محدد', watchedSecs: view?.watchedSecs || 0, duration: video.duration || 0, completed: Boolean(view?.completed), lastWatchAt: view?.lastWatchAt || null, state: view?.completed ? 'completed' : view ? 'in_progress' : 'not_started' }
  })
  const completedLessons = lessonProgress.filter((row) => row.completed).length
  const startedLessons = lessonProgress.filter((row) => row.state === 'in_progress').length

  const examIds = [...new Set(attemptRows.map((row) => row.examId))]
  const examRows = examIds.length ? await db.query.exams.findMany({ where: inArray(exams.id, examIds) }) : []
  const examNames = new Map(examRows.map((exam) => [exam.id, exam.title]))
  const attempts = attemptRows.map((row) => ({
    id: row.id, examId: row.examId, examTitle: examNames.get(row.examId) || 'امتحان',
    attemptNo: row.attemptNo, score: row.score, totalPts: row.totalPts,
    pct: row.pct, passed: row.passed, takenAt: row.takenAt,
  }))
  const totalAttempts = Number(attemptCountRows[0]?.value ?? 0)
  const averageValue = averageRows[0]?.value
  const averagePct = averageValue == null ? null : Math.round(Number(averageValue))

  return c.json({
    student: { id: student.id, name: student.name, stage: student.stage, section: student.section },
    summary: {
      attemptsCount: totalAttempts,
      passedCount: Number(passedCountRows[0]?.value ?? 0),
      averagePct,
    },
    attempts,
    learningProgress: { totalLessons: lessonProgress.length, completedLessons, inProgressLessons: startedLessons, notStartedLessons: lessonProgress.length - completedLessons - startedLessons, completionPct: lessonProgress.length ? Math.round(completedLessons / lessonProgress.length * 100) : 0, lessons: lessonProgress },
    subscriptions: subscriptionRows.map((row) => ({ month: row.month, status: row.status, startsAt: row.startsAt, endsAt: row.endsAt })),
    payments: paymentRows.map((row) => ({ month: row.month, amount: row.amount, status: row.status, createdAt: row.createdAt })),
  })
})

// Teacher activity report.
auth.get('/admin/students/:studentId/activity', requirePermission('reports.view'), async (c) => {
  const studentId = c.req.param('studentId') as string
  const student = await db.query.users.findFirst({ where: and(eq(users.id, studentId), eq(users.role, 'student')) })
  if (!student) return c.json({ error: 'الطالب غير موجود' }, 404)
  return c.json({ student: { id: student.id, name: student.name, stage: student.stage }, ...(await buildStudentActivityReport(studentId)) })
})

// Parent activity report: only students explicitly linked to this parent.
auth.get('/parent/students/:studentId/activity', requireAuth, async (c) => {
  const parentId = c.get('userId') as string
  const studentId = c.req.param('studentId') as string
  const parent = await db.query.users.findFirst({ where: eq(users.id, parentId) })
  if (!parent || parent.role !== 'parent') return c.json({ error: 'هذا المسار لحساب ولي الأمر فقط' }, 403)
  const student = await db.query.users.findFirst({ where: and(eq(users.id, studentId), eq(users.role, 'student')) })
  if (!student) return c.json({ error: 'الطالب غير موجود' }, 404)
  const link = await db.query.studentParents.findFirst({ where: and(eq(studentParents.parentId, parentId), eq(studentParents.studentId, studentId)) })
  if (!canParentAccessStudent({ parentRole: parent.role, studentRole: student.role, hasActiveLink: Boolean(link) })) {
    return c.json({ error: 'غير مصرح بعرض نشاط هذا الطالب' }, 403)
  }
  return c.json(await buildStudentActivityReport(studentId))
})

// A student can revoke a parent link from their own account at any time.
auth.delete('/parent/link/:parentId', requireAuth, async (c) => {
  const studentId = (c as any).get('userId') as string
  const student = await db.query.users.findFirst({ where: eq(users.id, studentId) })
  if (!student || student.role !== 'student') return c.json({ error: 'إلغاء الربط متاح من حساب الطالب فقط' }, 403)
  const parentId = c.req.param('parentId') as string
  await db.delete(studentParents).where(and(eq(studentParents.studentId, studentId), eq(studentParents.parentId, parentId)))
  return c.json({ message: 'تم إلغاء ربط حساب ولي الأمر' })
})

// ── POST /auth/change-password ────────────────
auth.post('/change-password', requireAuth, zValidator('json', z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
})), async (c) => {
  const userId = (c as any).get('userId') as string
  const { oldPassword, newPassword } = c.req.valid('json')

  const user = await db.query.users.findFirst({ where: eq(users.id, String(userId)) })
  if (!user) return c.json({ error: 'غير موجود' }, 404)

  // A stolen session token must not be usable to guess the current password.
  if (user.loginLockedUntil && user.loginLockedUntil.getTime() > Date.now()) {
    return c.json({ error: 'تم إيقاف المحاولات مؤقتاً. حاول بعد قليل' }, 429)
  }
  const ok = await comparePassword(oldPassword, user.password)
  if (!ok) {
    await recordLoginFailure(user.id)
    return c.json({ error: 'كلمة المرور القديمة غلط' }, 400)
  }

  const hash = await hashPassword(newPassword)
  await db.update(users).set({
    password: hash,
    sessionVersion: sql`${users.sessionVersion} + 1`,
    loginFailedAttempts: 0,
    loginLockedUntil: null,
  }).where(eq(users.id, String(userId)))

  return c.json({ message: 'تم تغيير كلمة المرور. سجل الدخول مجدداً على أجهزتك' })
})

async function buildStudentActivityReport(studentId: string) {
  const [events, watchSessions, sessions, attempts] = await Promise.all([
    db.query.studentActivityEvents.findMany({ where: eq(studentActivityEvents.userId, studentId), orderBy: [desc(studentActivityEvents.occurredAt)], limit: 300 }),
    db.query.videoWatchSessions.findMany({ where: eq(videoWatchSessions.userId, studentId), orderBy: [desc(videoWatchSessions.startedAt)], limit: 200 }),
    db.query.examSessions.findMany({ where: eq(examSessions.userId, studentId), orderBy: [desc(examSessions.startedAt)], limit: 200 }),
    db.query.examAttempts.findMany({ where: eq(examAttempts.userId, studentId), orderBy: [desc(examAttempts.takenAt)], limit: 200 }),
  ])
  const videoIds = [...new Set(watchSessions.map(x => x.videoId))]
  const examIds = [...new Set([...sessions.map(x => x.examId), ...attempts.map(x => x.examId)])]
  const [videoRows, examRows] = await Promise.all([
    videoIds.length ? db.query.videos.findMany({ where: inArray(videos.id, videoIds), columns: { id: true, title: true } }) : [],
    examIds.length ? db.query.exams.findMany({ where: inArray(exams.id, examIds), columns: { id: true, title: true } }) : [],
  ])
  const videoNames = new Map(videoRows.map(x => [x.id, x.title]))
  const examNames = new Map(examRows.map(x => [x.id, x.title]))
  return {
    events,
    videoSessions: watchSessions.map(x => ({ ...x, videoTitle: videoNames.get(x.videoId) || 'فيديو' })),
    examSessions: sessions.map(x => ({ ...x, examTitle: examNames.get(x.examId) || 'امتحان' })),
    examAttempts: attempts.map(x => ({ id: x.id, examId: x.examId, examTitle: examNames.get(x.examId) || 'امتحان', attemptNo: x.attemptNo, score: x.score, totalPts: x.totalPts, pct: x.pct, passed: x.passed, takenAt: x.takenAt })),
  }
}

// ── Helper: remove sensitive fields ──────────
function safeUser(user: typeof users.$inferSelect) {
  const { password, verifyCode, verifyCodeExpiresAt, verifyCodeAttempts, passwordResetCode, passwordResetExpiresAt, passwordResetAttempts, sessionVersion, ...safe } = user
  return safe
}

export default auth
