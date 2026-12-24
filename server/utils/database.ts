import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import {
  dirname,
  extname,
  isAbsolute,
  posix,
  relative,
  resolve,
} from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import type { RuntimeConfig } from './runtime-config'
import { assertCommissionKeys, finishPiiMigration, PII_MIGRATION, preparePiiMigration, verifyCommissionData } from './commission-pii-migration'
import { getRuntimeConfig } from './runtime-config'

export const DATABASE_BUSY_TIMEOUT_MS = 5_000
export const DEVELOPMENT_DATABASE_FILE = '.data/dev.db'
export const PRODUCTION_DATABASE_DIRECTORY = '/app/data'
export const PRODUCTION_DATABASE_FILE = '/app/data/studio.db'
export const DATABASE_MIGRATIONS_FOLDER = resolve(
  process.cwd(),
  'server/database/migrations',
)

const MIGRATION_HASH_COMPATIBILITY: Readonly<Record<string, readonly string[]>> = {
  // 0036 was applied in this form before its publication_operations copy was
  // made column-explicit. A successful run produces the same contract schema,
  // so retain the recorded hash while allowing only that exact historical file.
  '1786809600000:4ccf259f56603f69eb2b7d8f5a20097387b454d4aa84f5a7b30c194317f94684': [
    'ce887498b188937e8ebd57c1dfd06d5e651ea8cc6719741003b22dd6f28ba098',
  ],
}

function migrationHashMatches(
  appliedHash: string,
  expected: { folderMillis: number, hash: string, sql: string[] },
) {
  if (appliedHash === expected.hash) {
    return true
  }

  // Drizzle hashes raw file bytes. Rejoin its lossless split, then compare only
  // uniform LF/CRLF variants so Windows-applied history also validates on Ubuntu.
  // No SQL tokens, whitespace, comments, or recorded hashes are rewritten.
  const lf = expected.sql.join('--> statement-breakpoint').replaceAll('\r\n', '\n')
  const lfHash = createHash('sha256').update(lf).digest('hex')
  const crlfHash = createHash('sha256').update(lf.replaceAll('\n', '\r\n')).digest('hex')
  if (appliedHash === lfHash || appliedHash === crlfHash) {
    return true
  }

  const compatibilityKey = `${expected.folderMillis}:${lfHash}`
  return MIGRATION_HASH_COMPATIBILITY[compatibilityKey]?.includes(appliedHash)
    === true
}

function isInside(parent: string, child: string) {
  const path = relative(parent, child)
  return path !== ''
    && !path.startsWith('..')
    && !isAbsolute(path)
}

export function resolveDatabaseFile(
  config: Pick<RuntimeConfig, 'appEnv' | 'databaseFile'>,
  cwd = process.cwd(),
  temporaryRoot = tmpdir(),
) {
  if (config.databaseFile === ':memory:') {
    throw new Error(
      'Application databases must use a durable file.',
    )
  }

  if (config.appEnv === 'production') {
    const configuredFile = config.databaseFile.replaceAll('\\', '/')
    const databaseFile = posix.normalize(configuredFile)
    if (
      configuredFile !== databaseFile
      || !posix.isAbsolute(databaseFile)
      || posix.dirname(databaseFile) !== PRODUCTION_DATABASE_DIRECTORY
      || posix.extname(databaseFile).toLowerCase() !== '.db'
    ) {
      throw new Error(
        `Production DATABASE_FILE must be a direct .db file inside ${PRODUCTION_DATABASE_DIRECTORY}.`,
      )
    }

    return databaseFile
  }

  const databaseFile = resolve(cwd, config.databaseFile)

  if (config.appEnv === 'development') {
    if (databaseFile !== resolve(cwd, DEVELOPMENT_DATABASE_FILE)) {
      throw new Error(
        `Development DATABASE_FILE must be ${DEVELOPMENT_DATABASE_FILE}.`,
      )
    }

    return databaseFile
  }

  const resolvedTemporaryRoot = resolve(temporaryRoot)

  if (
    !isAbsolute(config.databaseFile)
    || extname(databaseFile).toLowerCase() !== '.db'
    || !isInside(resolvedTemporaryRoot, databaseFile)
  ) {
    throw new Error(
      'Test DATABASE_FILE must be an absolute .db path inside the system temporary directory.',
    )
  }

  return databaseFile
}

export function readSqlitePragmas(sqlite: Database.Database) {
  return {
    busyTimeout: sqlite.pragma('busy_timeout', { simple: true }) as number,
    foreignKeys: sqlite.pragma('foreign_keys', { simple: true }) as number,
    journalMode: sqlite.pragma('journal_mode', { simple: true }) as string,
    synchronous: sqlite.pragma('synchronous', { simple: true }) as number,
  }
}

function configureSqlite(sqlite: Database.Database) {
  sqlite.pragma('journal_mode = WAL')
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma(`busy_timeout = ${DATABASE_BUSY_TIMEOUT_MS}`)
  sqlite.pragma('synchronous = FULL')

  const pragmas = readSqlitePragmas(sqlite)

  if (
    pragmas.journalMode.toLowerCase() !== 'wal'
    || pragmas.foreignKeys !== 1
    || pragmas.busyTimeout !== DATABASE_BUSY_TIMEOUT_MS
    || pragmas.synchronous !== 2
  ) {
    throw new Error(
      'SQLite PRAGMA verification failed.',
    )
  }
}

export function openDatabase(databaseFile: string) {
  mkdirSync(dirname(databaseFile), { recursive: true })
  const sqlite = new Database(databaseFile)

  try {
    configureSqlite(sqlite)
  }
  catch (error) {
    sqlite.close()
    throw error
  }

  return {
    databaseFile,
    orm: drizzle(sqlite),
    sqlite,
  }
}

export type DatabaseHandle = ReturnType<typeof openDatabase>

export function migrationState(
  sqlite: Database.Database,
  migrationsFolder: string,
) {
  const migrations = readMigrationFiles({ migrationsFolder })
  const tableExists = sqlite.prepare(`
    SELECT 1
    FROM sqlite_master
    WHERE type = 'table' AND name = '__drizzle_migrations'
  `).pluck().get() === 1
  const applied = tableExists
    ? sqlite.prepare(`
        SELECT created_at AS createdAt, hash
        FROM __drizzle_migrations
        ORDER BY created_at, id
      `).all() as { createdAt: number, hash: string }[]
    : []
  const historyMatches = applied.every((migration, index) => {
    const expected = migrations[index]
    return expected !== undefined
      && migration.createdAt === expected.folderMillis
      && migrationHashMatches(migration.hash, expected)
  })

  return {
    applied,
    complete: historyMatches && applied.length === migrations.length,
    historyMatches,
    migrations,
    pending: migrations.slice(applied.length),
  }
}

function assertRestorableDatabase(
  sqlite: Database.Database,
  label: string,
  migrationsFolder: string,
) {
  if (sqlite.pragma('integrity_check', { simple: true }) !== 'ok') {
    throw new Error(`${label} integrity check failed.`)
  }
  if ((sqlite.pragma('foreign_key_check') as unknown[]).length > 0) {
    throw new Error(`${label} has foreign key violations.`)
  }

  const state = migrationState(sqlite, migrationsFolder)
  if (!state.complete) {
    throw new Error(`${label} does not match the current migrations.`)
  }
  if (state.applied.some(entry => entry.createdAt === PII_MIGRATION)) {
    assertCommissionKeys(sqlite)
    verifyCommissionData(sqlite)
  }
}

export function assertDatabaseMigrated(databaseFile: string) {
  if (!existsSync(databaseFile) || statSync(databaseFile).size === 0) {
    throw new Error(
      'Database is missing; run pnpm db:migrate first.',
    )
  }

  const sqlite = new Database(databaseFile, {
    fileMustExist: true,
    readonly: true,
  })

  try {
    const state = migrationState(
      sqlite,
      DATABASE_MIGRATIONS_FOLDER,
    )

    if (!state.historyMatches) {
      throw new Error('Database migration history does not match current files.')
    }
    if (state.pending.length > 0) {
      throw new Error(
        `Database has ${state.pending.length} pending migration(s); run pnpm db:migrate first.`,
      )
    }
    assertCommissionKeys(sqlite)
  }
  finally {
    sqlite.close()
  }
}

function backupName(databaseFile: string, now: Date) {
  const stamp = now.toISOString().replaceAll(/[:.]/g, '-')
  return resolve(
    dirname(databaseFile),
    'backups',
    `pre-migrate-${stamp}.db`,
  )
}

async function backupOpenDatabase(
  sqlite: Database.Database,
  outputFile: string,
) {
  mkdirSync(dirname(outputFile), { recursive: true })

  if (existsSync(outputFile)) {
    throw new Error('Backup destination already exists.')
  }

  await sqlite.backup(outputFile)
  const backup = new Database(outputFile, { readonly: true })

  try {
    const integrity = backup.pragma('integrity_check', {
      simple: true,
    })

    if (integrity !== 'ok') {
      throw new Error('Backup integrity check failed.')
    }
  }
  finally {
    backup.close()
  }

  return outputFile
}

export async function backupDatabase(
  databaseFile: string,
  outputFile: string,
) {
  const sourceFile = resolve(databaseFile)
  const destinationFile = resolve(outputFile)

  if (sourceFile === destinationFile) {
    throw new Error('Backup destination must differ from the source database.')
  }

  if (!existsSync(sourceFile) || statSync(sourceFile).size === 0) {
    throw new Error('Backup source database does not exist or is empty.')
  }

  const database = openDatabase(sourceFile)

  try {
    return await backupOpenDatabase(database.sqlite, destinationFile)
  }
  finally {
    database.sqlite.close()
  }
}

export async function restoreDatabase(
  backupFile: string,
  outputFile: string,
  options: {
    activeDatabaseFile?: string
    migrationsFolder?: string
  } = {},
) {
  const sourceFile = resolve(backupFile)
  const destinationFile = resolve(outputFile)
  const activeDatabaseFile = options.activeDatabaseFile
    ? resolve(options.activeDatabaseFile)
    : undefined
  const migrationsFolder = options.migrationsFolder
    ?? DATABASE_MIGRATIONS_FOLDER

  if (sourceFile === destinationFile) {
    throw new Error('Restore destination must differ from the backup file.')
  }
  if (destinationFile === activeDatabaseFile) {
    throw new Error('Restore destination must not be the active database.')
  }
  if (existsSync(destinationFile)) {
    throw new Error('Restore destination already exists.')
  }
  if (!existsSync(sourceFile) || statSync(sourceFile).size === 0) {
    throw new Error('Restore source database does not exist or is empty.')
  }

  const source = new Database(sourceFile, {
    fileMustExist: true,
    readonly: true,
  })

  try {
    assertRestorableDatabase(source, 'Restore source', migrationsFolder)
    mkdirSync(dirname(destinationFile), { recursive: true })
    await source.backup(destinationFile)
  }
  catch (error) {
    rmSync(destinationFile, { force: true })
    throw error
  }
  finally {
    source.close()
  }

  try {
    const restored = new Database(destinationFile, {
      fileMustExist: true,
      readonly: true,
    })
    try {
      assertRestorableDatabase(restored, 'Restored database', migrationsFolder)
    }
    finally {
      restored.close()
    }
  }
  catch (error) {
    rmSync(destinationFile, { force: true })
    throw error
  }

  return destinationFile
}

export async function migrateDatabase(
  databaseFile: string,
  options: {
    migrationsFolder?: string
    now?: Date
  } = {},
) {
  const migrationsFolder = options.migrationsFolder
    ?? DATABASE_MIGRATIONS_FOLDER
  const existed = existsSync(databaseFile) && statSync(databaseFile).size > 0
  const database = openDatabase(databaseFile)

  try {
    const before = migrationState(database.sqlite, migrationsFolder)
    if (!before.historyMatches) {
      throw new Error('Database migration history does not match current files.')
    }
    const encrypted = before.applied.some(entry => entry.createdAt === PII_MIGRATION)
    const encrypting = before.pending.some(entry => entry.folderMillis === PII_MIGRATION)
    if (encrypted) assertCommissionKeys(database.sqlite, true)
    if (encrypting) preparePiiMigration(database.sqlite)
    const backupFile = existed && before.pending.length > 0
      ? await backupOpenDatabase(
          database.sqlite,
          backupName(databaseFile, options.now ?? new Date()),
        )
      : undefined

    // SQLite ignores PRAGMA foreign_keys changes inside Drizzle's migration
    // transaction. Apply the generated table rebuilds with checks disabled,
    // then validate the completed schema before restoring enforcement.
    database.sqlite.pragma('foreign_keys = OFF')
    try {
      try {
        migrate(database.orm, { migrationsFolder })
      }
      catch (error) {
        const causeMessage = error instanceof Error && error.cause instanceof Error
          ? error.cause.message
          : ''
        const contractBlocker = causeMessage.match(/R3_D_CONTRACT_BLOCKED_[A-Z_]+/u)?.[0]
        if (contractBlocker) {
          throw new Error(contractBlocker, { cause: error })
        }
        throw error
      }

      const foreignKeyViolations = database.sqlite.pragma(
        'foreign_key_check',
      ) as unknown[]
      if (foreignKeyViolations.length > 0) {
        throw new Error('Database migration produced foreign key violations.')
      }
    }
    finally {
      database.sqlite.pragma('foreign_keys = ON')
    }

    if (encrypted || encrypting) finishPiiMigration(database.sqlite)
    return {
      applied: before.pending.length,
      backupFile,
    }
  }
  finally {
    database.sqlite.close()
  }
}

let applicationDatabase: DatabaseHandle | undefined

export function getDatabase() {
  const databaseFile = resolveDatabaseFile(getRuntimeConfig())

  if (
    applicationDatabase
    && applicationDatabase.databaseFile !== databaseFile
  ) {
    throw new Error(
      'Database configuration changed after startup.',
    )
  }

  if (!applicationDatabase) {
    const database = openDatabase(databaseFile)
    try { assertCommissionKeys(database.sqlite) }
    catch (error) {
      database.sqlite.close()
      throw error
    }
    applicationDatabase = database
  }
  return applicationDatabase
}

export function closeDatabase() {
  applicationDatabase?.sqlite.close()
  applicationDatabase = undefined
}
