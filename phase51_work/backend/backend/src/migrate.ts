import 'dotenv/config'
import { createPool } from 'mysql2/promise'
import { drizzle } from 'drizzle-orm/mysql2'
import { migrate } from 'drizzle-orm/mysql2/migrator'

/**
 * Applies every pending SQL file in ./db-migrations and records it in __drizzle_migrations,
 * so running it twice (or after an upgrade) only applies what is new. It builds a COMPLETE
 * database on an empty server - no other SQL needs to be run by hand.
 */
async function main() {
  const required = ['DB_HOST', 'DB_USER', 'DB_PASS', 'DB_NAME']
  const missing = required.filter((name) => !process.env[name])
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`)

  const pool = createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    connectionLimit: 1,
    charset: 'utf8mb4',
  })
  try {
    await migrate(drizzle(pool), { migrationsFolder: process.env.MIGRATIONS_DIR || './db-migrations' })
    console.log('migrations_applied')
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error('migration_failed:', error instanceof Error ? error.message : error)
  process.exit(1)
})
