import test from 'node:test'
import assert from 'node:assert/strict'
import { getBunnyStorageEndpoint, isAllowedUploadContentType, isSafeBunnyRemotePath } from '../src/lib/uploadSecurityPolicy.ts'

test('accepts platform upload namespaces and safe keys', () => {
  assert.equal(isSafeBunnyRemotePath('videos/550e8400-e29b-41d4-a716-446655440000.mp4'), true)
  assert.equal(isSafeBunnyRemotePath('receipts/proof_123.webp'), true)
})

test('rejects traversal, absolute paths, unknown namespaces and encoded separators', () => {
  for (const path of ['../secret', 'videos/../../secret', '/videos/file.mp4', 'other/file', 'videos/a%2fb.mp4', 'videos//file.mp4']) {
    assert.equal(isSafeBunnyRemotePath(path), false, path)
  }
})

test('accepts only explicitly supported upload media types', () => {
  assert.equal(isAllowedUploadContentType('application/pdf'), true)
  assert.equal(isAllowedUploadContentType('IMAGE/PNG'), true)
  assert.equal(isAllowedUploadContentType('text/html'), false)
})

test('builds a fixed HTTPS Bunny endpoint and rejects unsafe host or zone', () => {
  assert.match(getBunnyStorageEndpoint('storage.bunnycdn.com', 'zone_1', 'videos/a.mp4') ?? '', /^https:\/\//)
  assert.equal(getBunnyStorageEndpoint('attacker.example/path', 'zone', 'videos/a.mp4'), null)
  assert.equal(getBunnyStorageEndpoint('storage.bunnycdn.com', '../zone', 'videos/a.mp4'), null)
})
