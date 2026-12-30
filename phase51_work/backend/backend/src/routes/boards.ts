import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { and, desc, eq, or } from 'drizzle-orm'
import { db } from '../db/index.js'
import { boardDocuments, users, subjects, staffUserPermissions } from '../db/schema.js'
import { requireAuth } from '../middleware/auth.js'
import { uuid } from '../lib/auth.js'
import { STAGES } from '../lib/stages.js'
import type { AppVariables } from '../types.js'

const router = new Hono<{ Variables: AppVariables }>()
const stageSchema = z.enum(STAGES)

async function canManageAllBoards(userId: string): Promise<boolean> {
  const grants = await db.select({ permission: staffUserPermissions.permission })
    .from(staffUserPermissions).where(eq(staffUserPermissions.userId, userId))
  const hasProfile = grants.some((grant) => grant.permission === 'rbac.profile')
  return !hasProfile || grants.some((grant) => grant.permission === '*' || grant.permission === 'boards.manage')
}

const contentSchema = z.object({
  version: z.literal(1),
  strokes: z.array(z.object({ color: z.string().max(30), width: z.number().min(1).max(30), points: z.array(z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })).max(5000) })).max(500),
}).refine(v => JSON.stringify(v).length <= 900_000, 'محتوى السبورة كبير جداً')

router.use('*', requireAuth)
router.get('/', async c => {
  const userId = c.get('userId') as string
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user || user.role === 'parent') return c.json({ error: 'هذه الخدمة متاحة للطالب والمدرس فقط' }, 403)
  const fullAccess = user.role === 'admin' && await canManageAllBoards(userId)
  const rows = await db.query.boardDocuments.findMany({
    where: fullAccess ? undefined : user.role === 'admin' ? eq(boardDocuments.ownerUserId, userId) : or(eq(boardDocuments.ownerUserId, userId), and(eq(boardDocuments.stage, user.stage), eq(boardDocuments.visibility, 'stage'))),
    orderBy: [desc(boardDocuments.updatedAt)],
  })
  return c.json({ boards: rows })
})

router.post('/', zValidator('json', z.object({ title: z.string().trim().min(1).max(160), stage: stageSchema, subjectId: z.string().uuid().optional(), videoId: z.string().uuid().optional(), visibility: z.enum(['private','stage']).default('private'), content: contentSchema })), async c => {
  const userId = c.get('userId') as string
  const role = c.get('userRole') as string
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user || role === 'parent') return c.json({ error: 'غير مسموح' }, 403)
  const body = c.req.valid('json')
  const fullAccess = role === 'admin' && await canManageAllBoards(userId)
  if (!fullAccess && body.stage !== user.stage) return c.json({ error: 'لا يمكنك إنشاء سبورة لمرحلة أخرى' }, 403)
  if (!fullAccess && body.visibility === 'stage') return c.json({ error: 'مشاركة السبورة مع المرحلة متاحة للمدرس المخول فقط' }, 403)
  if (body.subjectId) { const sub = await db.query.subjects.findFirst({ where: eq(subjects.id, body.subjectId) }); if (!sub || sub.stage !== body.stage) return c.json({ error: 'المادة لا تتبع المرحلة المختارة' }, 400) }
  const id = uuid()
  await db.insert(boardDocuments).values({ id, ownerUserId: userId, title: body.title, stage: body.stage, subjectId: body.subjectId, videoId: body.videoId, visibility: body.visibility, content: body.content })
  return c.json({ id, message: 'تم حفظ السبورة' }, 201)
})

router.put('/:id', zValidator('json', z.object({ title: z.string().trim().min(1).max(160).optional(), content: contentSchema.optional(), visibility: z.enum(['private','stage']).optional() }).refine(v => Object.keys(v).length > 0)), async c => {
  const userId = c.get('userId') as string; const role = c.get('userRole') as string; const id = c.req.param('id') as string
  const board = await db.query.boardDocuments.findFirst({ where: eq(boardDocuments.id, id) })
  if (!board) return c.json({ error: 'السبورة غير موجودة' }, 404)
  const fullAccess = role === 'admin' && await canManageAllBoards(userId)
  if (board.ownerUserId !== userId && !fullAccess) return c.json({ error: 'لا تملك صلاحية تعديل هذه السبورة' }, 403)
  const body = c.req.valid('json')
  if (!fullAccess && body.visibility === 'stage') return c.json({ error: 'المشاركة متاحة للمدرس المخول فقط' }, 403)
  await db.update(boardDocuments).set(body).where(eq(boardDocuments.id, id))
  return c.json({ message: 'تم تحديث السبورة' })
})

router.delete('/:id', async c => {
  const userId = c.get('userId') as string; const role = c.get('userRole') as string; const id = c.req.param('id') as string
  const board = await db.query.boardDocuments.findFirst({ where: eq(boardDocuments.id, id) })
  if (!board) return c.json({ error: 'السبورة غير موجودة' }, 404)
  const fullAccess = role === 'admin' && await canManageAllBoards(userId)
  if (board.ownerUserId !== userId && !fullAccess) return c.json({ error: 'لا تملك صلاحية حذف هذه السبورة' }, 403)
  await db.delete(boardDocuments).where(eq(boardDocuments.id, id))
  return c.json({ message: 'تم حذف السبورة' })
})
export default router
