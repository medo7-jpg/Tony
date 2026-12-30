import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { eq, and, asc, desc, count, inArray, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { videos, videoViews, users, subjects, notifications, videoWatchSessions, studentActivityEvents } from '../db/schema.js'
import { requireStudent, requirePermission } from '../middleware/auth.js'
import { uploadStreamToBunny, deleteFromBunny, getSecureVideoUrl } from '../lib/bunny.js'
import { uuid } from '../lib/auth.js'
import { isUserSubscribed } from '../lib/subscriptions.js'
import { getVideoGate } from '../lib/learningAccess.js'
import { decideVideoAccess, classifyHeartbeatGap, calculateVideoProgress } from '../lib/videoAccessPolicy.js'

const videosRouter = new Hono()

// ── GET /videos — list videos for student ─────
videosRouter.get('/', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string
  const requestedStage = c.req.query('stage')

  // Get user to check subscription
  const user = await db.query.users.findFirst({ where: eq(users.id, String(userId)) })
  if (!user) return c.json({ error: 'غير موجود' }, 404)

  const isPaid = await isUserSubscribed(String(userId))
  if (requestedStage && requestedStage !== user.stage) {
    return c.json({ error: 'لا يمكنك عرض محتوى مرحلة أخرى' }, 403)
  }

  // A student only receives content for their own registered stage.
  const allVideos = await db.query.videos.findMany({
    where: and(
      eq(videos.status, 'ready'),
      eq(videos.stage, user.stage)
    ),
    orderBy: [asc(videos.section), asc(videos.subjectId), asc(videos.order), asc(videos.createdAt)],
  })

  const subjectRows = await db.query.subjects.findMany({ where: eq(subjects.stage, user.stage) })
  const subjectNames = new Map(subjectRows.map(subject => [subject.id, subject.name]))

  // Get watched status for each video
  const watched = await db.query.videoViews.findMany({
    where: eq(videoViews.userId, String(userId)),
  })
  const watchedMap = new Map(watched.map(w => [w.videoId, w]))

  const result = await Promise.all(allVideos.map(async v => {
    const gate = await getVideoGate(String(userId), v)
    const access = decideVideoAccess({
      studentStage: user.stage, videoStage: v.stage, videoStatus: v.status,
      videoIsPaid: v.isPaid, subscribed: isPaid, gateAllowed: gate.allowed, gateReason: gate.reason,
    })
    return ({
    id:        v.id,
    title:     v.title,
    stage:     v.stage,
    subjectId: v.subjectId, subjectName: v.subjectId ? subjectNames.get(v.subjectId) ?? null : null, section: v.section,
    duration:  v.duration,
    thumbnail: v.thumbnail,
    order:     v.order,
    isPaid:    v.isPaid,
    // طالب مش مشترك يشوف بس الفيديوهات المجانية
    locked:    !access.allowed,
    lockReason: access.reason,
    watched:   watchedMap.has(v.id),
    watchedSecs: watchedMap.get(v.id)?.watchedSecs ?? 0,
    completed: watchedMap.get(v.id)?.completed ?? false,
    })
  }))

  return c.json({ videos: result, isPaid })
})

// ── GET /videos/:id/stream — issue a short-lived, access-checked stream URL ───
videosRouter.get('/:id/stream', requireStudent, async (c) => {
  const userId = c.get('userId') as string
  const videoId = c.req.param('id') as string

  const [user, video] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId) }),
    db.query.videos.findFirst({ where: eq(videos.id, videoId) }),
  ])
  if (!user || !video) return c.json({ error: 'غير موجود' }, 404)
  const [gate, subscribed] = await Promise.all([getVideoGate(userId, video), isUserSubscribed(userId)])
  const access = decideVideoAccess({
    studentStage: user.stage, videoStage: video.stage, videoStatus: video.status,
    videoIsPaid: video.isPaid, subscribed, gateAllowed: gate.allowed, gateReason: gate.reason,
  })
  if (!access.allowed) {
    const status = access.code === 'wrong_stage' ? 403 : access.code === 'not_ready' ? 400 : 403
    return c.json({ error: access.reason, locked: access.code === 'subscription_required' || access.code === 'learning_gate' }, status)
  }
  if (!video.bunnyUrl) return c.json({ error: 'رابط الفيديو غير متاح حالياً' }, 503)

  // Never return the stored origin URL. Only a CDN URL signed by the server is sent.
  const streamTtlSeconds = Math.max(20 * 60, Math.min(3 * 60 * 60, (video.duration ?? 0) + 10 * 60))
  let streamUrl: string | null
  try {
    streamUrl = getSecureVideoUrl(video.bunnyUrl, userId, streamTtlSeconds)
  } catch (error) {
    // Do not leak stored CDN URLs or configuration details in API errors.
    console.error('Rejected stored Bunny video URL:', error instanceof Error ? error.message : 'unknown error')
    return c.json({ error: 'رابط الفيديو غير صالح أو إعدادات الحماية غير مكتملة' }, 503)
  }
  if (!streamUrl) return c.json({ error: 'حماية Bunny CDN غير مفعلة على الخادم' }, 503)

  const now = new Date()
  const existingView = await db.query.videoViews.findFirst({
    where: and(eq(videoViews.userId, userId), eq(videoViews.videoId, videoId)),
  })
  if (!existingView) {
    await db.insert(videoViews).values({ id: uuid(), userId, videoId, watchedSecs: 0, completed: false, lastWatchAt: now })
  } else {
    await db.update(videoViews).set({ lastWatchAt: now })
      .where(and(eq(videoViews.userId, userId), eq(videoViews.videoId, videoId)))
  }

  // A new player session supersedes stale/open sessions for this same student and lesson.
  await db.update(videoWatchSessions).set({ endedAt: now })
    .where(and(
      eq(videoWatchSessions.userId, userId),
      eq(videoWatchSessions.videoId, videoId),
      sql`${videoWatchSessions.endedAt} IS NULL`,
    ))

  const watchSessionId = uuid()
  await db.insert(videoWatchSessions).values({
    id: watchSessionId, userId, videoId,
    startedAt: now, lastHeartbeatAt: now, watchedSecs: 0,
  })
  await db.insert(studentActivityEvents).values({
    id: uuid(), userId, eventType: 'video_started', entityId: videoId, entityTitle: video.title,
  })

  return c.json({ url: streamUrl, title: video.title, duration: video.duration, watchSessionId })
})

// ── POST /videos/:id/progress — accept heartbeats only for the active owned session ──
videosRouter.post('/:id/progress', requireStudent, zValidator('json', z.object({
  watchedSecs: z.number().min(0).optional(), // Client position is informational only; server time is authoritative.
  completed: z.boolean().optional(),
  sessionId: z.string().uuid(),
})), async (c) => {
  const userId = c.get('userId') as string
  const videoId = c.req.param('id') as string
  const { sessionId } = c.req.valid('json')

  const [user, video, view, session] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId) }),
    db.query.videos.findFirst({ where: eq(videos.id, videoId) }),
    db.query.videoViews.findFirst({ where: and(eq(videoViews.userId, userId), eq(videoViews.videoId, videoId)) }),
    db.query.videoWatchSessions.findFirst({
      where: and(
        eq(videoWatchSessions.id, sessionId),
        eq(videoWatchSessions.userId, userId),
        eq(videoWatchSessions.videoId, videoId),
        sql`${videoWatchSessions.endedAt} IS NULL`,
      ),
    }),
  ])

  if (!user || !video) return c.json({ error: 'الفيديو غير موجود أو غير مخصص لمرحلتك' }, 404)
  const [gate, subscribed] = await Promise.all([getVideoGate(userId, video), isUserSubscribed(userId)])
  const access = decideVideoAccess({
    studentStage: user.stage, videoStage: video.stage, videoStatus: video.status,
    videoIsPaid: video.isPaid, subscribed, gateAllowed: gate.allowed, gateReason: gate.reason,
  })
  if (!access.allowed) {
    const status = access.code === 'wrong_stage' ? 404 : access.code === 'not_ready' ? 404 : 403
    return c.json({ error: access.reason, locked: access.code === 'subscription_required' || access.code === 'learning_gate' }, status)
  }
  if (!view) return c.json({ error: 'افتح الفيديو من زر المشاهدة أولاً' }, 409)
  if (!session) return c.json({ error: 'جلسة المشاهدة غير صالحة أو انتهت؛ افتح الفيديو من جديد' }, 409)

  // Serialize heartbeats for this session. Lock both rows so simultaneous requests cannot
  // count the same interval twice or emit duplicate completion events.
  const outcome = await db.transaction(async (tx) => {
    const [lockedSession] = await tx.select().from(videoWatchSessions)
      .where(and(eq(videoWatchSessions.id, sessionId), eq(videoWatchSessions.userId, userId), eq(videoWatchSessions.videoId, videoId), sql`${videoWatchSessions.endedAt} IS NULL`))
      .limit(1).for('update')
    const [lockedView] = await tx.select().from(videoViews)
      .where(and(eq(videoViews.userId, userId), eq(videoViews.videoId, videoId)))
      .limit(1).for('update')
    if (!lockedSession || !lockedView) return { kind: 'stale' as const }

    const now = new Date()
    const gap = Math.floor((now.getTime() - lockedSession.lastHeartbeatAt.getTime()) / 1000)
    const heartbeat = classifyHeartbeatGap(gap)
    if (heartbeat.kind === 'ignore') return { kind: 'ignored' as const, watchedSecs: lockedView.watchedSecs, completed: lockedView.completed }
    if (heartbeat.kind === 'expire') {
      await tx.update(videoWatchSessions).set({ endedAt: lockedSession.lastHeartbeatAt })
        .where(eq(videoWatchSessions.id, lockedSession.id))
      return { kind: 'expired' as const }
    }

    const progress = calculateVideoProgress(lockedView.watchedSecs, lockedView.completed, heartbeat.elapsedSeconds, video.duration ?? 0)
    await tx.update(videoWatchSessions).set({
      watchedSecs: lockedSession.watchedSecs + heartbeat.elapsedSeconds,
      lastHeartbeatAt: now,
    }).where(eq(videoWatchSessions.id, lockedSession.id))
    await tx.update(videoViews).set({
      watchedSecs: progress.watchedSecs, completed: progress.completed, lastWatchAt: now,
    }).where(and(eq(videoViews.userId, userId), eq(videoViews.videoId, videoId)))

    if (progress.newlyCompleted) {
      await tx.insert(studentActivityEvents).values({ id: uuid(), userId, eventType: 'video_completed', entityId: videoId, entityTitle: video.title })
      await tx.insert(notifications).values({ id: uuid(), userId, title: 'أحسنت! أكملت درساً', body: `أكملت مشاهدة درس «${video.title}». يمكنك متابعة الدرس التالي إذا كان متاحاً.`, kind: 'lesson' })
    }
    return { kind: 'counted' as const, watchedSecs: progress.watchedSecs, completed: progress.completed }
  })

  if (outcome.kind === 'stale') return c.json({ error: 'جلسة المشاهدة غير صالحة أو انتهت؛ افتح الفيديو من جديد' }, 409)
  if (outcome.kind === 'expired') return c.json({ error: 'انتهت مهلة جلسة المشاهدة؛ افتح الفيديو من جديد' }, 409)
  return c.json({ ok: true, ignored: outcome.kind === 'ignored' || undefined, watchedSecs: outcome.watchedSecs, completed: outcome.completed, sessionId })
})

// ── POST /videos/:id/session/end — close a viewing session ──
videosRouter.post('/:id/session/end', requireStudent, zValidator('json', z.object({ sessionId: z.string().uuid() })), async (c) => {
  const userId = c.get('userId') as string
  const videoId = c.req.param('id') as string
  const { sessionId } = c.req.valid('json')
  const closed = await db.transaction(async (tx) => {
    const [session] = await tx.select().from(videoWatchSessions)
      .where(and(eq(videoWatchSessions.id, sessionId), eq(videoWatchSessions.userId, userId), eq(videoWatchSessions.videoId, videoId), sql`${videoWatchSessions.endedAt} IS NULL`))
      .limit(1).for('update')
    if (!session) return false
    const now = new Date()
    const gap = Math.max(0, Math.min(45, Math.floor((now.getTime() - session.lastHeartbeatAt.getTime()) / 1000)))
    await tx.update(videoWatchSessions).set({ watchedSecs: session.watchedSecs + gap, endedAt: now, lastHeartbeatAt: now }).where(eq(videoWatchSessions.id, session.id))
    return true
  })
  return c.json({ ok: true, closed })
})

// ══════════════════════════════════════════════
// ADMIN ROUTES
// ══════════════════════════════════════════════

// ── GET /videos/admin/all ─────────────────────
videosRouter.get('/admin/all', requirePermission('content.manage'), async (c) => {
  const allVideos = await db.query.videos.findMany({
    orderBy: [asc(videos.stage), asc(videos.section), asc(videos.subjectId), asc(videos.order), asc(videos.createdAt)],
  })
  const subjectRows = await db.query.subjects.findMany()
  const subjectNames = new Map(subjectRows.map(subject => [subject.id, subject.name]))
  return c.json({ videos: allVideos.map(video => ({ ...video, subjectName: video.subjectId ? subjectNames.get(video.subjectId) ?? null : null })) })
})


// ── GET /videos/admin/progress — student learning progress ──
videosRouter.get('/admin/progress', requirePermission('reports.view'), async (c) => {
  const stage = c.req.query('stage')
  const requestedPage = Number(c.req.query('page') || 1)
  const requestedPageSize = Number(c.req.query('pageSize') || 25)
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const pageSize = Number.isSafeInteger(requestedPageSize) && requestedPageSize > 0 ? Math.min(100, requestedPageSize) : 25
  const validStages = ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']
  if (stage && !validStages.includes(stage)) return c.json({ error: 'المرحلة غير صحيحة' }, 400)

  const studentWhere = stage
    ? and(eq(users.role, 'student'), eq(users.stage, stage as any))
    : eq(users.role, 'student')
  const [{ total }] = await db.select({ total: count() }).from(users).where(studentWhere)
  const students = await db.query.users.findMany({
    where: studentWhere,
    columns: { id: true, name: true, email: true, stage: true },
    orderBy: [asc(users.name)],
    limit: pageSize,
    offset: (page - 1) * pageSize,
  })

  const stages = stage ? [stage] : validStages
  const videoRows = await db.query.videos.findMany({
    where: and(eq(videos.status, 'ready'), inArray(videos.stage, stages as any)),
    columns: { id: true, stage: true, subjectId: true },
  })
  const studentIds = students.map(student => student.id)
  const videoIds = videoRows.map(video => video.id)
  const views = studentIds.length && videoIds.length
    ? await db.query.videoViews.findMany({ where: and(inArray(videoViews.userId, studentIds), inArray(videoViews.videoId, videoIds)) })
    : []
  const viewsByStudent = new Map<string, typeof views>()
  for (const view of views) {
    const bucket = viewsByStudent.get(view.userId) ?? []
    bucket.push(view)
    viewsByStudent.set(view.userId, bucket)
  }
  const videoCountByStage = new Map<string, number>()
  for (const video of videoRows) videoCountByStage.set(video.stage, (videoCountByStage.get(video.stage) ?? 0) + 1)

  const rows = students.map(student => {
    const assigned = videoCountByStage.get(student.stage) ?? 0
    const studentViews = viewsByStudent.get(student.id) ?? []
    const completed = studentViews.filter(view => view.completed).length
    const started = studentViews.filter(view => !view.completed && view.watchedSecs > 0).length
    const percent = assigned ? Math.round(completed / assigned * 100) : 0
    return { ...student, totalVideos: assigned, completedVideos: completed, inProgressVideos: started, notStartedVideos: Math.max(0, assigned - completed - started), progressPercent: percent, lastActivityAt: studentViews.reduce<Date | null>((latest, view) => !latest || view.lastWatchAt > latest ? view.lastWatchAt : latest, null) }
  })

  return c.json({ page, pageSize, total: Number(total), totalPages: Math.ceil(Number(total) / pageSize), students: rows })
})

// ── GET /videos/admin/progress/:studentId — per-lesson progress ──
videosRouter.get('/admin/progress/:studentId', requirePermission('reports.view'), async (c) => {
  const studentId = c.req.param('studentId') as string
  const student = await db.query.users.findFirst({
    where: and(eq(users.id, studentId), eq(users.role, 'student')),
    columns: { id: true, name: true, email: true, stage: true },
  })
  if (!student) return c.json({ error: 'الطالب غير موجود' }, 404)

  const [videoRows, subjectRows, views] = await Promise.all([
    db.query.videos.findMany({ where: and(eq(videos.stage, student.stage), eq(videos.status, 'ready')), orderBy: [asc(videos.subjectId), asc(videos.section), asc(videos.order), asc(videos.createdAt)] }),
    db.query.subjects.findMany({ where: eq(subjects.stage, student.stage) }),
    db.query.videoViews.findMany({ where: eq(videoViews.userId, student.id) }),
  ])
  const subjectNames = new Map(subjectRows.map(subject => [subject.id, subject.name]))
  const viewsByVideo = new Map(views.map(view => [view.videoId, view]))
  const lessons = videoRows.map(video => {
    const view = viewsByVideo.get(video.id)
    return { id: video.id, title: video.title, subjectId: video.subjectId, subjectName: video.subjectId ? subjectNames.get(video.subjectId) ?? null : null, month: video.section, order: video.order, duration: video.duration, watchedSecs: view?.watchedSecs ?? 0, completed: view?.completed ?? false, lastWatchAt: view?.lastWatchAt ?? null, status: view?.completed ? 'completed' : view && view.watchedSecs > 0 ? 'in_progress' : 'not_started' }
  })
  const completed = lessons.filter(lesson => lesson.completed).length
  return c.json({ student, summary: { totalVideos: lessons.length, completedVideos: completed, inProgressVideos: lessons.filter(lesson => lesson.status === 'in_progress').length, notStartedVideos: lessons.filter(lesson => lesson.status === 'not_started').length, progressPercent: lessons.length ? Math.round(completed / lessons.length * 100) : 0 }, lessons })
})

// ── POST /videos/admin/upload-stream — raw request-body streaming upload ──
// The browser sends the File directly as the HTTP body (not multipart FormData),
// so Hono does not parse/buffer the complete video before forwarding it to Bunny.
videosRouter.post('/admin/upload-stream', requirePermission('content.manage'), async (c) => {
  const title = (c.req.query('title') || '').trim()
  const stage = c.req.query('stage') || ''
  const section = c.req.query('section') || undefined
  const subjectId = c.req.query('subjectId') || ''
  const order = Number(c.req.query('order') ?? 0)
  const duration = Number(c.req.query('duration') ?? 0)
  const isPaid = c.req.query('isPaid') !== 'false'
  const contentType = (c.req.header('content-type') || '').split(';')[0].trim().toLowerCase()
  const contentLength = Number(c.req.header('content-length'))
  const maxVideoBytes = 2 * 1024 * 1024 * 1024
  const allowedVideoTypes = new Set(['video/mp4', 'video/webm', 'video/quicktime'])

  if (!title || title.length > 200) return c.json({ error: 'اسم الدرس مطلوب وبحد أقصى 200 حرف' }, 400)
  if (!['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3'].includes(stage)) return c.json({ error: 'المرحلة غير صحيحة' }, 400)
  if (section && !/^\d{4}-(0[1-9]|1[0-2])$/.test(section)) return c.json({ error: 'صيغة الشهر يجب أن تكون سنة-شهر' }, 400)
  if (!Number.isInteger(order) || order < 0 || order > 100000) return c.json({ error: 'ترتيب الفيديو غير صحيح' }, 400)
  if (!Number.isInteger(duration) || duration < 1 || duration > 24 * 60 * 60) return c.json({ error: 'مدة الفيديو غير صحيحة' }, 400)
  if (!allowedVideoTypes.has(contentType)) return c.json({ error: 'صيغة الفيديو المسموحة MP4 أو WEBM أو MOV' }, 415)
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0 || contentLength > maxVideoBytes) return c.json({ error: 'حجم الفيديو غير صالح أو يتجاوز 2 جيجابايت' }, 413)
  if (!c.req.raw.body) return c.json({ error: 'محتوى الفيديو غير موجود' }, 400)

  const subject = await db.query.subjects.findFirst({ where: eq(subjects.id, subjectId) })
  if (!subject || subject.stage !== stage || !subject.active) return c.json({ error: 'المادة غير موجودة أو لا تتبع المرحلة المختارة' }, 400)

  const id = uuid()
  const extensionByType: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' }
  const remotePath = `videos/${id}.${extensionByType[contentType]}`
  await db.insert(videos).values({
    id, title, stage: stage as typeof videos.$inferInsert.stage,
    section, subjectId, duration, order, isPaid, status: 'uploading',
  })

  try {
    const cdnUrl = await uploadStreamToBunny(c.req.raw.body, remotePath, contentLength, contentType)
    await db.update(videos).set({
      bunnyUrl: cdnUrl, bunnyId: remotePath,
      fileSize: `${(contentLength / 1024 / 1024).toFixed(1)} MB`, status: 'ready',
    }).where(eq(videos.id, id))
    return c.json({ message: 'تم رفع الفيديو بنجاح', id, url: cdnUrl }, 201)
  } catch (error) {
    await db.update(videos).set({ status: 'error' }).where(eq(videos.id, id))
    await deleteFromBunny(remotePath).catch(() => undefined)
    console.error('Streaming video upload failed:', error instanceof Error ? error.message : 'unknown error')
    return c.json({ error: 'فشل رفع الفيديو. تحقق من الاتصال بإدارة الملفات وحاول مرة أخرى' }, 502)
  }
})

// ── POST /videos/admin/upload — upload to Bunny ─
videosRouter.post('/admin/upload', requirePermission('content.manage'), async (c) => {
  const formData = await c.req.formData()
  const file     = formData.get('file') as File | null
  const title    = formData.get('title') as string
  const stage    = formData.get('stage') as string
  const section  = (formData.get('section') as string | null) || undefined
  if (section && !/^\d{4}-(0[1-9]|1[0-2])$/.test(section)) return c.json({ error: 'صيغة الشهر يجب أن تكون سنة-شهر' }, 400)
  const order    = Number(formData.get('order') ?? 0)
  const isPaid   = formData.get('isPaid') !== 'false'
  const duration = Math.max(0, Math.floor(Number(formData.get('duration') ?? 0)))
  const subjectId = (formData.get('subjectId') as string | null) || undefined
  if (!Number.isFinite(duration) || duration < 1) return c.json({ error: 'مدة الفيديو بالثواني مطلوبة' }, 400)
  if (!subjectId) return c.json({ error: 'اختر المادة قبل رفع الفيديو' }, 400)
  const subject = await db.query.subjects.findFirst({ where: eq(subjects.id, subjectId) })
  if (!subject || subject.stage !== stage) return c.json({ error: 'المادة لا تتبع المرحلة المختارة' }, 400)

  if (!file || !title || !stage) {
    return c.json({ error: 'الملف والعنوان والمرحلة مطلوبة' }, 400)
  }
  const allowedVideoTypes = new Set(['video/mp4', 'video/webm', 'video/quicktime'])
  if (!allowedVideoTypes.has(file.type)) return c.json({ error: 'صيغة الفيديو المسموحة MP4 أو WEBM أو MOV' }, 415)
  const maxVideoBytes = 2 * 1024 * 1024 * 1024
  if (file.size <= 0 || file.size > maxVideoBytes) return c.json({ error: 'حجم الفيديو يجب ألا يتجاوز 2 جيجابايت' }, 413)
  const validStages = new Set(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3'])
  if (!validStages.has(stage)) return c.json({ error: 'المرحلة غير صحيحة' }, 400)
  if (!Number.isInteger(order) || order < 0) return c.json({ error: 'ترتيب الفيديو غير صحيح' }, 400)

  const id = uuid()
  const extensionByType: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' }
  const remotePath = `videos/${id}.${extensionByType[file.type]}`

  await db.insert(videos).values({
    id, title, stage: stage as typeof videos.$inferInsert.stage,
    section: section || undefined, subjectId, duration, order, isPaid, status: 'uploading',
  })

  try {
    const cdnUrl = await uploadStreamToBunny(file.stream(), remotePath, file.size, file.type)
    await db.update(videos).set({
      bunnyUrl: cdnUrl, bunnyId: remotePath,
      fileSize: `${(file.size / 1024 / 1024).toFixed(1)} MB`, status: 'ready',
    }).where(eq(videos.id, id))
    return c.json({ message: 'تم رفع الفيديو بنجاح', id, url: cdnUrl }, 201)
  } catch (err) {
    await db.update(videos).set({ status: 'error' }).where(eq(videos.id, id))
    const message = err instanceof Error ? err.message : 'Unknown upload error'
    return c.json({ error: 'فشل الرفع على Bunny: ' + message }, 502)
  }
})

// ── PUT /videos/admin/:id — edit video metadata ──
videosRouter.put('/admin/:id', requirePermission('content.manage'), zValidator('json', z.object({
  title:   z.string().min(1).optional(),
  stage:   z.enum(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']).optional(),
  section: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable().optional(),
  subjectId: z.string().nullable().optional(),
  duration: z.number().int().min(0).optional(),
  order:   z.number().int().optional(),
  isPaid:  z.boolean().optional(),
}).partial()), async (c) => {
  const id   = c.req.param('id') as string
  const body = c.req.valid('json')
  const currentVideo = await db.query.videos.findFirst({ where: eq(videos.id, id) })
  if (!currentVideo) return c.json({ error: 'الفيديو غير موجود' }, 404)
  if (body.order !== undefined && (body.order < 0 || body.order > 100000)) return c.json({ error: 'الترتيب يجب أن يكون بين 0 و100000' }, 400)
  if (body.section !== undefined && body.section !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.section)) return c.json({ error: 'صيغة الشهر يجب أن تكون سنة-شهر' }, 400)
  const targetSubjectId = body.subjectId === undefined ? currentVideo.subjectId : body.subjectId
  const targetStage = body.stage ?? currentVideo.stage
  if (targetSubjectId) {
    const subject = await db.query.subjects.findFirst({ where: eq(subjects.id, targetSubjectId) })
    if (!subject || subject.stage !== targetStage || !subject.active) return c.json({ error: 'المادة غير موجودة أو لا تتبع المرحلة المختارة' }, 400)
  }
  await db.update(videos).set(body as any).where(eq(videos.id, id))
  return c.json({ message: 'تم التعديل' })
})

// ── DELETE /videos/admin/:id ──────────────────
videosRouter.delete('/admin/:id', requirePermission('content.manage'), async (c) => {
  const id = c.req.param('id') as string

  const video = await db.query.videos.findFirst({ where: eq(videos.id, id) })
  if (!video) return c.json({ error: 'غير موجود' }, 404)

  // Delete from Bunny
  if (video.bunnyId) {
    await deleteFromBunny(video.bunnyId).catch(() => {})
  }

  await db.delete(videos).where(eq(videos.id, id))
  return c.json({ message: 'تم الحذف' })
})

export default videosRouter
