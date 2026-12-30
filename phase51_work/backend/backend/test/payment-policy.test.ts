import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidMonthlyPrice, normalizeEgyptianMobile, paymentTransition } from '../src/lib/paymentPolicy.ts'

test('Egyptian mobile normalization accepts local and international formats', () => {
  assert.equal(normalizeEgyptianMobile('010 1234 5678'), '01012345678')
  assert.equal(normalizeEgyptianMobile('+201012345678'), '01012345678')
  assert.equal(normalizeEgyptianMobile('00201012345678'), '01012345678')
  assert.equal(normalizeEgyptianMobile('0111234567'), null)
  assert.equal(normalizeEgyptianMobile('02012345678'), null)
})

test('monthly price validation rejects invalid or unsafe values', () => {
  assert.equal(isValidMonthlyPrice('150'), true)
  assert.equal(isValidMonthlyPrice('150.50'), true)
  assert.equal(isValidMonthlyPrice('0'), false)
  assert.equal(isValidMonthlyPrice('-1'), false)
  assert.equal(isValidMonthlyPrice('1.999'), false)
  assert.equal(isValidMonthlyPrice('NaN'), false)
})

test('payment transitions only allow pending requests to change state', () => {
  assert.equal(paymentTransition('pending', 'accepted'), 'allowed')
  assert.equal(paymentTransition('pending', 'rejected'), 'allowed')
  assert.equal(paymentTransition('accepted', 'accepted'), 'already_in_target_state')
  assert.equal(paymentTransition('rejected', 'rejected'), 'already_in_target_state')
  assert.equal(paymentTransition('accepted', 'rejected'), 'conflict')
  assert.equal(paymentTransition('rejected', 'accepted'), 'conflict')
})
