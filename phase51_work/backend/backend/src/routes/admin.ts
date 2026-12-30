import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { eq, desc, asc, count, and, gte, inArray, or, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import {
  users, devices, payments, videos,
  videoViews, examResults, questions, offers, subscriptions, notifications, editRequests,
  studentActivityEvents, videoWatchSessions, examAttempts, staffUserPermissions, adminAuditLogs,
  devices as devicesTable, studentParents, examSessions, qaMessages, notificationReads, boardDocuments
} from '../db/schema.js'
import { requireStudent, requirePermission, writeAdminAudit } from '../middleware/auth.js'
import { uuid, currentMonth, hashPassword } from '../lib/auth.js'
import { isUserSubscribed, getSubscribedUserIds } from '../lib/subscriptions.js'
import { getStaffPermissions, isSuperAdmin, countOtherSuperAdmins } from '../lib/staffAuthority.js'
import { checkDatabaseReady } from '../db/index.js'
import { getTelemetrySnapshot } from '../lib/telemetry.js'
import { getRecentErrors } from '../lib/observability.js'
import type { AppVariables } from '../types.js'

const adminRouter = new Hono<{ Variables: AppVariables }>()

// ══════════════════════════════════════════════
// SYSTEM HEALTH & OBSERVABILITY
// ══════════════════════════════════════════════
adminRouter.get('/system/health', requirePermission('system.view'), async (c) => {
  const databaseReady = await checkDatabaseReady()
  const memory = process.memoryUsage()
  const snapshot = getTelemetrySnapshot()
  return c.json({
    status: databaseReady ? 'healthy' : 'degraded',
    checkedAt: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    runtime: { node: process.version, environment: process.env.NODE_ENV || 'development' },
    database: { status: databaseReady ? 'connected' : 'unavailable' },
    memory: {
      rssBytes: memory.rss, heapUsedBytes: memory.heapUsed,
      heapTotalBytes: memory.heapTotal, externalBytes: memory.external,
    },
    requests: snapshot,
  }, databaseReady ? 200 : 503)
})

// Recent sanitized application errors (process-local; no request bodies or credentials).
adminRouter.get('/system/errors', requirePermission('system.view'), async (c) => {
  const rawLimit = Number(c.req.query('limit') || 50)
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 50
  return c.json({ errors: getRecentErrors(limit), limit, storage: 'process_memory' })
})

// ══════════════════════════════════════════════
// USERS
// ══════════════════════════════════════════════

// ── GET /admin/users ──────────────────────────
adminRouter.get('/users', requirePermission('students.view'), async (c) => {
  const stage = c.req.query('stage')

  const stageSchema = z.enum(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3'])
  const parsedStage = stage ? stageSchema.safeParse(stage) : null
  if (stage && !parsedStage?.success) return c.json({ error: 'المرحلة غير صحيحة' }, 400)
  const whereClause = parsedStage?.success
    ? and(eq(users.role, 'student'), eq(users.stage, parsedStage.data))
    : eq(users.role, 'student')

  const allUsers = await db.query.users.findMany({
    where: whereClause,
    orderBy: [desc(users.joinedAt)],
  })

  const month = currentMonth()

  const subscribed = await getSubscribedUserIds(month)
  const enriched = allUsers.map((u) => ({
    id:        u.id,
    name:      u.name,
    email:     u.email,
    phone:     u.phone,
    stage:     u.stage,
    section:   u.section,
    verified:  u.verified,
    isPaid:    subscribed.has(u.id),
    paidMonth: u.paidMonth,
    joinedAt:  u.joinedAt,
  }))

  return c.json({ users: enriched, total: enriched.length })
})

// ── GET /admin/users/:id — full profile ───────
adminRouter.get('/users/:id', requirePermission('students.view'), async (c) => {
  const id = c.req.param('id') as string

  const user = await db.query.users.findFirst({
    where: eq(users.id, id),
    with: { devices: true, payments: true },
  })

  if (!user) return c.json({ error: 'غير موجود' }, 404)

  const { password, verifyCode, verifyCodeExpiresAt, verifyCodeAttempts, verifyLockedUntil, passwordResetCode, passwordResetExpiresAt, passwordResetAttempts, passwordResetLockedUntil, loginFailedAttempts, loginLockedUntil, sessionVersion, ...safe } = user
  return c.json({ user: safe })
})

// ── DELETE /admin/users/:id ───────────────────
adminRouter.delete('/users/:id', requirePermission('students.delete'), async (c) => {
  const id = c.req.param('id') as string
  const target = await db.query.users.findFirst({ where: eq(users.id, id), columns: { id: true, role: true } })
  if (!target) return c.json({ error: 'الحساب غير موجود' }, 404)
  // This endpoint is for student/parent accounts only. Staff accounts are never deletable here.
  if (target.role === 'admin') return c.json({ error: 'لا يمكن حذف حساب موظف من هذه الصفحة' }, 403)

  // Remove the person's learning data together with the account (no FKs exist, so do it explicitly).
  // Payments/subscriptions are financial records and are intentionally kept.
  await db.transaction(async (tx) => {
    const own = await tx.select({ id: questions.id }).from(questions).where(eq(questions.userId, id))
    if (own.length) await tx.delete(qaMessages).where(inArray(qaMessages.questionId, own.map((q) => q.id)))
    await tx.delete(qaMessages).where(eq(qaMessages.senderId, id))
    await tx.delete(questions).where(eq(questions.userId, id))
    await tx.delete(devicesTable).where(eq(devicesTable.userId, id))
    await tx.delete(videoViews).where(eq(videoViews.userId, id))
    await tx.delete(videoWatchSessions).where(eq(videoWatchSessions.userId, id))
    await tx.delete(examResults).where(eq(examResults.userId, id))
    await tx.delete(examAttempts).where(eq(examAttempts.userId, id))
    await tx.delete(examSessions).where(eq(examSessions.userId, id))
    await tx.delete(studentActivityEvents).where(eq(studentActivityEvents.userId, id))
    await tx.delete(editRequests).where(eq(editRequests.userId, id))
    await tx.delete(notificationReads).where(eq(notificationReads.userId, id))
    await tx.delete(notifications).where(eq(notifications.userId, id))
    await tx.delete(boardDocuments).where(eq(boardDocuments.ownerUserId, id))
    await tx.delete(studentParents).where(or(eq(studentParents.studentId, id), eq(studentParents.parentId, id)))
    await tx.delete(users).where(eq(users.id, id))
  })
  await writeAdminAudit(c, 'student.deleted', 'user', id)
  return c.json({ message: 'تم حذف الحساب' })
})

// ── POST /admin/users/:id/reset-pass ─────────
adminRouter.post('/users/:id/reset-pass', requirePermission('students.reset_password'), zValidator('json', z.object({
  newPassword: z.string().min(8).max(128),
})), async (c) => {
  const id  = c.req.param('id') as string
  const { newPassword } = c.req.valid('json')

  const target = await db.query.users.findFirst({ where: eq(users.id, id), columns: { id: true, role: true } })
  if (!target) return c.json({ error: 'الحساب غير موجود' }, 404)
  // A delegated staff member must never be able to take over another staff/main-admin account.
  if (target.role === 'admin') {
    const callerPerms = await getStaffPermissions(c.get('userId'))
    if (!isSuperAdmin(callerPerms) || target.id === c.get('userId')) {
      return c.json({ error: 'لا يمكنك تغيير كلمة مرور حساب موظف' }, 403)
    }
  }

  const hash = await hashPassword(newPassword)
  await db.update(users).set({
    password: hash,
    sessionVersion: sql`${users.sessionVersion} + 1`,
    loginFailedAttempts: 0,
    loginLockedUntil: null,
  }).where(eq(users.id, id))
  await writeAdminAudit(c, 'student.password_reset', 'user', id)

  return c.json({ message: 'تم إعادة تعيين كلمة المرور' })
})

// ── PUT /admin/users/:id/subscription ────────
adminRouter.put('/users/:id/subscription', requirePermission('subscriptions.manage'), zValidator('json', z.object({
  paidMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable(),
})), async (c) => {
  const id = c.req.param('id') as string
  const { paidMonth } = c.req.valid('json')

  const targetMonth = paidMonth ?? currentMonth()
  if (paidMonth) {
    await db.insert(subscriptions).values({
      id: uuid(), userId: id, month: targetMonth, status: 'active',
      startsAt: new Date(`${targetMonth}-01T00:00:00.000Z`),
      endsAt: new Date(Date.UTC(Number(targetMonth.slice(0, 4)), Number(targetMonth.slice(5, 7)), 1)),
    }).onDuplicateKeyUpdate({ set: { status: 'active' } })
    // Keep the legacy column in sync temporarily for older clients.
    await db.update(users).set({ paidMonth }).where(eq(users.id, id))
  } else {
    await db.update(subscriptions).set({ status: 'cancelled' })
      .where(and(eq(subscriptions.userId, id), eq(subscriptions.month, targetMonth)))
    await db.update(users).set({ paidMonth: null }).where(eq(users.id, id))
  }
  await writeAdminAudit(c, 'subscription.updated', 'user', id, { paidMonth })
  return c.json({ message: 'تم تعديل الاشتراك' })
})


// ══════════════════════════════════════════════
// STUDENT PROFILE EDIT REQUESTS
// ══════════════════════════════════════════════
adminRouter.post('/edit-requests', requireStudent, zValidator('json', z.object({
  field: z.string().trim().min(2).max(100),
  reason: z.string().trim().max(1500).optional(),
})), async (c) => {
  const body = c.req.valid('json')
  const userId = c.get('userId')
  const pending = await db.query.editRequests.findFirst({
    where: and(eq(editRequests.userId, userId), eq(editRequests.status, 'pending')),
  })
  if (pending) return c.json({ error: 'لديك طلب تعديل قيد المراجعة بالفعل' }, 409)
  await db.insert(editRequests).values({
    id: uuid(), userId, field: body.field, reason: body.reason ?? null, status: 'pending',
  })
  return c.json({ message: 'تم إرسال طلب التعديل إلى المدرس' }, 201)
})

adminRouter.get('/edit-requests', requirePermission('students.manage_requests'), async (c) => {
  const status = c.req.query('status') ?? 'pending'
  const statusSchema = z.enum(['pending', 'approved', 'rejected', 'all'])
  const parsed = statusSchema.safeParse(status)
  if (!parsed.success) return c.json({ error: 'حالة الطلب غير صحيحة' }, 400)
  const rows = await db.query.editRequests.findMany({
    where: parsed.data === 'all' ? undefined : eq(editRequests.status, parsed.data),
    orderBy: [desc(editRequests.createdAt)],
  })
  const enriched = await Promise.all(rows.map(async (request) => {
    const user = await db.query.users.findFirst({ where: eq(users.id, request.userId) })
    return { ...request, userName: user?.name, userEmail: user?.email, userStage: user?.stage }
  }))
  return c.json({ requests: enriched })
})

adminRouter.post('/edit-requests/:id/:decision', requirePermission('students.manage_requests'), async (c) => {
  const id = c.req.param('id') as string
  const decision = c.req.param('decision') as string
  if (decision !== 'approve' && decision !== 'reject') return c.json({ error: 'الإجراء غير صحيح' }, 400)
  const request = await db.query.editRequests.findFirst({ where: eq(editRequests.id, id) })
  if (!request) return c.json({ error: 'طلب التعديل غير موجود' }, 404)
  if (request.status !== 'pending') return c.json({ error: 'تمت مراجعة هذا الطلب بالفعل' }, 409)
  await db.update(editRequests).set({ status: decision === 'approve' ? 'approved' : 'rejected' })
    .where(and(eq(editRequests.id, id), eq(editRequests.status, 'pending')))
  await writeAdminAudit(c, `student.edit_request.${decision}`, 'edit_request', id)
  return c.json({ message: decision === 'approve' ? 'تمت الموافقة على الطلب' : 'تم رفض الطلب' })
})

// ══════════════════════════════════════════════
// DEVICES
// ══════════════════════════════════════════════

// ── GET /admin/devices — pending devices ──────
adminRouter.get('/devices', requirePermission('devices.manage'), async (c) => {
  const rawStatus = c.req.query('status') || 'pending'
  const deviceStatusSchema = z.enum(['pending', 'approved', 'rejected'])
  const parsedStatus = deviceStatusSchema.safeParse(rawStatus)
  if (!parsedStatus.success) return c.json({ error: 'حالة الجهاز غير صحيحة' }, 400)

  const rows = await db.query.devices.findMany({
    where: eq(devices.status, parsedStatus.data),
    orderBy: [desc(devices.createdAt)],
  })

  const enriched = await Promise.all(rows.map(async d => {
    const user = await db.query.users.findFirst({ where: eq(users.id, d.userId) })
    return { ...d, userName: user?.name, userStage: user?.stage }
  }))

  return c.json({ devices: enriched })
})

// ── POST /admin/devices/:id/approve ──────────
adminRouter.post('/devices/:id/approve', requirePermission('devices.manage'), async (c) => {
  const id = c.req.param('id') as string
  await db.update(devices).set({ status: 'approved' }).where(eq(devices.id, id))
  await writeAdminAudit(c, 'device.approved', 'device', id)
  return c.json({ message: 'تم الموافقة على الجهاز ✅' })
})

// ── POST /admin/devices/:id/reject ───────────
adminRouter.post('/devices/:id/reject', requirePermission('devices.manage'), async (c) => {
  const id = c.req.param('id') as string
  await db.update(devices).set({ status: 'rejected' }).where(eq(devices.id, id))
  await writeAdminAudit(c, 'device.rejected', 'device', id)
  return c.json({ message: 'تم رفض الجهاز' })
})

// ══════════════════════════════════════════════
// ANALYTICS
// ══════════════════════════════════════════════

// ── GET /admin/analytics — dashboard stats ────
adminRouter.get('/analytics', requirePermission('analytics.view'), async (c) => {
  const month = currentMonth()

  // Total students
  const [totalStudents] = await db.select({ count: count() }).from(users)
    .where(eq(users.role, 'student'))

  // Paid this month — subscriptions table is authoritative.
  const activeSubscriptions = await db.query.subscriptions.findMany({
    where: and(eq(subscriptions.month, month), eq(subscriptions.status, 'active')),
  })
  const paidUserIds = new Set(activeSubscriptions.map((sub) => sub.userId))
  const paidThisMonth = { count: paidUserIds.size }

  // Pending payments
  const [pendingPayments] = await db.select({ count: count() }).from(payments)
    .where(and(eq(payments.month, month), eq(payments.status, 'pending')))

  // Pending Q&A
  const [pendingQA] = await db.select({ count: count() }).from(questions)
    .where(eq(questions.status, 'pending'))

  // Pending devices
  const [pendingDevices] = await db.select({ count: count() }).from(devices)
    .where(eq(devices.status, 'pending'))

  // Total videos
  const [totalVideos] = await db.select({ count: count() }).from(videos)
    .where(eq(videos.status, 'ready'))

  // Total revenue this month
  const monthPayments = await db.query.payments.findMany({
    where: and(eq(payments.month, month), eq(payments.status, 'accepted')),
  })
  const revenue = monthPayments.reduce((s, p) => s + p.amount, 0)

  // Per-stage breakdown
  const stages = ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3'] as const
  const stageStats = await Promise.all(stages.map(async (stage) => {
    const stageUsers = await db.query.users.findMany({
      where: and(eq(users.stage, stage), eq(users.role, 'student')),
    })
    const paidCount = stageUsers.filter((student) => paidUserIds.has(student.id)).length
    return { stage, total: stageUsers.length, paid: paidCount }
  }))

  return c.json({
    totalStudents:   totalStudents.count,
    paidThisMonth:   paidThisMonth.count,
    pendingPayments: pendingPayments.count,
    pendingQA:       pendingQA.count,
    pendingDevices:  pendingDevices.count,
    totalVideos:     totalVideos.count,
    revenue,
    month,
    stageStats,
  })
})

// ── GET /admin/analytics/videos — per-video stats ──
adminRouter.get('/analytics/videos', requirePermission('analytics.view'), async (c) => {
  const allVideos = await db.query.videos.findMany({
    where: eq(videos.status, 'ready'),
  })

  const stats = await Promise.all(allVideos.map(async v => {
    const [viewCount] = await db.select({ count: count() }).from(videoViews)
      .where(eq(videoViews.videoId, v.id))
    const [completions] = await db.select({ count: count() }).from(videoViews)
      .where(and(eq(videoViews.videoId, v.id), eq(videoViews.completed, true)))

    return {
      id:          v.id,
      title:       v.title,
      stage:       v.stage,
      views:       viewCount.count,
      completions: completions.count,
      completionRate: viewCount.count > 0
        ? Math.round((completions.count / viewCount.count) * 100)
        : 0,
    }
  }))

  return c.json({ videos: stats })
})

// ══════════════════════════════════════════════
// OFFERS
// ══════════════════════════════════════════════

// ── GET /admin/offers ─────────────────────────
adminRouter.get('/offers', requirePermission('offers.manage'), async (c) => {
  const rows = await db.query.offers.findMany({ orderBy: [desc(offers.createdAt)] })
  return c.json({ offers: rows })
})

// Also expose active offers to students
adminRouter.get('/offers/active', async (c) => {
  const rows = await db.query.offers.findMany({ where: eq(offers.active, true) })
  return c.json({ offers: rows })
})

// ── POST /admin/offers ────────────────────────
adminRouter.post('/offers', requirePermission('offers.manage'), zValidator('json', z.object({
  title:      z.string().min(1),
  details:    z.string().optional(),
  discount:   z.number().min(0).max(100).optional(),
  validUntil: z.string().optional(),
})), async (c) => {
  const body = c.req.valid('json')

  const offerId = uuid()
  await db.insert(offers).values({ id: offerId, ...body, active: true })
  await writeAdminAudit(c, 'offer.created', 'offer', offerId)
  return c.json({ message: 'تم إضافة العرض' }, 201)
})

// ── DELETE /admin/offers/:id ──────────────────
adminRouter.delete('/offers/:id', requirePermission('offers.manage'), async (c) => {
  const id = c.req.param('id') as string
  await db.delete(offers).where(eq(offers.id, id))
  await writeAdminAudit(c, 'offer.deleted', 'offer', id)
  return c.json({ message: 'تم حذف العرض' })
})



// ─────────────────────────────────────────────
// NOTIFICATIONS
// ─────────────────────────────────────────────
adminRouter.post('/notifications', requirePermission('notifications.send'), zValidator('json', z.object({
  title: z.string().trim().min(2).max(180),
  body: z.string().trim().min(2).max(4000),
  kind: z.enum(['info', 'success', 'warning', 'payment', 'lesson']).default('info'),
  target: z.discriminatedUnion('type', [
    z.object({ type: z.literal('all') }),
    z.object({ type: z.literal('stage'), stage: z.enum(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']) }),
    z.object({ type: z.literal('user'), userId: z.string().uuid() }),
  ]),
})), async (c) => {
  const body = c.req.valid('json')
  let recipients: Array<{ id: string }> = []
  if (body.target.type === 'user') {
    const user = await db.query.users.findFirst({ where: eq(users.id, body.target.userId) })
    if (!user) return c.json({ error: 'الحساب المستهدف غير موجود' }, 404)
    recipients = [{ id: user.id }]
  } else {
    const where = body.target.type === 'stage'
      ? and(eq(users.stage, body.target.stage), eq(users.role, 'student'))
      : eq(users.role, 'student')
    recipients = await db.query.users.findMany({ where, columns: { id: true } })
  }
  if (recipients.length === 0) return c.json({ error: 'لا يوجد مستلمون لهذا الإشعار' }, 404)
  await db.insert(notifications).values(recipients.map((user) => ({
    id: uuid(), userId: user.id, stage: null, title: body.title, body: body.body, kind: body.kind,
  })))
  return c.json({ message: 'تم إرسال الإشعار', recipients: recipients.length }, 201)
})


// ══════════════════════════════════════════════
// PHASE 21 — ACTIVITY ANALYTICS
// ══════════════════════════════════════════════
adminRouter.get('/activity-analytics', requirePermission('activity.view'), async (c) => {
  const daysRaw = Number(c.req.query('days') || 30)
  const days = [7, 30, 90].includes(daysRaw) ? daysRaw : 30
  const stageRaw = c.req.query('stage')
  const stageSchema = z.enum(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3'])
  const parsedStage = stageRaw ? stageSchema.safeParse(stageRaw) : null
  if (stageRaw && !parsedStage?.success) return c.json({ error: 'المرحلة غير صحيحة' }, 400)

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const studentWhere = parsedStage?.success
    ? and(eq(users.role, 'student'), eq(users.stage, parsedStage.data))
    : eq(users.role, 'student')
  const students = await db.query.users.findMany({
    where: studentWhere,
    columns: { id: true, name: true, stage: true, joinedAt: true },
    orderBy: [asc(users.name)],
    limit: 10000,
  })
  const ids = students.map((student) => student.id)
  if (!ids.length) return c.json({ days, since, totals: { students: 0, activeStudents: 0, inactiveStudents: 0, logins: 0, videoMinutes: 0, examAttempts: 0, averageExamPct: null }, daily: [], ranking: [], inactive: [] })

  // Keep the query bounded. The API is an admin-only aggregate, not a raw data export.
  const [events, watchSessions, attempts] = await Promise.all([
    db.query.studentActivityEvents.findMany({ where: and(inArray(studentActivityEvents.userId, ids), gte(studentActivityEvents.occurredAt, since)), orderBy: [desc(studentActivityEvents.occurredAt)], limit: 30000 }),
    db.query.videoWatchSessions.findMany({ where: and(inArray(videoWatchSessions.userId, ids), gte(videoWatchSessions.startedAt, since)), limit: 30000 }),
    db.query.examAttempts.findMany({ where: and(inArray(examAttempts.userId, ids), gte(examAttempts.takenAt, since)), limit: 30000 }),
  ])

  const byStudent = new Map(students.map((student) => [student.id, {
    id: student.id, name: student.name, stage: student.stage,
    lastActivityAt: null as Date | null, logins: 0, videoSecs: 0,
    examAttempts: 0, examPctTotal: 0,
  }]))
  const dailyMap = new Map<string, { date: string; logins: number; videoSessions: number; examAttempts: number; activeStudents: Set<string> }>()
  const dayKey = (date: Date) => {
    const y = date.getFullYear(), m = String(date.getMonth() + 1).padStart(2, '0'), d = String(date.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  for (let offset = days - 1; offset >= 0; offset--) {
    const date = new Date(); date.setHours(0, 0, 0, 0); date.setDate(date.getDate() - offset)
    const key = dayKey(date)
    dailyMap.set(key, { date: key, logins: 0, videoSessions: 0, examAttempts: 0, activeStudents: new Set() })
  }
  for (const event of events) {
    const aggregate = byStudent.get(event.userId); if (!aggregate) continue
    if (!aggregate.lastActivityAt || event.occurredAt > aggregate.lastActivityAt) aggregate.lastActivityAt = event.occurredAt
    const day = dailyMap.get(dayKey(event.occurredAt));
    if (day) { day.activeStudents.add(event.userId); if (event.eventType === 'login') { aggregate.logins++; day.logins++ } }
  }
  for (const session of watchSessions) {
    const aggregate = byStudent.get(session.userId); if (!aggregate) continue
    aggregate.videoSecs += Math.max(0, Number(session.watchedSecs || 0))
    if (!aggregate.lastActivityAt || session.lastHeartbeatAt > aggregate.lastActivityAt) aggregate.lastActivityAt = session.lastHeartbeatAt
    const day = dailyMap.get(dayKey(session.startedAt)); if (day) { day.videoSessions++; day.activeStudents.add(session.userId) }
  }
  for (const attempt of attempts) {
    const aggregate = byStudent.get(attempt.userId); if (!aggregate) continue
    aggregate.examAttempts++; aggregate.examPctTotal += Number(attempt.pct || 0)
    if (!aggregate.lastActivityAt || attempt.takenAt > aggregate.lastActivityAt) aggregate.lastActivityAt = attempt.takenAt
    const day = dailyMap.get(dayKey(attempt.takenAt)); if (day) { day.examAttempts++; day.activeStudents.add(attempt.userId) }
  }

  const aggregates = [...byStudent.values()]
  const active = aggregates.filter((student) => student.lastActivityAt && student.lastActivityAt >= since)
  const inactiveAll = aggregates.filter((student) => !student.lastActivityAt || student.lastActivityAt < new Date(Date.now() - 7 * 86400000))
    .sort((a, b) => (a.lastActivityAt?.getTime() || 0) - (b.lastActivityAt?.getTime() || 0))
  const inactive = inactiveAll.slice(0, 100)
    .map((student) => ({ ...student, daysSinceActivity: student.lastActivityAt ? Math.floor((Date.now() - student.lastActivityAt.getTime()) / 86400000) : null, videoMinutes: Math.round(student.videoSecs / 60), averageExamPct: student.examAttempts ? Math.round(student.examPctTotal / student.examAttempts) : null }))
  const ranking = aggregates
    .filter((student) => student.logins || student.videoSecs || student.examAttempts)
    .sort((a, b) => (b.videoSecs + b.logins * 300 + b.examAttempts * 600) - (a.videoSecs + a.logins * 300 + a.examAttempts * 600))
    .slice(0, 20)
    .map((student, index) => ({ rank: index + 1, id: student.id, name: student.name, stage: student.stage, logins: student.logins, videoMinutes: Math.round(student.videoSecs / 60), examAttempts: student.examAttempts, averageExamPct: student.examAttempts ? Math.round(student.examPctTotal / student.examAttempts) : null, lastActivityAt: student.lastActivityAt }))
  const totalVideoSecs = aggregates.reduce((sum, student) => sum + student.videoSecs, 0)
  const totalAttempts = attempts.length
  return c.json({
    days, since,
    totals: {
      students: students.length, activeStudents: active.length,
      inactiveStudents: inactiveAll.length, logins: events.filter((event) => event.eventType === 'login').length,
      videoMinutes: Math.round(totalVideoSecs / 60), videoSessions: watchSessions.length,
      examAttempts: totalAttempts,
      averageExamPct: totalAttempts ? Math.round(attempts.reduce((sum, attempt) => sum + Number(attempt.pct || 0), 0) / totalAttempts) : null,
      activityRate: students.length ? Math.round(active.length / students.length * 100) : 0,
    },
    daily: [...dailyMap.values()].map((day) => ({ date: day.date, logins: day.logins, videoSessions: day.videoSessions, examAttempts: day.examAttempts, activeStudents: day.activeStudents.size })),
    ranking, inactive,
  })
})

// ─────────────────────────────────────────────
// STAFF RBAC & AUDIT MANAGEMENT (Phase 25)
// ─────────────────────────────────────────────
const STAFF_PERMISSION_CATALOG = [
  'students.view', 'students.delete', 'students.reset_password', 'students.manage_requests',
  'subscriptions.manage', 'notifications.send', 'content.manage', 'exams.manage',
  'payments.review', 'reports.view', 'activity.view', 'analytics.view', 'system.view',
  'devices.manage', 'offers.manage', 'staff.permissions.manage', 'audit.view', 'messaging.manage', 'boards.manage',
] as const

adminRouter.get('/staff/permissions/catalog', requirePermission('staff.permissions.manage'), async (c) =>
  c.json({ permissions: STAFF_PERMISSION_CATALOG.map((key) => ({ key })) }))

adminRouter.get('/staff/:userId/permissions', requirePermission('staff.permissions.manage'), async (c) => {
  const userId = c.req.param('userId') as string
  const rows = await db.select({ permission: staffUserPermissions.permission, grantedBy: staffUserPermissions.grantedBy, createdAt: staffUserPermissions.createdAt })
    .from(staffUserPermissions).where(eq(staffUserPermissions.userId, userId))
  return c.json({ userId, permissions: rows.filter((r) => r.permission !== 'rbac.profile'), legacySuperAdmin: !rows.some((r) => r.permission === 'rbac.profile') })
})

adminRouter.put('/staff/:userId/permissions', requirePermission('staff.permissions.manage'), zValidator('json', z.object({
  permissions: z.array(z.string().min(1).max(80)).max(30),
})), async (c) => {
  const userId = c.req.param('userId') as string
  const callerId = c.get('userId')
  const target = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!target || target.role !== 'admin') return c.json({ error: 'حساب الموظف غير موجود' }, 404)
  if (userId === callerId) return c.json({ error: 'لا يمكن تعديل صلاحيات حسابك من نفس الحساب' }, 400)
  const { permissions } = c.req.valid('json')
  const wanted = [...new Set(permissions)]
  const invalid = wanted.filter((p) => !STAFF_PERMISSION_CATALOG.includes(p as any) && p !== '*')
  if (invalid.length) return c.json({ error: 'توجد صلاحيات غير معروفة', invalid }, 400)

  const callerPerms = await getStaffPermissions(callerId)
  const targetPerms = await getStaffPermissions(userId)
  if (!isSuperAdmin(callerPerms)) {
    // Delegated staff can neither touch the main admin nor hand out power they do not hold.
    if (isSuperAdmin(targetPerms)) return c.json({ error: 'لا يمكنك تعديل صلاحيات المدير الرئيسي' }, 403)
    const notHeld = wanted.filter((p) => !callerPerms.includes(p))
    if (notHeld.length) return c.json({ error: 'لا يمكنك منح صلاحيات لا تملكها', notHeld }, 403)
  }
  // Never leave the platform without a main admin.
  if (isSuperAdmin(targetPerms) && !wanted.includes('*') && (await countOtherSuperAdmins(userId)) === 0) {
    return c.json({ error: 'لا يمكن إزالة صلاحيات آخر مدير رئيسي' }, 409)
  }

  // One transaction: otherwise there is a moment with no rows = "legacy super admin".
  await db.transaction(async (tx) => {
    await tx.delete(staffUserPermissions).where(eq(staffUserPermissions.userId, userId))
    await tx.insert(staffUserPermissions).values(['rbac.profile', ...wanted].map((permission) => ({
      id: uuid(), userId, permission, grantedBy: callerId,
    })))
  })
  await writeAdminAudit(c, 'staff.permissions.updated', 'user', userId, { permissions: wanted })
  return c.json({ message: 'تم تحديث الصلاحيات', permissions: wanted })
})

adminRouter.get('/audit-logs', requirePermission('audit.view'), async (c) => {
  const rawLimit = Number(c.req.query('limit') || 50)
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 50
  const rows = await db.select().from(adminAuditLogs).orderBy(desc(adminAuditLogs.createdAt)).limit(limit)
  return c.json({ logs: rows, limit })
})

export default adminRouter
