import { drizzle } from 'drizzle-orm/mysql2'
import { sql } from 'drizzle-orm'
import mysql from 'mysql2/promise'
import * as schema from './schema.js'
import 'dotenv/config'

// Connection pool — أحسن من single connection للـ production
const pool = mysql.createPool({
  host:               process.env.DB_HOST!,
  port:               Number(process.env.DB_PORT) || 3306,
  user:               process.env.DB_USER!,
  password:           process.env.DB_PASS!,
  database:           process.env.DB_NAME!,
  waitForConnections: true,
  connectionLimit:    20,
  queueLimit:         0,
  enableKeepAlive:    true,
  keepAliveInitialDelay: 0,
  charset:            'utf8mb4', // Arabic + emoji (4-byte characters)
})

export const db = drizzle(pool, { schema, mode: 'default' })

/** Closes the pool (graceful shutdown / tests). */
export async function closeDatabase() {
  await pool.end()
}

// Lightweight readiness probe. Does not terminate the process on transient failures.
export async function checkDatabaseReady() {
  try {
    await db.execute(sql`SELECT 1 AS ready`)
    return true
  } catch {
    return false
  }
}

// Test connection on startup
export async function testConnection() {
  try {
    const conn = await pool.getConnection()
    conn.release()
    console.log('✅ MySQL connected successfully')
  } catch (err) {
    console.error('❌ MySQL connection failed:', err)
    process.exit(1)
  }
}
