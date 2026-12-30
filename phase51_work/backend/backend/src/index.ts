import 'dotenv/config'
import { serve } from '@hono/node-server'
import { db, testConnection } from './db/index.js'
import { users, config } from './db/schema.js'
import { eq } from 'drizzle-orm'
import { hashPassword, uuid } from './lib/auth.js'
import { writeLog } from './lib/observability.js'
import app from './app.js'
import { validateEnvironment } from './lib/startupChecks.js'

async function seedAdmin() {
  // Login canonicalises e-mails to lower case, so the seeded account must be stored the same way.
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase()
  const adminPass = process.env.ADMIN_PASS
  if (!adminEmail || !adminPass) return

  const existing = await db.query.users.findFirst({ where: eq(users.email, adminEmail) })
  if (!existing) {
    const hash = await hashPassword(adminPass)
    await db.insert(users).values({
      id: uuid(), name: 'المستر', email: adminEmail, password: hash,
      stage: 'sec_1', verified: true, role: 'admin',
    })
    writeLog('info', 'admin_seeded', {})
  }

  const defaults = [
    { key: 'monthly_price', value: '150' },
    { key: 'platform_name', value: 'المبدع في الرياضيات' },
    { key: 'vodafone_number', value: '01000000000' },
  ]
  for (const item of defaults) {
    await db.insert(config).values(item).onDuplicateKeyUpdate({ set: { key: item.key } })
  }
  const payNumber = await db.query.config.findFirst({ where: eq(config.key, 'vodafone_number') })
  if (payNumber?.value === '01000000000') {
    writeLog('warn', 'default_payment_number_in_use', { hint: 'Set the real payment number from the teacher dashboard before launch' })
  }
}

const PORT = Number(process.env.PORT) || 3000
async function main() {
  const problems = validateEnvironment()
  if (problems.length) throw new Error('Invalid configuration:\n - ' + problems.join('\n - '))
  await testConnection()
  await seedAdmin()
  serve({ fetch: app.fetch, port: PORT }, () => {
    writeLog('info', 'server_started', { port: PORT, environment: process.env.NODE_ENV || 'development' })
  })
}

main().catch(err => {
  writeLog('error', 'startup_failed', { message: err instanceof Error ? err.message : 'Unknown startup error' })
  process.exit(1)
})
