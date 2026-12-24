import type Database from 'better-sqlite3'
import { commissionPii } from './commission-pii'
import type { ProtectedCommissionFields } from './commission-pii'

export const PII_MIGRATION = 1798070402000

// Temporary SQL functions are available only on the one-shot migration connection.
// Drizzle executes the copy and plaintext comparison in its existing transaction.
export function preparePiiMigration(sqlite: Database.Database) {
  const pii = commissionPii()
  sqlite.pragma('secure_delete = ON')
  sqlite.pragma('temp_store = MEMORY')
  sqlite.function('pii_verifier', () => pii.verifier)
  sqlite.function('pii_seal', pii.seal)
  sqlite.function('pii_open', pii.open)
  sqlite.function('pii_index', pii.index)
}

export function assertCommissionKeys(sqlite: Database.Database, allowCleanup = false) {
  const state = sqlite.prepare('SELECT verifier, cleanup_pending FROM commission_key_state WHERE id = 1').get() as
    { verifier: string, cleanup_pending: number } | undefined
  if (!state || state.verifier !== commissionPii().verifier) {
    throw new Error('Commission keys do not match this database.')
  }
  if (!allowCleanup && state.cleanup_pending !== 0) throw new Error('Commission migration cleanup incomplete. Rerun migrate.')
  return state.cleanup_pending !== 0
}

export function verifyCommissionData(sqlite: Database.Database) {
  const pii = commissionPii()
  const rows = sqlite.prepare(`SELECT id, phone_cipher, phone_index, qq_cipher, qq_index, height_cipher,
    weight_cipher, note_cipher, contact_cipher FROM commission_submissions`).iterate()
  for (const row of rows as Iterable<ProtectedCommissionFields & { id: string }>) pii.reveal(row.id, row)
}

export function finishPiiMigration(sqlite: Database.Database) {
  if (!assertCommissionKeys(sqlite, true)) return
  // VACUUM cannot run inside the migration transaction. A crash leaves this resumable
  // marker set and prevents both serving requests and restoring an unfinished copy.
  verifyCommissionData(sqlite)
  sqlite.exec('VACUUM')
  if (sqlite.pragma('wal_checkpoint(TRUNCATE)', { simple: true }) !== 0
    || sqlite.pragma('integrity_check', { simple: true }) !== 'ok'
    || (sqlite.pragma('foreign_key_check') as unknown[]).length) {
    throw new Error('Commission migration cleanup failed. Stop other clients and rerun migrate.')
  }
  sqlite.prepare('UPDATE commission_key_state SET cleanup_pending = 0 WHERE id = 1').run()
}
