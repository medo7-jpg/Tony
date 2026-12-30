import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../../frontend/api.js', import.meta.url), 'utf8')

function makeClient(fetchImpl) {
  const events = []
  const window = {
    dispatchEvent(event) { events.push(event); return true },
    location: { reload() {} },
  }
  const context = {
    window,
    localStorage: { getItem() { return null }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null }, setItem() {}, removeItem() {} },
    fetch: fetchImpl,
    Headers,
    FormData,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail } },
    setInterval,
    clearInterval,
    console: { log() {} },
    URLSearchParams,
  }
  vm.runInNewContext(source, context, { filename: 'api.js' })
  return { client: window.AlMbda3, events }
}

test('shared request adds the portal token and parses JSON', async () => {
  let seen
  const { client } = makeClient(async (url, options) => {
    seen = { url, options }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  const result = await client.request('/auth/me', { method: 'GET' }, { base: '/api/', token: 'parent-token' })
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { ok: true })
  assert.equal(seen.url, '/api/auth/me')
  assert.equal(seen.options.headers.get('Authorization'), 'Bearer parent-token')
})

test('caller authorization overrides portal token for verification flows', async () => {
  let seenHeaders
  const { client } = makeClient(async (_url, options) => {
    seenHeaders = options.headers
    return new Response('{"verified":true}', { status: 200, headers: { 'content-type': 'application/json' } })
  })
  await client.request('/auth/verify', { method: 'POST', headers: { Authorization: 'Bearer verification-token' }, body: '{}' }, { token: 'old-session-token' })
  assert.equal(seenHeaders.get('Authorization'), 'Bearer verification-token')
})

test('shared request handles non-JSON errors and retains HTTP status', async () => {
  const { client } = makeClient(async () => new Response('upstream unavailable', { status: 502, headers: { 'content-type': 'text/plain' } }))
  await assert.rejects(client.request('/health', {}, {}), error => error.status === 502 && /upstream unavailable/.test(error.message))
})

test('401 dispatches a session-expired event without silently clearing tokens', async () => {
  const { client, events } = makeClient(async () => new Response('{"error":"expired"}', { status: 401, headers: { 'content-type': 'application/json' } }))
  await assert.rejects(client.request('/auth/me', {}, { token: 'expired-token' }), error => error.status === 401)
  assert.equal(events.length, 1)
  assert.equal(events[0].type, 'albda3:unauthorized')
  assert.equal(events[0].detail.path, '/auth/me')
})

test('multipart uploads do not force a JSON content type', async () => {
  let seenHeaders
  const { client } = makeClient(async (_url, options) => {
    seenHeaders = options.headers
    return new Response('{"uploaded":true}', { status: 200, headers: { 'content-type': 'application/json' } })
  })
  const form = new FormData()
  form.append('name', 'sample')
  await client.upload('/library/admin/upload', form, { token: 'staff-token' })
  assert.equal(seenHeaders.has('Content-Type'), false)
  assert.equal(seenHeaders.get('Authorization'), 'Bearer staff-token')
})

test('network failures are reported with a stable error code', async () => {
  const { client } = makeClient(async () => { throw new Error('offline') })
  await assert.rejects(client.request('/auth/me'), error => error.code === 'NETWORK_ERROR' && error.status === 0)
})
