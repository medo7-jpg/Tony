import test from 'node:test'
import assert from 'node:assert/strict'
import { isSuperAdmin } from '../src/lib/staffAuthority.js'

test('main admin = no RBAC profile, or the wildcard', () => {
  assert.equal(isSuperAdmin([]), true)
  assert.equal(isSuperAdmin(['rbac.profile', '*']), true)
})
test('delegated staff are never super admins', () => {
  assert.equal(isSuperAdmin(['rbac.profile']), false)
  assert.equal(isSuperAdmin(['rbac.profile', 'students.reset_password']), false)
})
