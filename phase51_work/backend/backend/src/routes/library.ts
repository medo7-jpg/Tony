import { Hono } from 'hono'
import { and, asc, eq } from 'drizzle-orm'
import { db } from '../db/index.js'
import { libraryResources, users, subjects, staffUserPermissions } from '../db/schema.js'
import { requireAuth, requirePermission } from '../middleware/auth.js'
import { uploadToBunny, deleteFromBunny } from '../lib/bunny.js'
import { uuid } from '../lib/auth.js'
import { isStage } from '../lib/stages.js'
import { decideLibraryAccess } from '../lib/libraryAccess.js'

const router = new Hono()
router.get('/', requireAuth, async c => {
  const userId = c.get('userId') as string
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user || user.role === 'parent') return c.json({ error: 'هذه المكتبة متاحة للطالب والمدرس فقط' }, 403)
  const requestedStage = c.req.query('stage')
  const subjectId = c.req.query('subjectId')
  if (requestedStage && !isStage(requestedStage)) return c.json({ error: 'مرحلة غير صحيحة' }, 400)
  const grants = user.role === 'admin'
    ? await db.select({ permission: staffUserPermissions.permission }).from(staffUserPermissions).where(eq(staffUserPermissions.userId, userId))
    : []
  const access = decideLibraryAccess({ role: user.role, ownStage: user.stage, requestedStage, permissions: grants.map(g => g.permission) })
  if (!access.allowed) return c.json({ error: 'ليس لديك صلاحية لعرض مكتبة هذه المرحلة' }, 403)
  const stage = access.stageFilter
  const rows = await db.query.libraryResources.findMany({ where: and(eq(libraryResources.active, true), stage ? eq(libraryResources.stage, stage as any) : undefined, subjectId ? eq(libraryResources.subjectId, subjectId) : undefined), orderBy: [asc(libraryResources.stage), asc(libraryResources.subjectId), asc(libraryResources.section), asc(libraryResources.order), asc(libraryResources.title)] })
  const subjectRows = await db.query.subjects.findMany()
  const subjectNames = new Map(subjectRows.map(subject => [subject.id, subject.name]))
  return c.json({ resources: rows.map(resource => ({ ...resource, subjectName: resource.subjectId ? subjectNames.get(resource.subjectId) ?? null : null })) })
})

router.post('/admin/upload', requirePermission('content.manage'), async c => {
  const form = await c.req.formData()
  const file = form.get('file') as File | null
  const title = String(form.get('title') || '').trim()
  const description = String(form.get('description') || '')
  const stage = String(form.get('stage') || '')
  const subjectId = String(form.get('subjectId') || '') || undefined
  const section = String(form.get('section') || '') || undefined
  const order = Number(form.get('order') || 0)
  if (section && !/^\d{4}-(0[1-9]|1[0-2])$/.test(section)) return c.json({ error: 'صيغة الشهر غير صحيحة' }, 400)
  if (!Number.isInteger(order) || order < 0 || order > 100000) return c.json({ error: 'الترتيب غير صحيح' }, 400)
  if (!file || !title || !isStage(stage)) return c.json({ error: 'الملف والعنوان والمرحلة مطلوبة' }, 400)
  if (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf')) return c.json({ error: 'المسموح حالياً ملفات PDF فقط' }, 415)
  if (file.size < 1 || file.size > 20 * 1024 * 1024) return c.json({ error: 'حجم الملف يجب ألا يتجاوز 20 ميجابايت' }, 413)
  if (subjectId) { const subject = await db.query.subjects.findFirst({ where: eq(subjects.id, subjectId) }); if (!subject || subject.stage !== stage) return c.json({ error: 'المادة لا تتبع المرحلة المختارة' }, 400) }
  const id = uuid(); const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120)
  const path = `library/${id}-${safeName}`
  const pdfBytes = Buffer.from(await file.arrayBuffer())
  if (pdfBytes.subarray(0, 5).toString('latin1') !== '%PDF-') return c.json({ error: 'الملف ليس PDF صالحاً' }, 415)
  const fileUrl = await uploadToBunny(pdfBytes, path, 'application/pdf')
  await db.insert(libraryResources).values({ id, title, description: description || undefined, stage, subjectId, section, order, fileUrl, fileName: file.name, fileSize: file.size, mimeType: 'application/pdf', active: true })
  return c.json({ id, fileUrl, message: 'تم رفع الملف إلى المكتبة' }, 201)
})

router.put('/admin/:id', requirePermission('content.manage'), async c => {
  const id = c.req.param('id') as string; const existing = await db.query.libraryResources.findFirst({ where: eq(libraryResources.id, id) })
  if (!existing) return c.json({ error: 'الملف غير موجود' }, 404)
  const body = await c.req.json() as { title?: string; description?: string; active?: boolean; subjectId?: string | null; section?: string | null; order?: number }
  const patch: Record<string, unknown> = {}
  if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim().slice(0,180)
  if (typeof body.description === 'string') patch.description = body.description.slice(0, 2000)
  if (typeof body.active === 'boolean') patch.active = body.active
  if (body.section !== undefined) { if (body.section !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.section)) return c.json({ error: 'صيغة الشهر غير صحيحة' }, 400); patch.section = body.section }
  if (body.order !== undefined) { if (!Number.isInteger(body.order) || body.order < 0 || body.order > 100000) return c.json({ error: 'الترتيب غير صحيح' }, 400); patch.order = body.order }
  if (body.subjectId !== undefined) { if (body.subjectId) { const subject = await db.query.subjects.findFirst({ where: eq(subjects.id, body.subjectId) }); if (!subject || subject.stage !== existing.stage || !subject.active) return c.json({ error: 'المادة غير موجودة أو لا تتبع المرحلة' }, 400) } patch.subjectId = body.subjectId }
  if (!Object.keys(patch).length) return c.json({ error: 'لا توجد تغييرات صالحة' }, 400)
  await db.update(libraryResources).set(patch).where(eq(libraryResources.id, id))
  return c.json({ message: 'تم تحديث الملف' })
})
router.delete('/admin/:id', requirePermission('content.manage'), async c => {
  const id = c.req.param('id') as string; const row = await db.query.libraryResources.findFirst({ where: eq(libraryResources.id, id) })
  if (!row) return c.json({ error: 'الملف غير موجود' }, 404)
  const prefix = `${process.env.BUNNY_CDN_URL || ''}/`
  if (row.fileUrl.startsWith(prefix)) { const remotePath = row.fileUrl.slice(prefix.length); try { await deleteFromBunny(remotePath) } catch (e) { console.error('Bunny delete failed', e) } }
  await db.delete(libraryResources).where(eq(libraryResources.id, id))
  return c.json({ message: 'تم حذف الملف' })
})
export default router
