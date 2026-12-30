import test from 'node:test'
import assert from 'node:assert/strict'
import { canParentAccessStudent, isDuplicateLinkError } from '../src/lib/parentAccessPolicy.ts'

test('parent access requires a parent account, student account, and explicit link', () => {
  assert.equal(canParentAccessStudent({ parentRole: 'parent', studentRole: 'student', hasActiveLink: true }), true)
  assert.equal(canParentAccessStudent({ parentRole: 'student', studentRole: 'student', hasActiveLink: true }), false)
  assert.equal(canParentAccessStudent({ parentRole: 'parent', studentRole: 'admin', hasActiveLink: true }), false)
  assert.equal(canParentAccessStudent({ parentRole: 'parent', studentRole: 'student', hasActiveLink: false }), false)
  assert.equal(canParentAccessStudent({ parentRole: null, studentRole: 'student', hasActiveLink: true }), false)
})

test('duplicate-link detection recognizes MySQL duplicate key errors only', () => {
  assert.equal(isDuplicateLinkError({ code: 'ER_DUP_ENTRY' }), true)
  assert.equal(isDuplicateLinkError({ errno: 1062 }), true)
  assert.equal(isDuplicateLinkError({ code: 'ECONNRESET' }), false)
  assert.equal(isDuplicateLinkError(null), false)
})
