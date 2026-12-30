export type VideoAccessInput = {
  studentStage: string
  videoStage: string
  videoStatus: string
  videoIsPaid: boolean
  subscribed: boolean
  gateAllowed: boolean
  gateReason?: string | null
}

export type VideoAccessDecision =
  | { allowed: true; code: 'allowed'; reason: null }
  | { allowed: false; code: 'wrong_stage' | 'not_ready' | 'subscription_required' | 'learning_gate'; reason: string }

/** Pure authorization policy shared by listing, stream issuance, and progress updates. */
export function decideVideoAccess(input: VideoAccessInput): VideoAccessDecision {
  if (input.studentStage !== input.videoStage) {
    return { allowed: false, code: 'wrong_stage', reason: 'هذا الفيديو غير مخصص لمرحلتك' }
  }
  if (input.videoStatus !== 'ready') {
    return { allowed: false, code: 'not_ready', reason: 'الفيديو غير جاهز' }
  }
  if (input.videoIsPaid && !input.subscribed) {
    return { allowed: false, code: 'subscription_required', reason: 'هذا الفيديو يتطلب اشتراكاً فعالاً' }
  }
  if (!input.gateAllowed) {
    return { allowed: false, code: 'learning_gate', reason: input.gateReason || 'أكمل متطلبات الدرس السابق أولاً' }
  }
  return { allowed: true, code: 'allowed', reason: null }
}

export type HeartbeatDecision =
  | { kind: 'ignore' }
  | { kind: 'expire' }
  | { kind: 'count'; elapsedSeconds: number }

/** Heartbeats are server-timed; tiny gaps are ignored and long gaps expire the session. */
export function classifyHeartbeatGap(gapSeconds: number): HeartbeatDecision {
  if (!Number.isFinite(gapSeconds) || gapSeconds < 0) return { kind: 'ignore' }
  if (gapSeconds < 5) return { kind: 'ignore' }
  if (gapSeconds > 90) return { kind: 'expire' }
  return { kind: 'count', elapsedSeconds: Math.min(45, Math.floor(gapSeconds)) }
}


export type VideoProgressDecision = { watchedSecs: number; completed: boolean; newlyCompleted: boolean }

/** Calculate cumulative progress from server-observed seconds only. */
export function calculateVideoProgress(currentWatchedSecs: number, wasCompleted: boolean, elapsedSeconds: number, durationSeconds: number): VideoProgressDecision {
  const current = Number.isFinite(currentWatchedSecs) ? Math.max(0, Math.floor(currentWatchedSecs)) : 0
  const elapsed = Number.isFinite(elapsedSeconds) ? Math.max(0, Math.floor(elapsedSeconds)) : 0
  const duration = Number.isFinite(durationSeconds) ? Math.max(0, Math.floor(durationSeconds)) : 0
  const watchedSecs = duration > 0 ? Math.min(duration, current + elapsed) : current + elapsed
  const completed = Boolean(wasCompleted) || (duration > 0 && watchedSecs >= Math.ceil(duration * 0.9))
  return { watchedSecs, completed, newlyCompleted: completed && !wasCompleted }
}
