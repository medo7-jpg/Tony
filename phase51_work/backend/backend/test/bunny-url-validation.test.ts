import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidBunnyVideoUrl } from '../src/lib/bunnyUrlPolicy.ts'

const cdn = 'https://example-zone.b-cdn.net'

test('accepts an HTTPS video path on the configured Bunny Pull Zone', () => {
  assert.equal(isValidBunnyVideoUrl(`${cdn}/videos/lesson-123.mp4`, cdn), true)
})

test('rejects a different host and non-HTTPS URLs', () => {
  assert.equal(isValidBunnyVideoUrl('https://attacker.example/videos/a.mp4', cdn), false)
  assert.equal(isValidBunnyVideoUrl('http://example-zone.b-cdn.net/videos/a.mp4', cdn), false)
})

test('rejects credentials, query strings and fragments', () => {
  assert.equal(isValidBunnyVideoUrl('https://user:pass@example-zone.b-cdn.net/videos/a.mp4', cdn), false)
  assert.equal(isValidBunnyVideoUrl(`${cdn}/videos/a.mp4?download=1`, cdn), false)
  assert.equal(isValidBunnyVideoUrl(`${cdn}/videos/a.mp4#fragment`, cdn), false)
})

test('rejects non-video paths, encoded paths and repeated separators', () => {
  assert.equal(isValidBunnyVideoUrl(`${cdn}/receipts/a.jpg`, cdn), false)
  assert.equal(isValidBunnyVideoUrl(`${cdn}/videos/%2e%2e/secret.mp4`, cdn), false)
  assert.equal(isValidBunnyVideoUrl(`${cdn}/videos//lesson.mp4`, cdn), false)
})
