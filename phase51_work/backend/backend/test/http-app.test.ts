import test from 'node:test'
import assert from 'node:assert/strict'
import app from '../src/app.js'

test('GET / returns API identity and request correlation headers', async () => {
  const response = await app.request('/')
  assert.equal(response.status, 200)
  const body = await response.json() as { status: string; name: string; version: string }
  assert.equal(body.status, 'ok')
  assert.equal(body.name, 'AlMbda3 API')
  assert.ok(body.version)
  assert.ok(response.headers.get('x-request-id'))
})

test('GET /health/live is independent from database readiness', async () => {
  const response = await app.request('/health/live')
  assert.equal(response.status, 200)
  const body = await response.json() as { status: string }
  assert.equal(body.status, 'alive')
})

test('unknown routes return the documented JSON 404', async () => {
  const response = await app.request('/route-that-does-not-exist')
  assert.equal(response.status, 404)
  const body = await response.json() as { error: string }
  assert.equal(body.error, 'المسار غير موجود')
})

test('student video API rejects missing authentication before database access', async () => {
  const response = await app.request('/api/videos')
  assert.equal(response.status, 401)
  const body = await response.json() as { error: string }
  assert.match(body.error, /سجل دخولك/)
})

test('configured local frontend receives credentialed CORS headers', async () => {
  const response = await app.request('/health/live', {
    headers: { Origin: 'http://localhost:5500' },
  })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5500')
  assert.equal(response.headers.get('access-control-allow-credentials'), 'true')
})

test('security headers are attached to API responses', async () => {
  const response = await app.request('/health/live')
  assert.ok(response.headers.get('x-content-type-options'))
  assert.ok(response.headers.get('x-frame-options') || response.headers.get('content-security-policy'))
})

test('protected platform modules reject anonymous requests consistently', async () => {
  const protectedPaths = [
    '/api/videos',
    '/api/exams',
    '/api/payments/my',
    '/api/qa',
    '/api/boards',
    '/api/library',
    '/api/notifications',
    '/api/subjects',
    '/api/admin/system/health',
  ]

  for (const path of protectedPaths) {
    const response = await app.request(path)
    assert.equal(response.status, 401, `${path} must reject anonymous access`)
    assert.ok(response.headers.get('x-request-id'), `${path} should include request correlation`)
    const body = await response.json() as { error?: string }
    assert.equal(typeof body.error, 'string', `${path} should return a JSON error`)
  }
})

test('protected write endpoints reject anonymous requests before mutation', async () => {
  const protectedWrites = [
    { path: '/api/payments/submit', body: { receiptUrl: 'https://example.test/receipt.jpg' } },
    { path: '/api/qa/ask', body: { question: 'test' } },
    { path: '/api/notifications/read-all', body: {} },
  ]

  for (const item of protectedWrites) {
    const response = await app.request(item.path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(item.body),
    })
    assert.equal(response.status, 401, `${item.path} must reject anonymous writes`)
  }
})
