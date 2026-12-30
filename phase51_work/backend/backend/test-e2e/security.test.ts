/**
 * End-to-end tests against a REAL MySQL/MariaDB (run `npm run db:migrate` first).
 * Every test below reproduces an attack or bug that existed before the fixes.
 */
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createPool, type Pool } from 'mysql2/promise'

process.env.NODE_ENV = 'development'
process.env.JWT_SECRET ||= 'e2e_secret_e2e_secret_e2e_secret_12345'
delete process.env.SMTP_HOST; delete process.env.OTP_DELIVERY_URL
const { default: app } = await import('../src/app.js')
const { hashPassword, uuid, currentMonth } = await import('../src/lib/auth.js')

let pool: Pool
const rnd = Math.random().toString(36).slice(2, 8)
const sql = async (q: string, p: unknown[] = []) => (await pool.query(q, p))[0] as any[]

async function call(method: string, path: string, body?: unknown, token?: string, raw?: BodyInit, headers: Record<string, string> = {}) {
  const res = await app.request(path, {
    method,
    headers: { ...(raw ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  })
  let json: any = null
  try { json = await res.json() } catch { /* empty body */ }
  return { status: res.status, json }
}

const ADMIN = { email: `admin_${rnd}@test.local`, password: 'Admin-Pass-12345' }
let adminId = '', adminTok = ''

async function mkStudent(tag: string, stage = 'sec_1') {
  const email = `s_${tag}_${rnd}@test.local`
  const reg = await call('POST', '/api/auth/register', { name: 'Student ' + tag, email, password: 'OldPass123', phone: '01012345678', stage, deviceId: 'dev-' + tag })
  assert.equal(reg.status, 201, 'register: ' + JSON.stringify(reg.json))
  const ver = await call('POST', '/api/auth/verify', { code: reg.json.code }, reg.json.verificationToken)
  assert.equal(ver.status, 200, 'verify: ' + JSON.stringify(ver.json))
  const [row] = await sql('SELECT id FROM users WHERE email=?', [email])
  return { email, id: row.id as string, token: ver.json.token as string, deviceId: 'dev-' + tag }
}
const subscribe = (userId: string) => sql(
  "INSERT INTO subscriptions (id,user_id,month,status,starts_at,ends_at) VALUES (?,?,?,'active',NOW(),DATE_ADD(NOW(),INTERVAL 30 DAY))", [uuid(), userId, currentMonth()])
const login = (email: string, password: string, deviceId: string) => call('POST', '/api/auth/login', { email, password, deviceId })

async function mkStaff(tag: string, perms: string[]) {
  const id = uuid(), email = `staff_${tag}_${rnd}@test.local`
  await sql("INSERT INTO users (id,name,email,password,stage,verified,role) VALUES (?,?,?,?,?,1,'admin')", [id, 'Staff ' + tag, email, await hashPassword('Staff-Pass-12345'), 'sec_1'])
  const g = await call('PUT', `/api/admin/staff/${id}/permissions`, { permissions: perms }, adminTok)
  assert.equal(g.status, 200, 'grant: ' + JSON.stringify(g.json))
  const l = await login(email, 'Staff-Pass-12345', 'staff-' + tag)
  assert.equal(l.status, 200)
  return { id, email, token: l.json.token as string }
}

before(async () => {
  pool = createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASS, database: process.env.DB_NAME, multipleStatements: true })
  await pool.query('SET FOREIGN_KEY_CHECKS=0')
  for (const row of await sql('SHOW TABLES')) {
    const name = Object.values(row)[0] as string
    if (!name.startsWith('__')) await pool.query(`TRUNCATE TABLE \`${name}\``)
  }
  adminId = uuid()
  await sql("INSERT INTO users (id,name,email,password,stage,verified,role) VALUES (?,?,?,?,?,1,'admin')", [adminId, 'Main Admin', ADMIN.email, await hashPassword(ADMIN.password), 'sec_1'])
  const l = await login(ADMIN.email, ADMIN.password, 'admin-dev')
  assert.equal(l.status, 200, 'LOGIN MUST WORK (used to be HTTP 500: users.devices relation)')
  adminTok = l.json.token
})
after(async () => { await pool?.end(); await (await import('../src/db/index.js')).closeDatabase() })

test('login works for students (relation users.devices) and admin tokens expire sooner than student tokens', async () => {
  const s = await mkStudent('login')
  const l = await login(s.email, 'OldPass123', s.deviceId)
  assert.equal(l.status, 200)
  const ttl = (t: string) => { const p = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()); return p.exp - p.iat }
  assert.equal(ttl(adminTok), 12 * 3600)
  assert.equal(ttl(l.json.token), 7 * 86400)
})

test('login is locked per account after 10 wrong passwords, even for the right password', async () => {
  const s = await mkStudent('lock')
  for (let i = 0; i < 10; i++) assert.equal((await login(s.email, 'wrong' + i, s.deviceId)).status, 401)
  const locked = await login(s.email, 'OldPass123', s.deviceId)
  assert.equal(locked.status, 429)
  await sql('UPDATE users SET login_locked_until = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id=?', [s.id])
  assert.equal((await login(s.email, 'OldPass123', s.deviceId)).status, 200, 'lock expires and the counter restarts')
})

test('unknown e-mail costs the same time as a wrong password (no account enumeration by timing)', async () => {
  const s = await mkStudent('timing')
  const avg = async (email: string) => { const t: number[] = []; for (let i = 0; i < 3; i++) { const a = performance.now(); await login(email, 'zzzzzzzz', s.deviceId); t.push(performance.now() - a) } return t.reduce((x, y) => x + y) / t.length }
  const unknown = await avg(`nobody_${rnd}@test.local`), known = await avg(s.email)
  assert.ok(unknown > known * 0.5, `unknown ${unknown.toFixed(0)}ms vs known ${known.toFixed(0)}ms`)
})

test('registration OTP: 6 digits, at most 5 guesses even under 40 parallel requests, then locked', async () => {
  const email = `race_${rnd}@test.local`
  const reg = await call('POST', '/api/auth/register', { name: 'Race Student', email, password: 'OldPass123', phone: '01012345678', stage: 'sec_1', deviceId: 'dev-race' })
  assert.match(reg.json.code, /^\d{6}$/)
  const wrong = reg.json.code === '000000' ? '111111' : '000000'
  const results = await Promise.all(Array.from({ length: 40 }, () => call('POST', '/api/auth/verify', { code: wrong }, reg.json.verificationToken)))
  const guesses = results.filter((r) => r.status === 400).length
  assert.ok(guesses <= 5, `only 5 guesses may be evaluated, got ${guesses}`)
  assert.ok(results.some((r) => r.status === 429))
  assert.equal((await call('POST', '/api/auth/verify', { code: reg.json.code }, reg.json.verificationToken)).status, 429, 'even the right code is refused while locked')
})

test('asking for a new code does NOT reset the guess counter', async () => {
  const email = `resend_${rnd}@test.local`
  const reg = await call('POST', '/api/auth/register', { name: 'Resend Student', email, password: 'OldPass123', phone: '01012345678', stage: 'sec_1', deviceId: 'dev-resend' })
  for (let i = 0; i < 3; i++) await call('POST', '/api/auth/verify', { code: '000001' }, reg.json.verificationToken)
  await sql("UPDATE users SET verify_code_expires_at = DATE_ADD(NOW(), INTERVAL 5 MINUTE) WHERE email=?", [email]) // cooldown elapsed
  assert.equal((await call('POST', '/api/auth/resend-code', {}, reg.json.verificationToken)).status, 200)
  const [u] = await sql('SELECT verify_code_attempts AS a FROM users WHERE email=?', [email])
  assert.equal(Number(u.a), 3)
})

test('password reset really works (used to answer 409 although the password had changed) and is brute-force locked', async () => {
  const s = await mkStudent('reset')
  const fp = await call('POST', '/api/auth/forgot-password', { email: s.email })
  assert.match(fp.json.debugCode, /^\d{6}$/)
  const rp = await call('POST', '/api/auth/reset-password', { email: s.email, code: fp.json.debugCode, newPassword: 'NewPass-9999' })
  assert.equal(rp.status, 200, JSON.stringify(rp.json))
  assert.equal((await login(s.email, 'NewPass-9999', s.deviceId)).status, 200)
  assert.equal((await login(s.email, 'OldPass123', s.deviceId)).status, 401)

  const t = await mkStudent('reset2')
  await call('POST', '/api/auth/forgot-password', { email: t.email })
  const codes: number[] = []
  for (let i = 0; i < 7; i++) codes.push((await call('POST', '/api/auth/reset-password', { email: t.email, code: '000000', newPassword: 'Whatever-123' })).status)
  assert.deepEqual(codes.slice(0, 5), [400, 400, 400, 400, 400])
  assert.deepEqual(codes.slice(5), [429, 429])
})

test('one-time codes are only exposed to the caller when NODE_ENV is exactly "development"', async () => {
  process.env.NODE_ENV = 'production'
  try {
    const r = await call('POST', '/api/auth/register', { name: 'Prod Student', email: `prod_${rnd}@test.local`, password: 'OldPass123', phone: '01012345678', stage: 'sec_1', deviceId: 'dev-prod' })
    assert.ok(r.status === 201 || r.status === 503)
    assert.equal(r.json?.code, undefined)
  } finally { process.env.NODE_ENV = 'development' }
})

test('markup in names / phones / device ids is rejected at registration', async () => {
  const base = { email: `xss_${rnd}@test.local`, password: 'OldPass123', phone: '01012345678', stage: 'sec_1', deviceId: 'dev-x' }
  assert.equal((await call('POST', '/api/auth/register', { ...base, name: '<img src=x onerror=alert(1)>' })).status, 400)
  assert.equal((await call('POST', '/api/auth/register', { ...base, name: 'Fine', phone: '<b>0100</b>' })).status, 400)
  assert.equal((await call('POST', '/api/auth/login', { email: 'a@b.co', password: 'x', deviceId: '"><script>' })).status, 400)
})

test('oversized request bodies are rejected before they are buffered', async () => {
  const big = JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(3 * 1024 * 1024), deviceId: 'd' })
  const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(big.length) }, body: big })
  assert.equal(res.status, 413)
})

test('exams: a failed attempt reveals no answer key, retries are throttled, passing reveals the review', async () => {
  const s = await mkStudent('exam'); await subscribe(s.id)
  const mk = (id: string, c: string) => ({ id, text: 'Q' + id, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }], correct: c, pts: 1 })
  const ex = await call('POST', '/api/exams/admin/create', { title: 'E2E', stage: 'sec_1', timeMin: 30, questions: [mk('q1', 'b'), mk('q2', 'c'), mk('q3', 'a')] }, adminTok)
  assert.equal(ex.status, 201, JSON.stringify(ex.json)); const examId = ex.json.id
  assert.equal(JSON.stringify((await call('GET', `/api/exams/${examId}`, undefined, s.token)).json).includes('"correct"'), false)

  const s1 = await call('POST', `/api/exams/${examId}/start`, undefined, s.token)
  const blank = await call('POST', `/api/exams/${examId}/submit`, { answers: {}, sessionId: s1.json.sessionId }, s.token)
  assert.equal(blank.status, 201); assert.equal(blank.json.passed, false)
  assert.deepEqual(blank.json.feedback, [], 'no answer key for a failed attempt')
  assert.equal(JSON.stringify(blank.json).includes('"correct"'), false)

  const again = await call('POST', `/api/exams/${examId}/start`, undefined, s.token)
  assert.equal(again.status, 429, 'cooldown after a failed attempt'); assert.ok(again.json.retryAfterSecs > 0)

  await sql('UPDATE exam_attempts SET taken_at = DATE_SUB(taken_at, INTERVAL 10 MINUTE)')
  const s2 = await call('POST', `/api/exams/${examId}/start`, undefined, s.token)
  assert.equal(s2.status, 201)
  const pass = await call('POST', `/api/exams/${examId}/submit`, { answers: { q1: 'b', q2: 'c', q3: 'a' }, sessionId: s2.json.sessionId }, s.token)
  assert.equal(pass.json.passed, true); assert.equal(pass.json.feedback.length, 3, 'review is shown after passing')
})

test('teacher exam-results endpoint is reachable (was shadowed by /admin/:id and always 404)', async () => {
  const r = await call('GET', '/api/exams/admin/results', undefined, adminTok)
  assert.equal(r.status, 200, JSON.stringify(r.json))
})

test('ranking needs an active subscription', async () => {
  const [ex] = await sql('SELECT id FROM exams LIMIT 1')
  const free = await mkStudent('rank')
  assert.equal((await call('GET', `/api/exams/ranking/${ex.id}`, undefined, free.token)).status, 403)
})

test('RBAC: delegated staff cannot take over or strip the main admin, nor delete staff', async () => {
  const resetter = await mkStaff('resetter', ['students.reset_password', 'students.delete'])
  const manager = await mkStaff('manager', ['staff.permissions.manage'])
  const victim = await mkStudent('victim')

  assert.equal((await call('POST', `/api/admin/users/${adminId}/reset-pass`, { newPassword: 'Hijacked-12345' }, resetter.token)).status, 403)
  assert.equal((await login(ADMIN.email, ADMIN.password, 'admin-dev')).status, 200, 'main admin password untouched')
  assert.equal((await call('POST', `/api/admin/users/${manager.id}/reset-pass`, { newPassword: 'Hijacked-12345' }, resetter.token)).status, 403)
  assert.equal((await call('DELETE', `/api/admin/users/${manager.id}`, undefined, resetter.token)).status, 403)
  assert.equal((await call('POST', `/api/admin/users/${victim.id}/reset-pass`, { newPassword: 'Short1' }, resetter.token)).status, 400, 'min 8 chars')
  assert.equal((await call('POST', `/api/admin/users/${victim.id}/reset-pass`, { newPassword: 'Longer-Pass-1' }, resetter.token)).status, 200, 'students are still manageable')

  assert.equal((await call('PUT', `/api/admin/staff/${adminId}/permissions`, { permissions: [] }, manager.token)).status, 403)
  assert.equal((await call('PUT', `/api/admin/staff/${resetter.id}/permissions`, { permissions: ['*'] }, manager.token)).status, 403)
  assert.equal((await call('PUT', `/api/admin/staff/${resetter.id}/permissions`, { permissions: ['payments.review'] }, manager.token)).status, 403, 'cannot grant what it does not hold')
  assert.equal((await call('PUT', `/api/admin/staff/${resetter.id}/permissions`, { permissions: ['staff.permissions.manage'] }, manager.token)).status, 200, 'can grant what it holds')

  assert.equal((await call('PUT', `/api/admin/staff/${manager.id}/permissions`, { permissions: [] }, adminTok)).status, 200, 'main admin can still manage staff')
  assert.equal((await call('DELETE', `/api/admin/users/${manager.id}`, undefined, adminTok)).status, 403, 'staff accounts are not deletable from the students endpoint')
})

test('the last main admin cannot be demoted', async () => {
  const other = await mkStaff('other-super', [])           // empty list = profile without wildcard
  await sql('DELETE FROM staff_user_permissions WHERE user_id=?', [other.id]) // legacy full-access admin
  const strip = await call('PUT', `/api/admin/staff/${other.id}/permissions`, { permissions: ['reports.view'] }, adminTok)
  assert.equal(strip.status, 200, 'another main admin exists (the seeded one), so this is allowed')
  const strip2 = await call('PUT', `/api/admin/staff/${adminId}/permissions`, { permissions: ['reports.view'] }, other.token)
  assert.equal(strip2.status, 403, 'a delegated staff member can never touch the main admin')
})

test('deleting a student removes their learning data in one transaction', async () => {
  const s = await mkStudent('del'); await subscribe(s.id)
  await sql("INSERT INTO questions (id,user_id,text,status) VALUES (?,?,'q','pending')", [uuid(), s.id])
  assert.equal((await call('DELETE', `/api/admin/users/${s.id}`, undefined, adminTok)).status, 200)
  for (const [table, col] of [['users', 'id'], ['devices', 'user_id'], ['questions', 'user_id']] as const) {
    assert.equal(Number((await sql(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col}=?`, [s.id]))[0].n), 0, table)
  }
  assert.equal(Number((await sql('SELECT COUNT(*) AS n FROM subscriptions WHERE user_id=?', [s.id]))[0].n), 1, 'financial records are kept')
})

test('admin student list marks subscribed students with one query (no N+1)', async () => {
  const s = await mkStudent('paid'); await subscribe(s.id)
  const r = await call('GET', '/api/admin/users?limit=100', undefined, adminTok)
  assert.equal(r.status, 200)
  assert.equal((r.json.users as any[]).find((u) => u.id === s.id)?.isPaid, true)
})

test('Q&A: pending-question cap, and HTML disguised as an image is refused before any upload', async () => {
  const s = await mkStudent('qa')
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/qa/ask', { text: 'سؤال ' + i }, s.token)).status, 201)
  assert.equal((await call('POST', '/api/qa/ask', { text: 'one too many' }, s.token)).status, 429)
  await sql("UPDATE questions SET status='answered' WHERE user_id=?", [s.id])
  const fd = new FormData()
  fd.set('text', 'with file')
  fd.set('image', new File(['<html><script>alert(1)</script></html>'], 'evil.png', { type: 'image/png' }))
  const bad = await app.request('/api/qa/ask', { method: 'POST', headers: { authorization: `Bearer ${s.token}` }, body: fd })
  assert.equal(bad.status, 400)
})

test('Q&A notifications to teachers are throttled (a student cannot bury real alerts)', async () => {
  const [{ n }] = await sql("SELECT COUNT(*) AS n FROM notifications WHERE title='سؤال جديد من طالب' AND user_id=?", [adminId])
  assert.ok(Number(n) <= 2, `got ${n} notifications for 6 accepted questions`)
})

test('change-password refuses a wrong current password and locks after repeated guesses', async () => {
  const s = await mkStudent('chg')
  for (let i = 0; i < 10; i++) assert.equal((await call('POST', '/api/auth/change-password', { oldPassword: 'nope' + i, newPassword: 'Another-Pass-1' }, s.token)).status, 400)
  assert.equal((await call('POST', '/api/auth/change-password', { oldPassword: 'OldPass123', newPassword: 'Another-Pass-1' }, s.token)).status, 429)
})

test('GET /api/admin/users/:id works (used to be HTTP 500 because of the devices/payments relations)', async () => {
  const s = await mkStudent('detail')
  const r = await call('GET', `/api/admin/users/${s.id}`, undefined, adminTok)
  assert.equal(r.status, 200, JSON.stringify(r.json))
  assert.ok(Array.isArray(r.json.devices) || Array.isArray(r.json.user?.devices))
  const text = JSON.stringify(r.json)
  for (const secret of ['"password"', 'loginFailedAttempts', 'passwordResetCode', 'verifyCode"']) assert.equal(text.includes(secret), false, secret + ' must not be returned')
})

test('Arabic text and emoji (4-byte UTF-8) survive a round trip', async () => {
  const s = await mkStudent('emoji')
  const text = 'ما هو ناتج ٣×٤؟ 😅🔥 شكراً يا مستر ❤️'
  const q = await call('POST', '/api/qa/ask', { text }, s.token)
  assert.equal(q.status, 201, JSON.stringify(q.json))
  const [row] = await sql('SELECT text FROM questions WHERE id=?', [q.json.id])
  assert.equal(row.text, text)
})

test('exam attempts: 10 failed attempts lock the student out, only a teacher can re-open (passes are kept)', async () => {
  const s = await mkStudent('limit'); await subscribe(s.id)
  const mk = (id: string, c: string) => ({ id, text: 'Q' + id, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], correct: c, pts: 1 })
  const ex = await call('POST', '/api/exams/admin/create', { title: 'Limit', stage: 'sec_1', timeMin: 30, questions: [mk('q1', 'a'), mk('q2', 'b')] }, adminTok)
  const examId = ex.json.id

  for (let i = 1; i <= 10; i++) {
    await sql('UPDATE exam_attempts SET taken_at = DATE_SUB(taken_at, INTERVAL 10 MINUTE)') // skip the 5-minute wait
    const st = await call('POST', `/api/exams/${examId}/start`, undefined, s.token)
    assert.equal(st.status, 201, `attempt ${i} must be allowed: ${JSON.stringify(st.json)}`)
    const sub = await call('POST', `/api/exams/${examId}/submit`, { answers: {}, sessionId: st.json.sessionId }, s.token)
    assert.equal(sub.json.passed, false)
  }
  await sql('UPDATE exam_attempts SET taken_at = DATE_SUB(taken_at, INTERVAL 10 MINUTE)')
  const blocked = await call('POST', `/api/exams/${examId}/start`, undefined, s.token)
  assert.equal(blocked.status, 403, 'the 11th attempt is refused')

  assert.equal((await call('POST', `/api/exams/admin/${examId}/reset-attempts/${s.id}`, {}, s.token)).status, 403, 'a student cannot re-open their own exam')
  const reset = await call('POST', `/api/exams/admin/${examId}/reset-attempts/${s.id}`, {}, adminTok)
  assert.equal(reset.status, 200); assert.equal(reset.json.removedFailedAttempts, 10)
  assert.equal((await call('POST', `/api/exams/${examId}/start`, undefined, s.token)).status, 201, 'allowed again after the teacher re-opens it')
  const [{ n }] = await sql("SELECT COUNT(*) AS n FROM admin_audit_logs WHERE action='exam.attempts_reset'")
  assert.equal(Number(n), 1, 'the re-open is audited')
})
