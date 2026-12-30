import test from 'node:test'
import assert from 'node:assert/strict'
import {
  emailSchema, registerSchema, loginSchema, verifySchema,
  parentRegisterSchema, forgotPasswordSchema, resetPasswordSchema,
} from '../src/lib/authSchemas.js'

const student = {
  name: 'Student Name', email: '  STUDENT@EXAMPLE.TEST  ', password: 'safe-pass-123',
  phone: '01000000000', stage: 'sec_1', deviceId: 'browser-device-01',
}

test('email schema trims whitespace and canonicalizes case', () => {
  assert.equal(emailSchema.parse('  STUDENT@Example.Test  '), 'student@example.test')
})

test('student registration accepts supported stage and normalized email', () => {
  const parsed = registerSchema.parse(student)
  assert.equal(parsed.email, 'student@example.test')
  assert.equal(parsed.stage, 'sec_1')
})

test('student registration rejects unsupported stage', () => {
  assert.equal(registerSchema.safeParse({ ...student, stage: 'university' }).success, false)
})

test('student and parent registration reject passwords shorter than eight characters', () => {
  assert.equal(registerSchema.safeParse({ ...student, password: '123456' }).success, false)
  assert.equal(parentRegisterSchema.safeParse({ name: 'Parent Name', email: 'p@example.test', password: '123456', phone: '01000000000', deviceId: 'device' }).success, false)
})

test('login normalizes email and requires a device identifier', () => {
  const parsed = loginSchema.parse({ email: ' STUDENT@EXAMPLE.TEST ', password: 'x', deviceId: ' device-1 ' })
  assert.equal(parsed.email, 'student@example.test')
  assert.equal(parsed.deviceId, 'device-1')
  assert.equal(loginSchema.safeParse({ email: 'a@example.test', password: 'x' }).success, false)
})

test('verification code must contain exactly six digits', () => {
  assert.equal(verifySchema.safeParse({ code: '123456' }).success, true)
  assert.equal(verifySchema.safeParse({ code: '12a456' }).success, false)
  assert.equal(verifySchema.safeParse({ code: '1234' }).success, false)
  assert.equal(verifySchema.safeParse({ code: '1234567' }).success, false)
})

test('names, phones and device ids cannot carry markup (stored-XSS defence in depth)', () => {
  const base = { email: 'a@example.test', password: 'safe-pass-123', phone: '01000000000', stage: 'sec_1', deviceId: 'dev-1' }
  assert.equal(registerSchema.safeParse({ ...base, name: 'أحمد محمد' }).success, true)
  assert.equal(registerSchema.safeParse({ ...base, name: `O'Brien` }).success, true)
  assert.equal(registerSchema.safeParse({ ...base, name: '<img src=x onerror=alert(1)>' }).success, false)
  assert.equal(registerSchema.safeParse({ ...base, name: 'Ok Name', phone: '<b>01000000</b>' }).success, false)
  assert.equal(registerSchema.safeParse({ ...base, name: 'Ok Name', deviceId: '"><script>' }).success, false)
})

test('parent registration normalizes email and bounds device identifier', () => {
  const parsed = parentRegisterSchema.parse({ name: 'Parent Name', email: ' PARENT@EXAMPLE.TEST ', password: 'safe-pass-123', phone: '01000000000', deviceId: 'parent-device' })
  assert.equal(parsed.email, 'parent@example.test')
  assert.equal(parentRegisterSchema.safeParse({ name: 'Parent Name', email: 'p@example.test', password: 'safe-pass-123', phone: '01000000000', deviceId: 'x'.repeat(101) }).success, false)
})

test('password recovery schemas normalize email and enforce strong new password length', () => {
  assert.equal(forgotPasswordSchema.parse({ email: ' USER@EXAMPLE.TEST ' }).email, 'user@example.test')
  assert.equal(resetPasswordSchema.safeParse({ email: 'user@example.test', code: '123456', newPassword: '1234567' }).success, false)
  assert.equal(resetPasswordSchema.safeParse({ email: 'user@example.test', code: '123456', newPassword: 'safe-pass-123' }).success, true)
})
