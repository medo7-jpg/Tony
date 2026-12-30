import test from 'node:test'
import assert from 'node:assert/strict'
import { decideLibraryAccess } from '../src/lib/libraryAccess.ts'

test('students are restricted to their own stage', () => {
  assert.deepEqual(decideLibraryAccess({ role: 'student', ownStage: 'sec_1', requestedStage: 'sec_2' }), { allowed: false })
  assert.deepEqual(decideLibraryAccess({ role: 'student', ownStage: 'sec_1' }), { allowed: true, stageFilter: 'sec_1' })
})

test('parents cannot browse the library', () => {
  assert.deepEqual(decideLibraryAccess({ role: 'parent', ownStage: 'sec_1' }), { allowed: false })
})

test('legacy admin without RBAC profile retains full library access', () => {
  assert.deepEqual(decideLibraryAccess({ role: 'admin', ownStage: 'sec_1' }), { allowed: true, stageFilter: undefined })
  assert.deepEqual(decideLibraryAccess({ role: 'admin', ownStage: 'sec_1', requestedStage: 'prep_2' }), { allowed: true, stageFilter: 'prep_2' })
})

test('delegated staff without content permission are limited to their own stage', () => {
  assert.deepEqual(decideLibraryAccess({ role: 'admin', ownStage: 'sec_1', permissions: ['rbac.profile', 'reports.view'] }), { allowed: true, stageFilter: 'sec_1' })
  assert.deepEqual(decideLibraryAccess({ role: 'admin', ownStage: 'sec_1', requestedStage: 'sec_2', permissions: ['rbac.profile', 'reports.view'] }), { allowed: false })
})

test('content managers and wildcard grants can browse other stages', () => {
  assert.deepEqual(decideLibraryAccess({ role: 'admin', ownStage: 'sec_1', requestedStage: 'sec_2', permissions: ['rbac.profile', 'content.manage'] }), { allowed: true, stageFilter: 'sec_2' })
  assert.deepEqual(decideLibraryAccess({ role: 'admin', ownStage: 'sec_1', permissions: ['rbac.profile', '*'] }), { allowed: true, stageFilter: undefined })
})
