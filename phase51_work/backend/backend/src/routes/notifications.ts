import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm'
import { db } from '../db/index.js'
import { notifications, notificationReads, users } from '../db/schema.js'
import { requireAuth } from '../middleware/auth.js'
import type { AppContext, AppVariables } from '../types.js'
import { uuid } from '../lib/auth.js'

const router = new Hono<{ Variables: AppVariables }>()

router.get('/', requireAuth, async (c: AppContext) => {
  const userId = c.get('userId')
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user) return c.json({ error: 'الحساب غير موجود' }, 404)
  const rows = await db.query.notifications.findMany({
    where: and(
      or(eq(notifications.userId, userId), isNull(notifications.userId)),
      or(isNull(notifications.stage), eq(notifications.stage, user.stage)),
    ),
    orderBy: [desc(notifications.createdAt)],
    limit: 100,
  })
  if (!rows.length) return c.json({ notifications: [], unread: 0 })
  const reads = await db.query.notificationReads.findMany({
    where: and(eq(notificationReads.userId, userId), inArray(notificationReads.notificationId, rows.map((row) => row.id))),
  })
  const readAtById = new Map(reads.map((receipt) => [receipt.notificationId, receipt.readAt]))
  const notificationsForUser = rows.map((row) => ({
    ...row,
    // Legacy read_at is meaningful only for a notification addressed to this user.
    readAt: readAtById.get(row.id) ?? (row.userId === userId ? row.readAt : null),
  }))
  return c.json({ notifications: notificationsForUser, unread: notificationsForUser.filter((row) => !row.readAt).length })
})

router.post('/read-all', requireAuth, async (c: AppContext) => {
  const userId = c.get('userId')
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user) return c.json({ error: 'الحساب غير موجود' }, 404)
  const visible = await db.query.notifications.findMany({
    where: and(
      or(eq(notifications.userId, userId), isNull(notifications.userId)),
      or(isNull(notifications.stage), eq(notifications.stage, user.stage)),
    ),
    columns: { id: true },
  })
  if (visible.length) {
    const now = new Date()
    await db.insert(notificationReads).values(visible.map((row) => ({ id: uuid(), notificationId: row.id, userId, readAt: now })))
      .onDuplicateKeyUpdate({ set: { readAt: now } })
  }
  return c.json({ message: 'تم تحديد الإشعارات كمقروءة' })
})

router.post('/:id/read', requireAuth, async (c: AppContext) => {
  const userId = c.get('userId')
  const id = c.req.param('id') as string
  const row = await db.query.notifications.findFirst({ where: eq(notifications.id, id) })
  if (!row || (row.userId !== null && row.userId !== userId)) return c.json({ error: 'الإشعار غير موجود' }, 404)
  if (row.stage) {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
    if (!user || user.stage !== row.stage) return c.json({ error: 'الإشعار غير متاح لهذا الحساب' }, 403)
  }
  const now = new Date()
  await db.insert(notificationReads).values({ id: uuid(), notificationId: id, userId, readAt: now })
    .onDuplicateKeyUpdate({ set: { readAt: now } })
  return c.json({ message: 'تم تحديد الإشعار كمقروء' })
})

export default router
