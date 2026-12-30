import { defineConfig } from 'drizzle-kit'

// Generates SQL migrations from src/db/schema.ts into ./db-migrations.
// Fresh installs and upgrades both use ONLY this folder (see src/migrate.ts).
export default defineConfig({
  schema: './src/db/schema.ts',
  out: './db-migrations',
  dialect: 'mysql',
  dbCredentials: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'albda3',
  },
})
