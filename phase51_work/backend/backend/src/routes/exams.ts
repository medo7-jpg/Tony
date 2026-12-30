import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { eq, and, desc, asc, max, gt, lt, sql, inArray } from 'drizzle-orm'
import { db } from '../db/index.js'
import { exams, examAttempts, examSessions, users, subjects, videos, notifications, studentActivityEvents } from '../db/schema.js'
import { requireStudent, requirePermission, writeAdminAudit } from '../middleware/auth.js'
import { uuid } from '../lib/auth.js'
import { isUserSubscribed } from '../lib/subscriptions.js'
import { canTakeExam } from '../lib/learningAccess.js'

const examsRouter = new Hono()

// Question data is validated at the API boundary and again when read from JSON.
const questionSchema = z.object({
  id: z.string().min(1).max(80),
  text: z.string().min(1).max(10000),
  image: z.string().url().max(1000).optional(),
  options: z.array(z.object({ id: z.string().min(1).max(80), text: z.string().min(1).max(2000) })).min(2).max(6),
  correct: z.string().min(1).max(80),
  pts: z.number().int().min(1).max(100).default(1),
  explain: z.string().max(5000).optional(),
}).superRefine((q, ctx) => {
  const optionIds = q.options.map(o => o.id)
  if (new Set(optionIds).size !== optionIds.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'معرّفات الاختيارات يجب أن تكون فريدة', path: ['options'] })
  }
  if (!optionIds.includes(q.correct)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'الإجابة الصحيحة يجب أن تطابق أحد الاختيارات', path: ['correct'] })
  }
})

const questionsSchema = z.array(questionSchema).min(1).max(200).superRefine((items, ctx) => {
  const ids = items.map(q => q.id)
  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'معرّفات الأسئلة يجب أن تكون فريدة' })
  }
})

type ExamQuestion = z.infer<typeof questionSchema>
function parseStoredQuestions(value: unknown): ExamQuestion[] | null {
  const parsed = questionsSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function sameExamRevision(a: typeof exams.$inferSelect, b: typeof exams.$inferSelect): boolean {
  // updatedAt may have second-level precision in MySQL; compare grading and
  // timing fields too so rapid consecutive edits cannot reuse the same stamp.
  return a.updatedAt.getTime() === b.updatedAt.getTime()
    && a.title === b.title && a.stage === b.stage && a.timeMin === b.timeMin
    && a.totalPts === b.totalPts && JSON.stringify(a.questions) === JSON.stringify(b.questions)
}

// ── GET /exams — list exams for student ───────
examsRouter.get('/', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string
  const user   = await db.query.users.findFirst({ where: eq(users.id, String(userId)) })
  if (!user) return c.json({ error: 'غير موجود' }, 404)

  // Check subscription
  const isPaid = await isUserSubscribed(String(userId))
  if (!isPaid) return c.json({ error: 'الامتحانات تتطلب اشتراك', locked: true }, 403)

  // Get exams for user stage
  const allExams = await db.query.exams.findMany({
    where: eq(exams.stage, user.stage),
    orderBy: [asc(exams.section), asc(exams.subjectId), asc(exams.order), asc(exams.createdAt)],
  })

  const subjectRows = await db.query.subjects.findMany({ where: eq(subjects.stage, user.stage) })
  const subjectNames = new Map(subjectRows.map(subject => [subject.id, subject.name]))

  // Get results for each exam
  const attempts = await db.query.examAttempts.findMany({
    where: eq(examAttempts.userId, String(userId)),
    orderBy: [desc(examAttempts.attemptNo), desc(examAttempts.takenAt)],
  })
  const attemptsMap = new Map<string, typeof attempts>()
  for (const attempt of attempts) {
    const group = attemptsMap.get(attempt.examId) ?? []
    group.push(attempt)
    attemptsMap.set(attempt.examId, group)
  }

  const list = await Promise.all(allExams.map(async e => {
    const gate = await canTakeExam(String(userId), e)
    return ({
    id:          e.id,
    title:       e.title,
    timeMin:     e.timeMin,
    totalPts:    e.totalPts,
    questCount:  parseStoredQuestions(e.questions)?.length ?? 0,
    linkedVideo: e.linkedVideo,
    subjectId: e.subjectId, subjectName: e.subjectId ? subjectNames.get(e.subjectId) ?? null : null, section: e.section, order: e.order,
    taken:       (attemptsMap.get(e.id)?.length ?? 0) > 0,
    attemptCount: attemptsMap.get(e.id)?.length ?? 0,
    locked:      !gate.allowed,
    lockReason:  gate.reason,
    // Failed attempts remain stored for teacher analytics, but are hidden
    // from the student's grade summary until a passing attempt exists.
    result:      (attemptsMap.get(e.id) ?? []).find(attempt => attempt.passed) ? (() => {
      const passedAttempt = (attemptsMap.get(e.id) ?? []).find(attempt => attempt.passed)!
      return { score: passedAttempt.score, pct: passedAttempt.pct, passed: true, takenAt: passedAttempt.takenAt }
    })() : null,
  })
  }))

  return c.json({ exams: list })
})

const RETRY_COOLDOWN_MIN = Math.max(0, Number(process.env.EXAM_RETRY_COOLDOWN_MIN ?? 0))
const MAX_ATTEMPTS = Math.max(0, Number(process.env.EXAM_MAX_ATTEMPTS ?? 0)) // 0 = unlimited

/** Slows answer-probing: after a FAILED attempt the student must wait before the next one. */
async function checkRetryPolicy(userId: string, examId: string, now: Date):
  Promise<{ allowed: true } | { allowed: false; status: 429 | 403; reason: string; retryAfterSecs: number }> {
  // A session that is still running is simply resumed - never blocked.
  const [running] = await db.select({ id: examSessions.id }).from(examSessions).where(and(
    eq(examSessions.userId, userId), eq(examSessions.examId, examId),
    eq(examSessions.status, 'active'), gt(examSessions.expiresAt, now),
  )).limit(1)
  if (running) return { allowed: true }

  const attempts = await db.select({ passed: examAttempts.passed, takenAt: examAttempts.takenAt })
    .from(examAttempts).where(and(eq(examAttempts.userId, userId), eq(examAttempts.examId, examId)))
    .orderBy(desc(examAttempts.takenAt))
  if (attempts.length === 0) return { allowed: true }

  if (MAX_ATTEMPTS > 0 && !attempts.some(a => a.passed) && attempts.length >= MAX_ATTEMPTS) {
    return { allowed: false, status: 403, reason: 'استنفدت عدد المحاولات المسموحة لهذا الامتحان. تواصل مع المستر', retryAfterSecs: 0 }
  }
  const last = attempts[0]
  if (!last.passed && RETRY_COOLDOWN_MIN > 0) {
    const waitMs = last.takenAt.getTime() + RETRY_COOLDOWN_MIN * 60_000 - now.getTime()
    if (waitMs > 0) {
      const mins = Math.ceil(waitMs / 60_000)
      return { allowed: false, status: 429, reason: `يمكنك إعادة المحاولة بعد ${mins} دقيقة. راجع الدرس أولاً`, retryAfterSecs: Math.ceil(waitMs / 1000) }
    }
  }
  return { allowed: true }
}

// ── POST /exams/:id/start — create/resume server-timed session ──
examsRouter.post('/:id/start', requireStudent, async (c) => {
  const userId = c.get('userId') as string
  const examId = c.req.param('id') as string
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user || !(await isUserSubscribed(userId))) return c.json({ error: 'تتطلب اشتراكاً فعالاً' }, 403)
  const exam = await db.query.exams.findFirst({ where: eq(exams.id, examId) })
  if (!exam) return c.json({ error: 'الامتحان غير موجود' }, 404)
  if (exam.stage !== user.stage) return c.json({ error: 'هذا الامتحان غير مخصص لمرحلتك' }, 403)
  const gate = await canTakeExam(userId, exam)
  if (!gate.allowed) return c.json({ error: gate.reason, locked: true }, 403)

  const now = new Date()
  // Retry policy is unlimited by default; optional limits can be explicitly configured by the platform owner.
  const retry = await checkRetryPolicy(userId, examId, now)
  if (!retry.allowed) return c.json({ error: retry.reason, retryAfterSecs: retry.retryAfterSecs }, retry.status)
  // Serialize starts per student. Without this lock, two simultaneous start
  // requests can create two active sessions and allow duplicate submissions.
  const started = await db.transaction(async (tx) => {
    // Match the editor/submission lock order. If the teacher changed the exam
    // after the initial read, ask the student to reload before starting.
    const [lockedExam] = await tx.select().from(exams)
      .where(eq(exams.id, examId)).limit(1).for('update')
    if (!lockedExam || !sameExamRevision(lockedExam, exam)) return { kind: 'STALE' as const }

    const lockedUser = await tx.select({ id: users.id }).from(users)
      .where(eq(users.id, userId)).for('update')
    if (lockedUser.length === 0) return { kind: 'MISSING' as const }

    await tx.update(examSessions).set({ status: 'expired' }).where(and(
      eq(examSessions.userId, userId), eq(examSessions.examId, examId),
      eq(examSessions.status, 'active'), lt(examSessions.expiresAt, now),
    ))
    const [active] = await tx.select().from(examSessions).where(and(
      eq(examSessions.userId, userId), eq(examSessions.examId, examId),
      eq(examSessions.status, 'active'), gt(examSessions.expiresAt, now),
    )).orderBy(desc(examSessions.startedAt)).limit(1).for('update')
    if (active) return { kind: 'RESUMED' as const, session: active }

    const sessionId = uuid()
    const expiresAt = new Date(now.getTime() + Math.max(1, lockedExam.timeMin) * 60_000)
    await tx.insert(examSessions).values({ id: sessionId, userId, examId, status: 'active', startedAt: now, expiresAt })
    await tx.insert(studentActivityEvents).values({ id: uuid(), userId, eventType: 'exam_started', entityId: examId, entityTitle: exam.title, metadata: { sessionId, expiresAt } })
    return { kind: 'CREATED' as const, session: { id: sessionId, startedAt: now, expiresAt } }
  })
  if (started.kind === 'MISSING') return c.json({ error: 'الحساب غير موجود' }, 404)
  if (started.kind === 'STALE') return c.json({ error: 'تم تحديث الامتحان للتو. حدّث الصفحة وابدأ من جديد.' }, 409)
  const session = started.session
  return c.json({ sessionId: session.id, startedAt: session.startedAt, expiresAt: session.expiresAt, resumed: started.kind === 'RESUMED' }, started.kind === 'CREATED' ? 201 : 200)
})

// ── GET /exams/admin/all — full content inventory for teacher ──
examsRouter.get('/admin/all', requirePermission('exams.manage'), async (c) => {
  const stage = c.req.query('stage')
  const subjectId = c.req.query('subjectId')
  const filters = [] as any[]
  if (stage) {
    if (!['prep_1','prep_2','prep_3','sec_1','sec_2','sec_3'].includes(stage)) return c.json({ error: 'مرحلة غير صحيحة' }, 400)
    filters.push(eq(exams.stage, stage as any))
  }
  if (subjectId) filters.push(eq(exams.subjectId, subjectId))
  const rows = await db.query.exams.findMany({ where: filters.length ? and(...filters) : undefined, orderBy: [asc(exams.stage), asc(exams.subjectId), asc(exams.section), asc(exams.order), asc(exams.createdAt)] })
  const subjectRows = await db.query.subjects.findMany()
  const subjectNames = new Map(subjectRows.map(subject => [subject.id, subject.name]))
  return c.json({ exams: rows.map(e => ({ id:e.id, title:e.title, stage:e.stage, timeMin:e.timeMin, linkedVideo:e.linkedVideo, subjectId:e.subjectId, subjectName:e.subjectId ? subjectNames.get(e.subjectId) ?? null : null, section:e.section, order:e.order, totalPts:e.totalPts, questCount:parseStoredQuestions(e.questions)?.length ?? 0, createdAt:e.createdAt })) })
})

// ── GET /exams/:id — get exam to take ─────────
examsRouter.get('/:id', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string
  const examId = c.req.param('id') as string

  const user = await db.query.users.findFirst({ where: eq(users.id, String(userId)) })
  if (!user || !(await isUserSubscribed(String(userId)))) {
    return c.json({ error: 'تتطلب اشتراك', locked: true }, 403)
  }

  const exam = await db.query.exams.findFirst({ where: eq(exams.id, examId) })
  if (!exam) return c.json({ error: 'الامتحان غير موجود' }, 404)
  if (exam.stage !== user.stage) return c.json({ error: 'هذا الامتحان غير مخصص لمرحلتك' }, 403)
  const gate = await canTakeExam(String(userId), exam)
  if (!gate.allowed) return c.json({ error: gate.reason, locked: true }, 403)

  // Strip correct answers before sending to student
  const storedQuestions = parseStoredQuestions(exam.questions)
  if (!storedQuestions) return c.json({ error: 'بيانات أسئلة الامتحان غير صالحة، راجع المدرس' }, 500)
  const questions = storedQuestions.map(q => ({
    id:      q.id,
    text:    q.text,
    image:   q.image,
    options: q.options,
    pts:     q.pts,
    // NO correct answer sent to student
  }))

  return c.json({
    id:      exam.id,
    title:   exam.title,
    timeMin: exam.timeMin,
    questions,
  })
})

// ── POST /exams/:id/submit — server-side grading, unlimited attempts ──
examsRouter.post('/:id/submit', requireStudent, zValidator('json', z.object({
  answers: z.record(z.string(), z.string().min(1).max(80)).refine(v => Object.keys(v).length <= 200, 'عدد الإجابات أكبر من الحد المسموح'),
  sessionId: z.string().uuid(),
})), async (c) => {
  const userId = c.get('userId') as string
  const examId = c.req.param('id') as string
  const { answers, sessionId } = c.req.valid('json')

  const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
  if (!user || !(await isUserSubscribed(userId))) return c.json({ error: 'تتطلب اشتراكاً فعالاً' }, 403)

  const exam = await db.query.exams.findFirst({ where: eq(exams.id, examId) })
  if (!exam) return c.json({ error: 'الامتحان غير موجود' }, 404)
  if (exam.stage !== user.stage) return c.json({ error: 'هذا الامتحان غير مخصص لمرحلتك' }, 403)
  const gate = await canTakeExam(userId, exam)
  if (!gate.allowed) return c.json({ error: gate.reason, locked: true }, 403)

  const questions = parseStoredQuestions(exam.questions)
  if (!questions) return c.json({ error: 'بيانات أسئلة الامتحان غير صالحة، راجع المدرس' }, 500)

  const questionIds = new Set(questions.map(q => q.id))
  const submittedIds = Object.keys(answers)
  if (submittedIds.some(id => !questionIds.has(id))) {
    return c.json({ error: 'توجد إجابات لأسئلة غير موجودة في الامتحان' }, 400)
  }
  for (const question of questions) {
    const chosen = answers[question.id]
    if (chosen !== undefined && !question.options.some(option => option.id === chosen)) {
      return c.json({ error: 'إحدى الإجابات لا تنتمي إلى اختيارات السؤال' }, 400)
    }
  }

  let score = 0
  const feedback = questions.map(q => {
    const chosen = answers[q.id] ?? null
    const isCorrect = chosen === q.correct
    if (isCorrect) score += q.pts
    return { questionId: q.id, chosen, correct: q.correct, isCorrect, explain: q.explain ?? null }
  })
  const totalPts = questions.reduce((sum, q) => sum + q.pts, 0)
  const pct = totalPts > 0 ? Math.round((score / totalPts) * 10000) / 100 : 0
  const passed = pct >= 50
  const attemptId = uuid()

  // Lock the student row while allocating attemptNo. This serializes concurrent
  // submissions for the same student and prevents duplicate sequence numbers.
  let attemptNo = 0
  const sessionAccepted = await db.transaction(async (tx) => {
    // Serialize grading against teacher edits: both submission and editor lock
    // the exam row first, so a submission can never grade against stale content.
    const [lockedExam] = await tx.select().from(exams)
      .where(eq(exams.id, examId)).limit(1).for('update')
    if (!lockedExam || !sameExamRevision(lockedExam, exam)) return 'STALE' as const

    const [session] = await tx.select().from(examSessions)
      .where(and(eq(examSessions.id, sessionId), eq(examSessions.userId, userId), eq(examSessions.examId, examId)))
      .limit(1).for('update')
    if (!session || session.status !== 'active') return 'INVALID' as const
    if (session.expiresAt.getTime() < Date.now()) {
      await tx.update(examSessions).set({ status: 'expired' }).where(eq(examSessions.id, sessionId))
      return 'EXPIRED' as const
    }

    const lockedUser = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
    if (lockedUser.length === 0) throw new Error('USER_NOT_FOUND_DURING_SUBMISSION')

    const [countRow] = await tx.select({ latest: max(examAttempts.attemptNo) })
      .from(examAttempts)
      .where(and(eq(examAttempts.userId, userId), eq(examAttempts.examId, examId)))
    attemptNo = Number(countRow?.latest ?? 0) + 1

    await tx.insert(examAttempts).values({
      id: attemptId, userId, examId, attemptNo, score, totalPts, pct, passed,
      answers: feedback,
      examSnapshot: { title: exam.title, stage: exam.stage, timeMin: exam.timeMin, questions },
    })
    const submittedAt = new Date()
    await tx.update(examSessions).set({ status: 'submitted', submittedAt }).where(eq(examSessions.id, sessionId))
    await tx.insert(studentActivityEvents).values({
      id: uuid(), userId, eventType: 'exam_submitted', entityId: examId, entityTitle: exam.title,
      metadata: { attemptNo, score, totalPts, pct, passed, durationSecs: Math.max(0, Math.floor((submittedAt.getTime() - session.startedAt.getTime()) / 1000)), sessionId },
    })
    return 'OK' as const
  })
  if (sessionAccepted === 'EXPIRED') return c.json({ error: 'انتهى وقت الامتحان. لم يتم قبول الإجابات.' }, 409)
  if (sessionAccepted === 'STALE') return c.json({ error: 'تم تحديث الامتحان أثناء المحاولة. ابدأ جلسة جديدة لضمان تصحيح الإجابات على النسخة الصحيحة.' }, 409)
  if (sessionAccepted !== 'OK') return c.json({ error: 'جلسة الامتحان غير صالحة أو تم تسليمها مسبقاً' }, 409)

  // The answer key (and per-question verdicts) is revealed only after PASSING. A failed attempt gets
  // the score only; otherwise "submit blank -> read the key -> retake for 100%" defeats the exam.
  return c.json({
    attemptId, attemptNo, score, totalPts, pct, passed,
    feedback: passed ? feedback : [],
    reviewLocked: !passed,
    message: passed ? '🎉 مبروك! اجتزت الامتحان' : 'لم تجتز الامتحان بعد. راجع الدرس وحاول مرة أخرى',
  }, 201)
})

// ── GET /exams/results/my — all my results ────
examsRouter.get('/results/my', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string

  // Failed attempts are retained in the database for teacher/admin reports,
  // but the student gradebook only exposes attempts that have been passed.
  const results = await db.query.examAttempts.findMany({
    where: and(eq(examAttempts.userId, String(userId)), eq(examAttempts.passed, true)),
    orderBy: [desc(examAttempts.takenAt)],
    columns: { id: true, userId: true, examId: true, attemptNo: true, score: true, totalPts: true, pct: true, passed: true, answers: true, takenAt: true },
  })

  return c.json({ results })
})

// ── GET /exams/ranking/:examId — best result ranking within student's stage ──
examsRouter.get('/ranking/:examId', requireStudent, async (c) => {
  const userId = c.get('userId') as string
  const examId = c.req.param('examId') as string
  const currentUser = await db.query.users.findFirst({ where: eq(users.id, userId) })
  const exam = await db.query.exams.findFirst({ where: eq(exams.id, examId) })
  if (!currentUser || !exam) return c.json({ error: 'الامتحان أو الحساب غير موجود' }, 404)
  if (exam.stage !== currentUser.stage) return c.json({ error: 'غير مسموح بعرض ترتيب مرحلة أخرى' }, 403)
  if (!(await isUserSubscribed(userId))) return c.json({ error: 'تتطلب اشتراكاً فعالاً', locked: true }, 403)

  const attempts = await db.query.examAttempts.findMany({
    where: eq(examAttempts.examId, examId),
    orderBy: [desc(examAttempts.pct), asc(examAttempts.takenAt)],
  })
  const bestByStudent = new Map<string, typeof attempts[number]>()
  for (const attempt of attempts) {
    const prior = bestByStudent.get(attempt.userId)
    if (!prior || attempt.pct > prior.pct || (attempt.pct === prior.pct && attempt.takenAt < prior.takenAt)) {
      bestByStudent.set(attempt.userId, attempt)
    }
  }

  const studentIds = [...bestByStudent.keys()]
  const students = studentIds.length
    ? await db.select({ id: users.id, name: users.name, role: users.role }).from(users)
        .where(and(inArray(users.id, studentIds), eq(users.stage, currentUser.stage)))
    : []
  const studentById = new Map(students.map(st => [st.id, st]))
  const rows = [...bestByStudent.entries()].map(([studentId, attempt]) => {
    const student = studentById.get(studentId)
    if (!student || student.role !== 'student') return null
    return { studentId, studentName: student.name, score: attempt.score, totalPts: attempt.totalPts, pct: attempt.pct, passed: attempt.passed, takenAt: attempt.takenAt }
  })
  const ranked = rows.filter((row): row is NonNullable<typeof row> => row !== null)
    .sort((a, b) => b.pct - a.pct || a.takenAt.getTime() - b.takenAt.getTime())
  let previousPct: number | null = null
  let currentRank = 0
  const ranking = ranked.map((row, index) => {
    if (previousPct === null || row.pct !== previousPct) currentRank = index + 1
    previousPct = row.pct
    return { rank: currentRank, ...row, isCurrentUser: row.studentId === userId }
  })
  return c.json({ examId, stage: currentUser.stage, ranking })
})

// ══════════════════════════════════════════════
// ADMIN ROUTES
// ══════════════════════════════════════════════

// ── POST /exams/admin/create ──────────────────
examsRouter.post('/admin/create', requirePermission('exams.manage'), zValidator('json', z.object({
  title:       z.string().min(1),
  stage:       z.enum(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']),
  timeMin:     z.number().int().min(5).max(180),
  linkedVideo: z.string().uuid().optional(),
  subjectId:   z.string().uuid().optional(),
  section: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  order: z.number().int().min(0).max(100000).default(0),
  questions:   questionsSchema,
})), async (c) => {
  const body = c.req.valid('json')
  if (body.subjectId) {
    const subject = await db.query.subjects.findFirst({ where: eq(subjects.id, body.subjectId) })
    if (!subject || subject.stage !== body.stage || !subject.active) return c.json({ error: 'المادة غير موجودة أو لا تتبع هذه المرحلة' }, 400)
  }
  if (body.linkedVideo) {
    const linked = await db.query.videos.findFirst({ where: eq(videos.id, body.linkedVideo) })
    if (!linked || linked.stage !== body.stage || (body.subjectId && linked.subjectId !== body.subjectId)) return c.json({ error: 'الفيديو المرتبط لا يتبع نفس المرحلة والمادة' }, 400)
  }
  const totalPts = body.questions.reduce((sum, q) => sum + q.pts, 0)

  const id = uuid()
  await db.insert(exams).values({
    id,
    title:       body.title,
    stage:       body.stage,
    timeMin:     body.timeMin,
    linkedVideo: body.linkedVideo,
    subjectId: body.subjectId,
    section: body.section,
    order: body.order,
    totalPts,
    questions:   body.questions,
  })

  const recipients = await db.query.users.findMany({ where: and(eq(users.stage, body.stage), eq(users.role, 'student')), columns: { id: true } })
  if (recipients.length) {
    await db.insert(notifications).values(recipients.map((student) => ({ id: uuid(), userId: student.id, title: 'امتحان جديد متاح', body: `تم نشر امتحان «${body.title}» لمرحلتك الدراسية. افتح قسم الامتحانات للاطلاع عليه.`, kind: 'info' as const })))
  }
  return c.json({ message: 'تم إنشاء الامتحان', id, notified: recipients.length }, 201)
})

// ── GET /exams/admin/results — all results ────
examsRouter.get('/admin/results', requirePermission('reports.view'), async (c) => {
  const examId = c.req.query('examId')
  const page = Number(c.req.query('page') ?? '1')
  const pageSize = Number(c.req.query('pageSize') ?? '50')
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    return c.json({ error: 'رقم الصفحة أو حجم الصفحة غير صالح' }, 400)
  }

  const whereClause = examId ? eq(examAttempts.examId, examId) : undefined
  const [rows, countRows] = await Promise.all([
    db.select({
      id: examAttempts.id, userId: examAttempts.userId, examId: examAttempts.examId,
      attemptNo: examAttempts.attemptNo, score: examAttempts.score, totalPts: examAttempts.totalPts,
      pct: examAttempts.pct, passed: examAttempts.passed, takenAt: examAttempts.takenAt,
      userName: users.name, userStage: users.stage,
    })
      .from(examAttempts)
      .leftJoin(users, eq(users.id, examAttempts.userId))
      .where(whereClause)
      .orderBy(desc(examAttempts.takenAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: sql<number>`count(*)` }).from(examAttempts).where(whereClause),
  ])
  const total = Number(countRows[0]?.total ?? 0)
  return c.json({
    results: rows,
    page: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  })
})

// ── GET /exams/admin/:id — full exam editor payload ──
examsRouter.get('/admin/:id', requirePermission('exams.manage'), async (c) => {
  const id = c.req.param('id') as string
  const row = await db.query.exams.findFirst({ where: eq(exams.id, id) })
  if (!row) return c.json({ error: 'الامتحان غير موجود' }, 404)
  const questions = parseStoredQuestions(row.questions)
  if (!questions) return c.json({ error: 'بيانات أسئلة الامتحان غير صالحة' }, 500)
  return c.json({ exam: { id: row.id, title: row.title, stage: row.stage, timeMin: row.timeMin, linkedVideo: row.linkedVideo, subjectId: row.subjectId, section: row.section, order: row.order, questions } })
})

// ── PUT /exams/admin/:id ──────────────────────
examsRouter.put('/admin/:id', requirePermission('exams.manage'), zValidator('json', z.object({
  title: z.string().trim().min(1).max(200).optional(),
  stage: z.enum(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']).optional(),
  timeMin: z.number().int().min(5).max(180).optional(),
  linkedVideo: z.string().uuid().nullable().optional(),
  subjectId: z.string().uuid().nullable().optional(),
  section: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable().optional(),
  order: z.number().int().min(0).max(100000).optional(),
  questions: questionsSchema.optional(),
}).strict().refine(v => Object.keys(v).length > 0)), async (c) => {
  const id   = c.req.param('id') as string
  const body = c.req.valid('json')

  const existing = await db.query.exams.findFirst({ where: eq(exams.id, id) })
  if (!existing) return c.json({ error: 'الامتحان غير موجود' }, 404)
  const targetStage = body.stage ?? existing.stage
  const targetSubjectId = body.subjectId === undefined ? existing.subjectId : body.subjectId
  const targetVideoId = body.linkedVideo === undefined ? existing.linkedVideo : body.linkedVideo
  if (targetSubjectId) {
    const subject = await db.query.subjects.findFirst({ where: eq(subjects.id, targetSubjectId) })
    if (!subject || subject.stage !== targetStage || !subject.active) return c.json({ error: 'المادة غير موجودة أو لا تتبع المرحلة' }, 400)
  }
  if (targetVideoId) {
    const linked = await db.query.videos.findFirst({ where: eq(videos.id, targetVideoId) })
    if (!linked || linked.stage !== targetStage || (targetSubjectId && linked.subjectId !== targetSubjectId)) return c.json({ error: 'الفيديو المرتبط لا يتبع نفس المرحلة والمادة' }, 400)
  }
  const update: Record<string, unknown> = { ...body }
  if (body.questions) update.totalPts = body.questions.reduce((sum, q) => sum + q.pts, 0)
  const updated = await db.transaction(async (tx) => {
    // Lock order matches submission (exam row before session row) to close the
    // check-then-update race where a student could start while content changes.
    const [lockedExam] = await tx.select({ id: exams.id }).from(exams)
      .where(eq(exams.id, id)).limit(1).for('update')
    if (!lockedExam) return 'MISSING' as const
    const activeSessions = await tx.select({ id: examSessions.id }).from(examSessions).where(and(
      eq(examSessions.examId, id), eq(examSessions.status, 'active'), gt(examSessions.expiresAt, new Date()),
    )).limit(1)
    if (activeSessions.length) return 'ACTIVE' as const
    await tx.update(exams).set(update as any).where(eq(exams.id, id))
    return 'OK' as const
  })
  if (updated === 'ACTIVE') return c.json({ error: 'لا يمكن تعديل الامتحان أثناء وجود طلاب يؤدونه. انتظر انتهاء الجلسات أولاً.' }, 409)
  if (updated === 'MISSING') return c.json({ error: 'الامتحان غير موجود' }, 404)
  return c.json({ message: 'تم التعديل' })
})

// ── POST /exams/admin/:id/reset-attempts/:studentId — re-open a locked-out student ──
// Removes only the student's FAILED attempts for this exam (a pass and its grade are kept) and any
// unfinished session, so the attempt counter and the retry cooldown start again.
examsRouter.post('/admin/:id/reset-attempts/:studentId', requirePermission('exams.manage'), async (c) => {
  const examId = c.req.param('id') as string
  const studentId = c.req.param('studentId') as string
  const student = await db.query.users.findFirst({ where: eq(users.id, studentId), columns: { id: true, role: true } })
  if (!student || student.role !== 'student') return c.json({ error: 'الطالب غير موجود' }, 404)
  const exam = await db.query.exams.findFirst({ where: eq(exams.id, examId), columns: { id: true } })
  if (!exam) return c.json({ error: 'الامتحان غير موجود' }, 404)

  const removed = await db.transaction(async (tx) => {
    const failed = await tx.select({ id: examAttempts.id }).from(examAttempts)
      .where(and(eq(examAttempts.examId, examId), eq(examAttempts.userId, studentId), eq(examAttempts.passed, false)))
    if (failed.length) await tx.delete(examAttempts).where(inArray(examAttempts.id, failed.map(a => a.id)))
    await tx.delete(examSessions).where(and(eq(examSessions.examId, examId), eq(examSessions.userId, studentId), eq(examSessions.status, 'active')))
    return failed.length
  })
  await writeAdminAudit(c, 'exam.attempts_reset', 'exam', examId, { studentId, removedFailedAttempts: removed })
  return c.json({ message: 'تم إعادة فتح المحاولات للطالب', removedFailedAttempts: removed })
})

// ── DELETE /exams/admin/:id ───────────────────
examsRouter.delete('/admin/:id', requirePermission('exams.manage'), async (c) => {
  const id = c.req.param('id') as string
  const existing = await db.query.exams.findFirst({ where: eq(exams.id, id) })
  if (!existing) return c.json({ error: 'الامتحان غير موجود' }, 404)
  const deleted = await db.transaction(async (tx) => {
    const [lockedExam] = await tx.select({ id: exams.id }).from(exams)
      .where(eq(exams.id, id)).limit(1).for('update')
    if (!lockedExam) return 'MISSING' as const
    const activeSessions = await tx.select({ id: examSessions.id }).from(examSessions).where(and(
      eq(examSessions.examId, id), eq(examSessions.status, 'active'), gt(examSessions.expiresAt, new Date()),
    )).limit(1)
    if (activeSessions.length) return 'ACTIVE' as const
    await tx.delete(exams).where(eq(exams.id, id))
    return 'OK' as const
  })
  if (deleted === 'ACTIVE') return c.json({ error: 'لا يمكن حذف الامتحان أثناء وجود طلاب يؤدونه.' }, 409)
  if (deleted === 'MISSING') return c.json({ error: 'الامتحان غير موجود' }, 404)
  return c.json({ message: 'تم الحذف' })
})

// ── GET /exams/admin/reports/summary — aggregated performance report ──
examsRouter.get('/admin/reports/summary', requirePermission('reports.view'), async (c) => {
  const stageParam = c.req.query('stage')
  const examId = c.req.query('examId')
  const validStages = ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3'] as const
  if (stageParam && !validStages.includes(stageParam as typeof validStages[number])) {
    return c.json({ error: 'المرحلة الدراسية غير صالحة' }, 400)
  }

  const conditions = []
  // Reports must aggregate student attempts only; parent/staff accounts never
  // belong in academic performance statistics.
  conditions.push(eq(users.role, 'student'))
  if (stageParam) conditions.push(eq(users.stage, stageParam as typeof validStages[number]))
  if (examId) conditions.push(eq(examAttempts.examId, examId))

  const rows = await db.select({
    examId: exams.id,
    examTitle: exams.title,
    stage: exams.stage,
    attemptsCount: sql<number>`count(*)`,
    studentsCount: sql<number>`count(distinct ${examAttempts.userId})`,
    passedCount: sql<number>`coalesce(sum(case when ${examAttempts.passed} = 1 then 1 else 0 end), 0)`,
    averagePct: sql<number>`coalesce(avg(${examAttempts.pct}), 0)`,
    highestPct: sql<number>`coalesce(max(${examAttempts.pct}), 0)`,
  })
    .from(examAttempts)
    .innerJoin(exams, eq(examAttempts.examId, exams.id))
    .innerJoin(users, eq(examAttempts.userId, users.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .groupBy(exams.id, exams.title, exams.stage)
    .orderBy(desc(sql`count(*)`))

  const summary = rows.map(row => ({
    ...row,
    attemptsCount: Number(row.attemptsCount),
    studentsCount: Number(row.studentsCount),
    passedCount: Number(row.passedCount),
    averagePct: Math.round(Number(row.averagePct) * 100) / 100,
    highestPct: Number(row.highestPct),
    passRate: Number(row.attemptsCount) > 0
      ? Math.round((Number(row.passedCount) / Number(row.attemptsCount)) * 10000) / 100
      : 0,
  }))

  const totals = summary.reduce((acc, row) => ({
    attemptsCount: acc.attemptsCount + row.attemptsCount,
    studentExamParticipations: acc.studentExamParticipations + row.studentsCount,
    passedCount: acc.passedCount + row.passedCount,
  }), { attemptsCount: 0, studentExamParticipations: 0, passedCount: 0 })

  return c.json({ filters: { stage: stageParam ?? null, examId: examId ?? null }, totals, exams: summary })
})

// ── GET /exams/admin/reports/student/:studentId — student performance history ──
examsRouter.get('/admin/reports/student/:studentId', requirePermission('reports.view'), async (c) => {
  const studentId = c.req.param('studentId') as string
  const student = await db.query.users.findFirst({
    where: and(eq(users.id, studentId), eq(users.role, 'student')),
  })
  if (!student) return c.json({ error: 'الطالب غير موجود' }, 404)

  const pageParam = Number(c.req.query('page') ?? '1')
  const pageSizeParam = Number(c.req.query('pageSize') ?? '50')
  if (!Number.isInteger(pageParam) || pageParam < 1 || !Number.isInteger(pageSizeParam) || pageSizeParam < 1 || pageSizeParam > 100) {
    return c.json({ error: 'رقم الصفحة أو حجم الصفحة غير صالح' }, 400)
  }
  const offset = (pageParam - 1) * pageSizeParam
  const [attempts, aggregateRows] = await Promise.all([
    db.query.examAttempts.findMany({
      where: eq(examAttempts.userId, studentId),
      orderBy: [desc(examAttempts.takenAt)],
      limit: pageSizeParam,
      offset,
    }),
    db.select({
      attemptsCount: sql<number>`count(*)`,
      passedCount: sql<number>`coalesce(sum(case when ${examAttempts.passed} = 1 then 1 else 0 end), 0)`,
      averagePct: sql<number>`coalesce(avg(${examAttempts.pct}), 0)`,
    }).from(examAttempts).where(eq(examAttempts.userId, studentId)),
  ])
  const examIds = [...new Set(attempts.map(attempt => attempt.examId))]
  const examRows = examIds.length
    ? await db.query.exams.findMany({ where: inArray(exams.id, examIds) })
    : []
  const examTitles = new Map(examRows.map(exam => [exam.id, exam.title]))

  const bestByExam = new Map<string, typeof attempts[number]>()
  for (const attempt of attempts) {
    const current = bestByExam.get(attempt.examId)
    if (!current || attempt.pct > current.pct) bestByExam.set(attempt.examId, attempt)
  }

  const bestAttempts = [...bestByExam.entries()].map(([examId, attempt]) => ({
    examId,
    examTitle: examTitles.get(examId) ?? 'امتحان محذوف',
    score: attempt.score,
    totalPts: attempt.totalPts,
    pct: attempt.pct,
    passed: attempt.passed,
    takenAt: attempt.takenAt,
  })).sort((a, b) => b.pct - a.pct)

  const aggregate = aggregateRows[0]
  const attemptsCount = Number(aggregate?.attemptsCount ?? 0)
  const passedCount = Number(aggregate?.passedCount ?? 0)
  const averagePct = attemptsCount ? Math.round(Number(aggregate?.averagePct ?? 0) * 100) / 100 : null

  return c.json({
    student: { id: student.id, name: student.name, stage: student.stage, section: student.section },
    summary: { attemptsCount, passedCount, failedCount: attemptsCount - passedCount, averagePct },
    page: { page: pageParam, pageSize: pageSizeParam, total: attemptsCount, totalPages: Math.ceil(attemptsCount / pageSizeParam) },
    bestAttemptsInPage: bestAttempts,
    attempts: attempts.map(attempt => ({
      id: attempt.id,
      examId: attempt.examId,
      examTitle: examTitles.get(attempt.examId) ?? 'امتحان محذوف',
      attemptNo: attempt.attemptNo,
      score: attempt.score,
      totalPts: attempt.totalPts,
      pct: attempt.pct,
      passed: attempt.passed,
      takenAt: attempt.takenAt,
    })),
    truncated: attempts.length === 500,
  })
})

export default examsRouter
