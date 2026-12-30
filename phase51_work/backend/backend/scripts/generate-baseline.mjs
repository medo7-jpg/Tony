import { rm, readdir, stat } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const migrationsDir = join(process.cwd(), 'db-migrations')
const cli = join(process.cwd(), 'node_modules', 'drizzle-kit', 'bin.cjs')

// Regenerate the initial migration from the authoritative Drizzle schema.
// Existing metadata is removed deliberately: the repository's old journal
// referenced a baseline SQL file that was never committed.
await rm(migrationsDir, { recursive: true, force: true })
const result = spawnSync(process.execPath, [cli, 'generate', '--config', 'drizzle.baseline.config.ts'], {
  stdio: 'inherit',
  env: process.env,
})
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)

const entries = await readdir(migrationsDir)
const sqlFiles = []
for (const entry of entries) {
  if (entry.endsWith('.sql') && (await stat(join(migrationsDir, entry))).isFile()) sqlFiles.push(entry)
}
if (sqlFiles.length === 0) throw new Error('Drizzle did not generate any baseline SQL migration')
console.log('baseline_migrations_generated:', sqlFiles.join(', '))
