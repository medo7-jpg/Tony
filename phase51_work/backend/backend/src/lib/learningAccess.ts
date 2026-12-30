import { and, asc, eq, isNull } from 'drizzle-orm'
import { db } from '../db/index.js'
import { examAttempts, exams, videoViews, videos } from '../db/schema.js'

/**
 * Returns the immediately preceding lesson in the same stage/subject/section.
 * A null subject/section is treated as its own sequence, not as a wildcard.
 */
export async function getPreviousVideo(video: typeof videos.$inferSelect) {
  const conditions = [eq(videos.stage, video.stage)]
  conditions.push(video.subjectId ? eq(videos.subjectId, video.subjectId) : isNull(videos.subjectId))
  conditions.push(video.section ? eq(videos.section, video.section) : isNull(videos.section))

  const sequence = await db.query.videos.findMany({
    where: and(...conditions),
    orderBy: [asc(videos.order), asc(videos.createdAt)],
  })
  const index = sequence.findIndex(item => item.id === video.id)
  return index > 0 ? sequence[index - 1] : null
}

export async function hasCompletedVideo(userId: string, videoId: string) {
  const view = await db.query.videoViews.findFirst({
    where: and(eq(videoViews.userId, userId), eq(videoViews.videoId, videoId)),
  })
  return Boolean(view?.completed)
}

export async function hasPassedLinkedExam(userId: string, videoId: string) {
  const linkedExams = await db.query.exams.findMany({ where: eq(exams.linkedVideo, videoId) })
  if (linkedExams.length === 0) return true

  for (const exam of linkedExams) {
    const passedAttempt = await db.query.examAttempts.findFirst({
      where: and(
        eq(examAttempts.userId, userId),
        eq(examAttempts.examId, exam.id),
        eq(examAttempts.passed, true),
      ),
    })
    if (!passedAttempt) return false
  }
  return true
}

export async function getVideoGate(userId: string, video: typeof videos.$inferSelect) {
  const previous = await getPreviousVideo(video)
  if (!previous) return { allowed: true, reason: null as string | null }

  if (!(await hasCompletedVideo(userId, previous.id))) {
    return { allowed: false, reason: 'أكمل الفيديو السابق أولاً' }
  }
  if (!(await hasPassedLinkedExam(userId, previous.id))) {
    return { allowed: false, reason: 'اجتز امتحان الفيديو السابق أولاً' }
  }
  return { allowed: true, reason: null as string | null }
}

export async function canTakeExam(userId: string, exam: typeof exams.$inferSelect) {
  if (!exam.linkedVideo) return { allowed: true, reason: null as string | null }
  const completed = await hasCompletedVideo(userId, exam.linkedVideo)
  return completed
    ? { allowed: true, reason: null as string | null }
    : { allowed: false, reason: 'شاهد الفيديو المرتبط بالامتحان وأكمله أولاً' }
}
