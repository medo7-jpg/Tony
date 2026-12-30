import test from 'node:test'
import assert from 'node:assert/strict'
import { decideVideoAccess, classifyHeartbeatGap, calculateVideoProgress } from '../src/lib/videoAccessPolicy.ts'

const allowedInput = {
  studentStage: 'sec_1', videoStage: 'sec_1', videoStatus: 'ready',
  videoIsPaid: true, subscribed: true, gateAllowed: true, gateReason: null,
}

test('video access allows a subscribed student when stage, publication and learning gate match', () => {
  assert.deepEqual(decideVideoAccess(allowedInput), { allowed: true, code: 'allowed', reason: null })
})

test('video access denies cross-stage content before considering subscription', () => {
  assert.deepEqual(decideVideoAccess({ ...allowedInput, videoStage: 'sec_2' }), {
    allowed: false, code: 'wrong_stage', reason: 'هذا الفيديو غير مخصص لمرحلتك',
  })
})

test('video access denies drafts and processing videos', () => {
  assert.equal(decideVideoAccess({ ...allowedInput, videoStatus: 'processing' }).code, 'not_ready')
})

test('video access denies paid lessons without an active subscription', () => {
  assert.equal(decideVideoAccess({ ...allowedInput, subscribed: false }).code, 'subscription_required')
})

test('video access preserves the learning prerequisite reason', () => {
  const result = decideVideoAccess({ ...allowedInput, gateAllowed: false, gateReason: 'أكمل الفيديو السابق أولاً' })
  assert.deepEqual(result, { allowed: false, code: 'learning_gate', reason: 'أكمل الفيديو السابق أولاً' })
})

test('free lessons do not require subscription', () => {
  assert.equal(decideVideoAccess({ ...allowedInput, videoIsPaid: false, subscribed: false }).allowed, true)
})

test('heartbeat policy ignores short or invalid gaps', () => {
  assert.deepEqual(classifyHeartbeatGap(4), { kind: 'ignore' })
  assert.deepEqual(classifyHeartbeatGap(-1), { kind: 'ignore' })
  assert.deepEqual(classifyHeartbeatGap(Number.NaN), { kind: 'ignore' })
})

test('heartbeat policy counts bounded server intervals', () => {
  assert.deepEqual(classifyHeartbeatGap(5), { kind: 'count', elapsedSeconds: 5 })
  assert.deepEqual(classifyHeartbeatGap(90), { kind: 'count', elapsedSeconds: 45 })
  assert.deepEqual(classifyHeartbeatGap(60), { kind: 'count', elapsedSeconds: 45 })
})

test('heartbeat policy expires stale sessions', () => {
  assert.deepEqual(classifyHeartbeatGap(91), { kind: 'expire' })
})


test('each supported school stage can access matching-stage content', () => {
  for (const stage of ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']) {
    const result = decideVideoAccess({ ...allowedInput, studentStage: stage, videoStage: stage })
    assert.equal(result.allowed, true, `expected ${stage} to match itself`)
  }
})

test('a free video still respects publication and learning prerequisites', () => {
  assert.equal(decideVideoAccess({ ...allowedInput, videoIsPaid: false, subscribed: false, videoStatus: 'draft' }).code, 'not_ready')
  assert.equal(decideVideoAccess({ ...allowedInput, videoIsPaid: false, subscribed: false, gateAllowed: false }).code, 'learning_gate')
})

test('heartbeat lower and upper boundaries are deterministic', () => {
  assert.deepEqual(classifyHeartbeatGap(5), { kind: 'count', elapsedSeconds: 5 })
  assert.deepEqual(classifyHeartbeatGap(90), { kind: 'count', elapsedSeconds: 45 })
  assert.deepEqual(classifyHeartbeatGap(90.01), { kind: 'expire' })
})

test('heartbeat caps a large accepted interval to the server maximum', () => {
  assert.deepEqual(classifyHeartbeatGap(45.9), { kind: 'count', elapsedSeconds: 45 })
})



test('video progress caps watched seconds at the known duration', () => {
  assert.deepEqual(calculateVideoProgress(95, false, 20, 100), { watchedSecs: 100, completed: true, newlyCompleted: true })
})

test('video completion is based on 90 percent of server-counted duration', () => {
  assert.deepEqual(calculateVideoProgress(80, false, 9, 100), { watchedSecs: 89, completed: false, newlyCompleted: false })
  assert.deepEqual(calculateVideoProgress(80, false, 10, 100), { watchedSecs: 90, completed: true, newlyCompleted: true })
})

test('already completed videos never emit a second completion transition', () => {
  assert.deepEqual(calculateVideoProgress(90, true, 5, 100), { watchedSecs: 95, completed: true, newlyCompleted: false })
})

test('invalid and negative progress inputs cannot reduce or poison progress', () => {
  assert.deepEqual(calculateVideoProgress(-10, false, Number.NaN, 100), { watchedSecs: 0, completed: false, newlyCompleted: false })
})
