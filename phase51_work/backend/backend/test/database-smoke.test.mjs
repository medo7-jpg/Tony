import test from 'node:test'
import assert from 'node:assert/strict'

const required = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASS', 'DB_NAME']
const missing = required.filter((key) => !process.env[key])

test('MySQL integration smoke test connects to the configured test database', async (t) => {
  if (missing.length) {
    t.skip(`Database smoke test requires: ${missing.join(', ')}`)
    return
  }

  // Import only after checking configuration so local runs without a DB can skip cleanly.
  const mysql = await import('mysql2/promise')
  const connection = await mysql.default.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    connectTimeout: 8000,
  })

  try {
    const [rows] = await connection.query('SELECT 1 AS ready, DATABASE() AS database_name')
    assert.equal(rows[0]?.ready, 1)
    assert.equal(rows[0]?.database_name, process.env.DB_NAME)
  } finally {
    await connection.end()
  }
})
