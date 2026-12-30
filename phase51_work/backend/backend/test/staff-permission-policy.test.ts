import test from 'node:test'
import assert from 'node:assert/strict'
import { canStaffPerform, canUseLegacyAdminGuard } from '../src/lib/staffPermissionPolicy.ts'

test('only admin accounts can use staff permissions', () => {
  for (const role of ['student', 'parent', 'unknown']) {
    assert.equal(canStaffPerform({ role, permissions: ['*'], requiredPermission: 'reports.view' }), false)
  }
})

test('legacy admin without an RBAC profile keeps backward compatibility', () => {
  assert.equal(canStaffPerform({ role: 'admin', permissions: [], requiredPermission: 'reports.view' }), true)
  assert.equal(canUseLegacyAdminGuard({ role: 'admin', permissions: [] }), true)
})

test('delegated admin must have the exact permission or wildcard', () => {
  assert.equal(canStaffPerform({ role: 'admin', permissions: ['rbac.profile', 'reports.view'], requiredPermission: 'reports.view' }), true)
  assert.equal(canStaffPerform({ role: 'admin', permissions: ['rbac.profile', 'reports.view'], requiredPermission: 'payments.review' }), false)
  assert.equal(canStaffPerform({ role: 'admin', permissions: ['rbac.profile', '*'], requiredPermission: 'payments.review' }), true)
})

test('delegated admin cannot pass broad legacy admin guard', () => {
  assert.equal(canUseLegacyAdminGuard({ role: 'admin', permissions: ['rbac.profile', 'reports.view'] }), false)
})

test('a profile with no grants fails closed', () => {
  assert.equal(canStaffPerform({ role: 'admin', permissions: ['rbac.profile'], requiredPermission: 'system.view' }), false)
})
