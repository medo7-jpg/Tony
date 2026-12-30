import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { signCdnPath, signMediaInJson, signPrivateMediaUrl } from '../src/lib/mediaSigning.js'

test('signature follows Bunny Advanced Token Authentication (HS256-, base64url HMAC of path+expires)', () => {
  const now = 1_800_000_000_000
  const url = signCdnPath('https://z.b-cdn.net', '/videos/a.mp4', 'secret-key', 3600, now)
  const expires = String(1_800_000_000 + 3600)
  const expected = createHmac('sha256', 'secret-key').update('/videos/a.mp4' + expires).digest('base64url')
  assert.equal(url, `https://z.b-cdn.net/videos/a.mp4?token=HS256-${expected}&expires=${expires}`)
})

test('private media URLs are signed only when token auth is on, and only for private paths on the CDN origin', () => {
  const saved = { ...process.env }
  try {
    process.env.BUNNY_CDN_URL = 'https://z.b-cdn.net'; process.env.BUNNY_CDN_TOKEN_KEY = 'k'
    process.env.BUNNY_CDN_TOKEN_AUTH_ENABLED = 'false'
    assert.equal(signPrivateMediaUrl('https://z.b-cdn.net/receipts/x.jpg'), 'https://z.b-cdn.net/receipts/x.jpg')
    process.env.BUNNY_CDN_TOKEN_AUTH_ENABLED = 'true'
    assert.match(signPrivateMediaUrl('https://z.b-cdn.net/receipts/x.jpg'), /\?token=HS256-.+&expires=\d+$/)
    assert.equal(signPrivateMediaUrl('https://evil.example/receipts/x.jpg'), 'https://evil.example/receipts/x.jpg')
    assert.equal(signPrivateMediaUrl('https://z.b-cdn.net/receipts/../../etc/passwd'), 'https://z.b-cdn.net/receipts/../../etc/passwd')
    const out = signMediaInJson({ items: [{ fileUrl: 'https://z.b-cdn.net/library/a.pdf', title: 'https://z.b-cdn.net/library/a.pdf' }] }) as any
    assert.match(out.items[0].fileUrl, /token=HS256-/)
    assert.equal(out.items[0].title, 'https://z.b-cdn.net/library/a.pdf', 'non-media fields are untouched')
  } finally { process.env = saved }
})
