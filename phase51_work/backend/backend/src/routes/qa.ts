import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { eq, desc, and, isNull, gt, count, inArray } from 'drizzle-orm'
import { db } from '../db/index.js'
import { questions, users, qaMessages, notifications } from '../db/schema.js'
import { requireStudent, requirePermission } from '../middleware/auth.js'
import { uploadAudio, uploadToBunny } from '../lib/bunny.js'
import { uuid } from '../lib/auth.js'
import { sniffFileType } from '../lib/fileSniff.js'

const qaRouter = new Hono()

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024
const allowedAttachments: Record<string, 'image' | 'pdf' | 'audio'> = {
  'image/jpeg': 'image', 'image/png': 'image', 'image/webp': 'image',
  'application/pdf': 'pdf', 'audio/mpeg': 'audio', 'audio/mp4': 'audio',
  'audio/wav': 'audio', 'audio/ogg': 'audio', 'audio/webm': 'audio',
  'audio/aac': 'audio', 'audio/x-m4a': 'audio',
}

async function saveConversationAttachment(file: File, questionId: string) {
  const kind = allowedAttachments[file.type]
  if (!kind) throw new Error('نوع الملف غير مدعوم. المسموح صور أو PDF أو صوت')
  if (file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) throw new Error('حجم الملف يجب ألا يتجاوز 8MB')
  const buffer = Buffer.from(await file.arrayBuffer())
  // Trust the bytes, never the file name or declared MIME type.
  const real = sniffFileType(buffer)
  if (!real || real.kind !== kind) throw new Error('محتوى الملف لا يطابق نوعه المعلن')
  const url = await uploadToBunny(buffer, `qa/conversations/${questionId}/${uuid()}.${real.ext}`, real.mime)
  return { url, kind }
}

// ── GET /qa — student's questions ─────────────
qaRouter.get('/', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string

  const myQuestions = await db.query.questions.findMany({
    where: eq(questions.userId, String(userId)),
    orderBy: [desc(questions.createdAt)],
  })

  return c.json({ questions: myQuestions })
})

// ── POST /qa/ask — submit a question ──────────
// Accepts: text + optional image + optional audio
const MAX_PENDING_QUESTIONS = Math.max(1, Number(process.env.QA_MAX_PENDING ?? 5))
const MAX_QUESTIONS_PER_DAY = Math.max(1, Number(process.env.QA_MAX_PER_DAY ?? 20))
const MAX_QUESTION_TEXT = 4000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

qaRouter.post('/ask', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string
  const id     = uuid()

  // Abuse limits BEFORE any upload (uploads cost storage/bandwidth money).
  const [pending] = await db.select({ n: count() }).from(questions)
    .where(and(eq(questions.userId, userId), eq(questions.status, 'pending')))
  if (Number(pending?.n ?? 0) >= MAX_PENDING_QUESTIONS) {
    return c.json({ error: `لديك ${MAX_PENDING_QUESTIONS} أسئلة بانتظار الرد. انتظر رد المستر أولاً` }, 429)
  }
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const [today] = await db.select({ n: count() }).from(questions)
    .where(and(eq(questions.userId, userId), gt(questions.createdAt, dayAgo)))
  if (Number(today?.n ?? 0) >= MAX_QUESTIONS_PER_DAY) {
    return c.json({ error: 'وصلت للحد اليومي للأسئلة. حاول غداً' }, 429)
  }

  const contentType = c.req.header('content-type') || ''

  let text: string | undefined
  let imageUrl: string | undefined
  let audioUrl: string | undefined
  let videoId: string | undefined

  if (contentType.includes('multipart/form-data')) {
    const form = await c.req.formData()

    const rawText = form.get('text')
    const rawVideoId = form.get('videoId')
    text    = typeof rawText === 'string' ? rawText.trim() : undefined
    videoId = typeof rawVideoId === 'string' && UUID_RE.test(rawVideoId) ? rawVideoId : undefined

    const image = form.get('image')
    if (image instanceof File && image.size > 0) {
      if (image.size > MAX_ATTACHMENT_BYTES) return c.json({ error: 'حجم الصورة يجب ألا يتجاوز 8MB' }, 413)
      const buf = Buffer.from(await image.arrayBuffer())
      const real = sniffFileType(buf)
      if (!real || real.kind !== 'image') return c.json({ error: 'الملف المرفق ليس صورة صالحة (JPG/PNG/WebP)' }, 400)
      imageUrl = await uploadToBunny(buf, `qa/images/${id}.${real.ext}`, real.mime)
    }

    const audio = form.get('audio')
    if (audio instanceof File && audio.size > 0) {
      if (audio.size > MAX_ATTACHMENT_BYTES) return c.json({ error: 'حجم الصوت يجب ألا يتجاوز 8MB' }, 413)
      const buf = Buffer.from(await audio.arrayBuffer())
      const real = sniffFileType(buf)
      if (!real || real.kind !== 'audio') return c.json({ error: 'الملف المرفق ليس تسجيلاً صوتياً صالحاً' }, 400)
      audioUrl = await uploadToBunny(buf, `qa/audio/${id}.${real.ext}`, real.mime)
    }
  } else {
    let body: { text?: unknown; videoId?: unknown }
    try { body = await c.req.json() } catch { return c.json({ error: 'صيغة الطلب غير صحيحة' }, 400) }
    text    = typeof body.text === 'string' ? body.text.trim() : undefined
    videoId = typeof body.videoId === 'string' && UUID_RE.test(body.videoId) ? body.videoId : undefined
  }

  if (text && text.length > MAX_QUESTION_TEXT) return c.json({ error: `نص السؤال طويل جداً (الحد ${MAX_QUESTION_TEXT} حرف)` }, 400)
  if (!text && !imageUrl && !audioUrl) {
    return c.json({ error: 'السؤال فاضي — أضف نص أو صورة أو صوت' }, 400)
  }

  await db.insert(questions).values({
    id, userId,
    videoId: videoId || undefined,
    text:    text || undefined,
    imageUrl,
    audioUrl,
    status: 'pending',
  })

  // One notification per teacher per 10 minutes at most: a student cannot bury real alerts.
  const NOTICE_TITLE = 'سؤال جديد من طالب'
  const admins = await db.query.users.findMany({ where: eq(users.role, 'admin'), columns: { id: true } })
  if (admins.length) {
    const recent = await db.select({ userId: notifications.userId }).from(notifications).where(and(
      eq(notifications.title, NOTICE_TITLE),
      gt(notifications.createdAt, new Date(Date.now() - 10 * 60 * 1000)),
      inArray(notifications.userId, admins.map(a => a.id)),
    ))
    const alreadyNotified = new Set(recent.map(r => r.userId))
    const toNotify = admins.filter(a => !alreadyNotified.has(a.id))
    if (toNotify.length) await db.insert(notifications).values(toNotify.map(admin => ({ id: uuid(), userId: admin.id, title: NOTICE_TITLE, body: 'وصل سؤال جديد إلى صندوق اسأل معلمك.', kind: 'info' as const })))
  }

  return c.json({ message: 'تم إرسال سؤالك — انتظر رد المستر', id }, 201)
})

// ── GET /qa/:id/messages — only the owning student can read this thread
qaRouter.get('/:id/messages', requireStudent, async (c) => {
  const userId = c.get('userId')
  const questionId = c.req.param('id') as string
  const thread = await db.query.questions.findFirst({ where: and(eq(questions.id, questionId), eq(questions.userId, userId)) })
  if (!thread) return c.json({ error: 'المحادثة غير موجودة' }, 404)
  const rows = await db.query.qaMessages.findMany({ where: eq(qaMessages.questionId, questionId), orderBy: [desc(qaMessages.createdAt)] })
  await db.update(qaMessages).set({ readAt: new Date() }).where(and(eq(qaMessages.questionId, questionId), eq(qaMessages.senderRole, 'admin'), isNull(qaMessages.readAt)))
  return c.json({ messages: rows.reverse() })
})

// ── POST /qa/:id/messages — student follow-up message
qaRouter.post('/:id/messages', requireStudent, async (c) => {
  const userId = c.get('userId')
  const questionId = c.req.param('id') as string
  const thread = await db.query.questions.findFirst({ where: and(eq(questions.id, questionId), eq(questions.userId, userId)) })
  if (!thread) return c.json({ error: 'المحادثة غير موجودة' }, 404)
  const contentType = c.req.header('content-type') || ''
  let body = '', attachmentUrl: string | undefined, attachmentType: 'image' | 'pdf' | 'audio' | undefined
  if (contentType.includes('multipart/form-data')) {
    const form = await c.req.formData()
    body = String(form.get('text') || '').trim()
    const file = form.get('file')
    if (file instanceof File && file.size > 0) {
      try { const saved = await saveConversationAttachment(file, questionId); attachmentUrl = saved.url; attachmentType = saved.kind }
      catch (error) { return c.json({ error: error instanceof Error ? error.message : 'تعذر رفع الملف' }, 400) }
    }
  } else {
    const payload = await c.req.json()
    body = typeof payload.text === 'string' ? payload.text.trim() : ''
  }
  if (!body && !attachmentUrl) return c.json({ error: 'اكتب رسالة أو أرفق ملفاً' }, 400)
  if (body.length > 10000) return c.json({ error: 'الرسالة طويلة جداً (الحد 10000 حرف)' }, 400)
  const id = uuid()
  await db.insert(qaMessages).values({ id, questionId, senderId: userId, senderRole: 'student', body: body || undefined, attachmentUrl, attachmentType })
  const admins = await db.query.users.findMany({ where: eq(users.role, 'admin') })
  if (admins.length) await db.insert(notifications).values(admins.map(admin => ({ id: uuid(), userId: admin.id, title: 'رسالة جديدة من طالب', body: `وصلت رسالة متابعة جديدة في المحادثة رقم ${questionId}`, kind: 'info' as const })))
  return c.json({ message: 'تم إرسال رسالتك', id }, 201)
})

// ══════════════════════════════════════════════
// ADMIN ROUTES
// ══════════════════════════════════════════════

// ── GET /qa/admin/all — all pending questions ─
qaRouter.get('/admin/all', requirePermission('messaging.manage'), async (c) => {
  const status = c.req.query('status') || 'pending'

  const rows = await db.query.questions.findMany({
    where: status !== 'all' ? eq(questions.status, status as any) : undefined,
    orderBy: [desc(questions.createdAt)],
  })

  // Join user info
  const enriched = await Promise.all(rows.map(async q => {
    const user = await db.query.users.findFirst({ where: eq(users.id, q.userId) })
    return { ...q, userName: user?.name, userStage: user?.stage }
  }))

  return c.json({ questions: enriched })
})

// ── GET /qa/admin/:id/messages — conversation history for teacher
qaRouter.get('/admin/:id/messages', requirePermission('messaging.manage'), async (c) => {
  const questionId = c.req.param('id') as string
  const thread = await db.query.questions.findFirst({ where: eq(questions.id, questionId) })
  if (!thread) return c.json({ error: 'المحادثة غير موجودة' }, 404)
  const rows = await db.query.qaMessages.findMany({ where: eq(qaMessages.questionId, questionId), orderBy: [desc(qaMessages.createdAt)] })
  await db.update(qaMessages).set({ readAt: new Date() }).where(and(eq(qaMessages.questionId, questionId), eq(qaMessages.senderRole, 'student'), isNull(qaMessages.readAt)))
  return c.json({ messages: rows.reverse() })
})

// ── POST /qa/admin/:id/reply — reply to question ──
qaRouter.post('/admin/:id/reply', requirePermission('messaging.manage'), async (c) => {
  const questionId  = c.req.param('id') as string
  const contentType = c.req.header('content-type') || ''

  let replyText: string | undefined
  let replyAudio: string | undefined
  let replyImage: string | undefined
  let replyAttachmentUrl: string | undefined
  let replyAttachmentType: 'image' | 'pdf' | 'audio' | undefined

  if (contentType.includes('multipart/form-data')) {
    const form = await c.req.formData()
    replyText = form.get('text') as string | undefined

    const audio = form.get('audio') as File | null
    if (audio && audio.size > 0) {
      const buf  = Buffer.from(await audio.arrayBuffer())
      replyAudio = await uploadAudio(buf, `reply_${questionId}.webm`)
    }

    const image = form.get('image') as File | null
    if (image && image.size > 0) {
      const buf  = Buffer.from(await image.arrayBuffer())
      const ext  = image.name.split('.').pop() || 'jpg'
      replyImage = await uploadToBunny(buf, `qa/replies/${questionId}.${ext}`, image.type)
    }
    const file = form.get('file')
    if (file instanceof File && file.size > 0) {
      try { const saved = await saveConversationAttachment(file, questionId); replyAttachmentUrl = saved.url; replyAttachmentType = saved.kind }
      catch (error) { return c.json({ error: error instanceof Error ? error.message : 'تعذر رفع الملف' }, 400) }
    }
  } else {
    const body = await c.req.json()
    replyText = body.text
  }

  if (!replyText && !replyAudio && !replyImage && !replyAttachmentUrl) {
    return c.json({ error: 'الرد فاضي' }, 400)
  }

  const thread = await db.query.questions.findFirst({ where: eq(questions.id, questionId) })
  if (!thread) return c.json({ error: 'السؤال غير موجود' }, 404)
  const adminId = c.get('userId')
  await db.insert(qaMessages).values({
    id: uuid(), questionId, senderId: adminId, senderRole: 'admin', body: replyText || undefined,
    attachmentUrl: replyAttachmentUrl || replyImage || replyAudio,
    attachmentType: replyAttachmentType || (replyImage ? 'image' : replyAudio ? 'audio' : undefined),
  })
  await db.update(questions).set({
    adminReply: replyText, replyAudio, replyImage, status: 'answered', repliedAt: new Date(),
  }).where(eq(questions.id, questionId))
  await db.insert(notifications).values({ id: uuid(), userId: thread.userId, title: 'رد جديد من المدرس', body: 'تم الرد على رسالتك. افتح «اسأل معلمك» لمتابعة المحادثة.', kind: 'info' })
  return c.json({ message: 'تم إرسال الرد للطالب ✅' })
})

// ── DELETE /qa/admin/:id ──────────────────────
qaRouter.delete('/admin/:id', requirePermission('messaging.manage'), async (c) => {
  const id = c.req.param('id') as string
  await db.delete(questions).where(eq(questions.id, id))
  return c.json({ message: 'تم الحذف' })
})

export default qaRouter
