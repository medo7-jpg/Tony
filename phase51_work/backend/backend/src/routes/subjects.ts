import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { and, asc, eq } from 'drizzle-orm'
import { db } from '../db/index.js'
import { subjects, users } from '../db/schema.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { uuid } from '../lib/auth.js'

const subjectsRouter = new Hono()
const stageSchema = z.enum(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3'])

subjectsRouter.get('/', requireAuth, async (c) => {
  const userId = (c as any).get('userId') as string
  const user = await db.query.users.findFirst({ where: eq(users.id, String(userId)) })
  if (!user) return c.json({ error: 'الحساب غير موجود' }, 404)

  const requestedStage = c.req.query('stage')
  const stage = user.role === 'admin' && requestedStage ? requestedStage : user.stage
  if (!stageSchema.safeParse(stage).success) return c.json({ error: 'مرحلة غير صحيحة' }, 400)

  const includeInactive = user.role === 'admin' && c.req.query('includeInactive') === 'true'
  const rows = await db.query.subjects.findMany({
    where: and(eq(subjects.stage, stage as any), includeInactive ? undefined : eq(subjects.active, true)),
    orderBy: [asc(subjects.name)],
  })
  return c.json({ subjects: rows })
})

subjectsRouter.post('/admin', requirePermission('content.manage'), zValidator('json', z.object({
  name: z.string().trim().min(2).max(100),
  stage: stageSchema,
})), async (c) => {
  const body = c.req.valid('json')
  const existing = await db.query.subjects.findMany({
    where: eq(subjects.stage, body.stage),
  })
  // A duplicate name is rejected case-insensitively within the stage.
  if (existing.some(row => row.name.trim().toLocaleLowerCase() === body.name.toLocaleLowerCase())) {
    return c.json({ error: 'المادة موجودة بالفعل في هذه المرحلة' }, 409)
  }
  const id = uuid()
  await db.insert(subjects).values({ id, name: body.name, stage: body.stage, active: true })
  return c.json({ message: 'تمت إضافة المادة', id }, 201)
})

subjectsRouter.put('/admin/:id', requirePermission('content.manage'), zValidator('json', z.object({
  name: z.string().trim().min(2).max(100).optional(),
  active: z.boolean().optional(),
}).refine(v => Object.keys(v).length > 0)), async (c) => {
  const id = c.req.param('id') as string
  const body = c.req.valid('json')
  const subject = await db.query.subjects.findFirst({ where: eq(subjects.id, id) })
  if (!subject) return c.json({ error: 'المادة غير موجودة' }, 404)
  if (body.name && body.name.trim().toLocaleLowerCase() !== subject.name.trim().toLocaleLowerCase()) {
    const peers = await db.query.subjects.findMany({ where: eq(subjects.stage, subject.stage) })
    if (peers.some(row => row.id !== id && row.name.trim().toLocaleLowerCase() === body.name!.trim().toLocaleLowerCase())) return c.json({ error: 'يوجد اسم مادة مطابق في هذه المرحلة' }, 409)
  }
  await db.update(subjects).set(body).where(eq(subjects.id, id))
  return c.json({ message: 'تم تحديث المادة' })
})

export default subjectsRouter
