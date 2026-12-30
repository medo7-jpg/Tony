import test from 'node:test'
import assert from 'node:assert/strict'
import app from '../src/app.js'

const jsonHeaders = { 'content-type': 'application/json' }

async function postJson(path: string, body: unknown) {
  return app.request(path, { method: 'POST', headers: jsonHeaders, body: JSON.stringify(body) })
}

test('student registration rejects an unsupported school stage before database access', async () => {
  const response = await postJson('/api/auth/register', {
    name: 'Test Student', email: 'invalid-stage@example.test', password: 'test-pass-123',
    phone: '01000000000', stage: 'university', deviceId: 'test-device',
  })
  assert.equal(response.status, 400)
})

test('student registration rejects a malformed email before database access', async () => {
  const response = await postJson('/api/auth/register', {
    name: 'Test Student', email: 'not-an-email', password: 'test-pass-123',
    phone: '01000000000', stage: 'sec_1', deviceId: 'test-device',
  })
  assert.equal(response.status, 400)
})

test('student registration rejects a short password before database access', async () => {
  const response = await postJson('/api/auth/register', {
    name: 'Test Student', email: 'short-password@example.test', password: '123',
    phone: '01000000000', stage: 'sec_1', deviceId: 'test-device',
  })
  assert.equal(response.status, 400)
})

test('student registration requires a device identifier', async () => {
  const response = await postJson('/api/auth/register', {
    name: 'Test Student', email: 'missing-device@example.test', password: 'test-pass-123',
    phone: '01000000000', stage: 'sec_1',
  })
  assert.equal(response.status, 400)
})

test('parent registration rejects malformed email before database access', async () => {
  const response = await postJson('/api/auth/parent/register', {
    name: 'Test Parent', email: 'bad-email', password: 'test-pass-123',
    phone: '01000000000', deviceId: 'parent-device',
  })
  assert.equal(response.status, 400)
})

test('login rejects missing device identifier before database access', async () => {
  const response = await postJson('/api/auth/login', {
    email: 'student@example.test', password: 'test-pass-123',
  })
  assert.equal(response.status, 400)
})
