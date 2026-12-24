import { execFileSync } from 'node:child_process'
import Database from 'better-sqlite3'

export function openFixtureDatabase(databaseFile: string) {
  const sqlite = new Database(databaseFile)
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('busy_timeout = 5000')
  sqlite.pragma('synchronous = FULL')
  return sqlite
}

// Use the real migration entrypoint, including the encrypted table conversion.
export function migrateFixtureDatabase(databaseFile: string) {
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/db-migrate.ts'], {
    env: {
      ...process.env, APP_ENV: 'test', DATABASE_FILE: databaseFile,
      PUBLIC_BASE_URL: process.env.E2E_PUBLIC_BASE_URL,
      ADMIN_BASE_URL: process.env.E2E_ADMIN_BASE_URL,
      MEDIA_BASE_URL: 'https://media.test.invalid',
      OSS_UPLOAD_BASE_URL: 'https://upload.test.invalid',
    },
  })
}
