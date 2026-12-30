import test from 'node:test'
import assert from 'node:assert/strict'
import { validateEnvironment } from '../src/lib/startupChecks.js'

const good = {
  NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(48), DB_HOST: 'db', DB_USER: 'u', DB_PASS: 'p', DB_NAME: 'n',
  FRONTEND_URL: 'https://school.example', SMTP_HOST: 'smtp.example.org', SMTP_FROM: 'no-reply@school.org',
  BUNNY_API_KEY: 'k', BUNNY_STORAGE_ZONE: 'z', BUNNY_CDN_URL: 'https://z.b-cdn.net',
  BUNNY_CDN_TOKEN_AUTH_ENABLED: 'true', BUNNY_CDN_TOKEN_KEY: 'tokenkey', ADMIN_PASS: 'a-long-admin-pass',
} as NodeJS.ProcessEnv

test('a complete production configuration is accepted', () => assert.deepEqual(validateEnvironment(good), []))

test('unset or unknown NODE_ENV is refused (it used to expose one-time codes in API responses)', () => {
  assert.ok(validateEnvironment({ ...good, NODE_ENV: undefined }).some((p) => /NODE_ENV/.test(p)))
  assert.ok(validateEnvironment({ ...good, NODE_ENV: 'staging' }).some((p) => /NODE_ENV/.test(p)))
})
test('weak or placeholder JWT secret is refused', () => {
  assert.ok(validateEnvironment({ ...good, JWT_SECRET: 'short' }).some((p) => /JWT_SECRET/.test(p)))
  assert.ok(validateEnvironment({ ...good, JWT_SECRET: 'CHANGE_THIS'.padEnd(40, 'x') }).some((p) => /JWT_SECRET/.test(p)))
})
test('production needs a one-time-code delivery channel (SMTP or webhook)', () => {
  const none = { ...good, SMTP_HOST: undefined, SMTP_FROM: undefined }
  assert.ok(validateEnvironment(none).some((p) => /OTP delivery/.test(p)))
  assert.deepEqual(validateEnvironment({ ...none, OTP_DELIVERY_URL: 'https://bridge.example/otp', OTP_DELIVERY_SECRET: 's' }), [])
})
test('production needs Bunny token authentication, https URLs and a strong admin password', () => {
  assert.ok(validateEnvironment({ ...good, BUNNY_CDN_TOKEN_AUTH_ENABLED: 'false' }).some((p) => /BUNNY_CDN_TOKEN/.test(p)))
  assert.ok(validateEnvironment({ ...good, BUNNY_CDN_URL: 'http://z.b-cdn.net' }).some((p) => /BUNNY_CDN_URL/.test(p)))
  assert.ok(validateEnvironment({ ...good, FRONTEND_URL: 'http://school.example' }).some((p) => /FRONTEND_URL/.test(p)))
  assert.ok(validateEnvironment({ ...good, ADMIN_PASS: 'admin123' }).some((p) => /ADMIN_PASS/.test(p)))
})
test('development only needs the basics', () => {
  assert.deepEqual(validateEnvironment({ NODE_ENV: 'development', JWT_SECRET: 'x'.repeat(40), DB_HOST: 'h', DB_USER: 'u', DB_PASS: 'p', DB_NAME: 'n' } as NodeJS.ProcessEnv), [])
})
