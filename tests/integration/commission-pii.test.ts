import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { commissionPii } from '../../server/utils/commission-pii'
import { assertDatabaseMigrated, backupDatabase, migrateDatabase, openDatabase, restoreDatabase } from '../../server/utils/database'
import { findCommissionSubmission, hasPendingCommissionForQq } from '../../server/utils/repository/commission-repository'
import { matchingCommissions } from '../../server/utils/repository/manual-commission'
import { evaluateReadiness } from '../../server/utils/service/readiness'
import { redactLogText, redactLogValue } from '../../server/utils/safe-log'
import { migrationsThrough } from '../helpers/migrations'

let directory: string
let file: string
const id = randomUUID()
const secret = {
  phoneNumber: '19900000966', qq: '8700660099', heightCm: 176, weightKgTenths: 653,
  otherContact: 'synthetic-private-0066@example.invalid', internalNote: '仅供自动化核对的私密备注-0066',
}
beforeEach(() => {
  directory = mkdtempSync(resolve(tmpdir(), 'fur-pii-'))
  file = resolve(directory, 'sample.db')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(directory, { recursive: true, force: true })
})

async function legacy() {
  await migrateDatabase(file, { migrationsFolder: migrationsThrough(file, '0065_pending_commission_qq') })
  const { sqlite } = openDatabase(file)
  try {
    sqlite.exec("INSERT INTO users (id,username,password_hash,password_changed_at,created_at,updated_at) VALUES ('fixture','fixture','hash',1,1,1)")
    sqlite.prepare(`INSERT INTO commission_submissions (
      id, receipt_code, nickname, origin, channel, created_by, phone_number, qq, height_cm,
      weight_kg_tenths, other_contact, internal_note, created_at, updated_at
    ) VALUES (?, 'DD-TEST0066', '虚构加密样例', 'manual', 'qq', 'fixture', ?, ?, ?, ?, ?, ?, 1, 1)`)
      .run(id, secret.phoneNumber, secret.qq, secret.heightCm, secret.weightKgTenths, secret.otherContact, secret.internalNote)
  }
  finally { sqlite.close() }
}

describe('commission privacy at rest', () => {
  it('uses independent keys, randomized authenticated fields and domain-separated exact lookup', () => {
    const pii = commissionPii()
    const first = pii.protect(id, secret)
    const next = pii.protect(id, secret)
    expect(first.qq_cipher).not.toEqual(next.qq_cipher)
    expect(first.qq_index).toEqual(next.qq_index)
    expect(pii.index('phone', secret.phoneNumber)).not.toEqual(pii.index('qq', secret.phoneNumber))
    expect(pii.reveal(id, first)).toEqual(secret)
    expect(() => pii.reveal(randomUUID(), first)).toThrow('authentication')
    expect(() => pii.reveal(id, { ...first, height_cipher: first.weight_cipher })).toThrow('authentication')
    expect(() => pii.reveal(id, { ...first, qq_index: first.phone_index })).toThrow('authentication')
    const bytes = Buffer.from(first.note_cipher!.slice(3), 'base64')
    bytes[12] = bytes[12]! ^ 1
    expect(() => pii.reveal(id, { ...first, note_cipher: 'v1:' + bytes.toString('base64') })).toThrow('authentication')
    for (const value of [undefined, '', 'not-base64', process.env.PII_INDEX_KEY]) {
      vi.stubEnv('PII_ENCRYPTION_KEY', value)
      expect(commissionPii).toThrow('configuration')
    }
    expect(redactLogText('PII_INDEX_KEY=fake-key')).not.toContain('fake-key')
    expect(JSON.stringify(redactLogValue(secret))).not.toContain(secret.qq)
  })

  it('migrates in place, scrubs active pages, preserves lookup and restores encrypted backups', async () => {
    await legacy()
    const result = await migrateDatabase(file)
    expect(result.applied).toBe(1)
    expect(readFileSync(result.backupFile!).includes(secret.otherContact)).toBe(true)
    const backup = resolve(directory, 'after.db')
    const restored = resolve(directory, 'restored.db')
    await backupDatabase(file, backup)
    await restoreDatabase(backup, restored)
    for (const name of [file, backup, restored]) {
      for (const suffix of ['', '-wal']) {
        if (!existsSync(name + suffix)) continue
        const data = readFileSync(name + suffix)
        for (const value of [secret.otherContact, secret.internalNote, secret.phoneNumber, secret.qq]) {
          expect(data.includes(value)).toBe(false)
        }
      }
      const { sqlite } = openDatabase(name)
      try {
        expect(findCommissionSubmission(sqlite, id)).toMatchObject(secret)
        expect(hasPendingCommissionForQq(sqlite, secret.qq)).toBe(true)
        expect(matchingCommissions(sqlite, secret.phoneNumber, null)).toMatchObject([{ id, phoneMatch: 1 }])
        expect(sqlite.pragma('foreign_key_check')).toEqual([])
        expect(sqlite.pragma('integrity_check', { simple: true })).toBe('ok')
      }
      finally { sqlite.close() }
    }
    expect((await migrateDatabase(file)).applied).toBe(0)
  })

  it('rejects missing, swapped or changed keys even with an empty table and blocks restoration', async () => {
    await migrateDatabase(file)
    const backup = resolve(directory, 'backup.db')
    await backupDatabase(file, backup)
    for (const name of ['PII_ENCRYPTION_KEY', 'PII_INDEX_KEY', 'PII_KEY_VERSION']) {
      for (const value of [undefined, name === 'PII_KEY_VERSION' ? '2' : randomBytes(32).toString('base64')]) {
        vi.stubEnv(name, value)
        expect(evaluateReadiness({ databaseFile: file }).ready).toBe(false)
        expect(() => assertDatabaseMigrated(file)).toThrow()
        await expect(migrateDatabase(file)).rejects.toThrow()
        await expect(restoreDatabase(backup, resolve(directory, 'invalid.db'))).rejects.toThrow()
        vi.unstubAllEnvs()
      }
    }
    expect(evaluateReadiness({ databaseFile: file }).ready).toBe(true)
  })

  it('rolls back the table change on an invalid foreign key and can resume cleanup without re-encrypting', async () => {
    await legacy()
    const old = openDatabase(file).sqlite
    old.pragma('foreign_keys = OFF')
    old.exec("UPDATE commission_submissions SET created_by = 'missing'")
    old.close()
    await expect(migrateDatabase(file)).rejects.toThrow()
    const failed = openDatabase(file).sqlite
    try {
      expect(failed.prepare('SELECT qq FROM commission_submissions').pluck().get()).toBe(secret.qq)
      expect(failed.prepare("SELECT 1 FROM sqlite_schema WHERE name='commission_key_state'").get()).toBeUndefined()
      failed.exec("UPDATE commission_submissions SET created_by = 'fixture'")
    }
    finally { failed.close() }
    await migrateDatabase(file)
    const db = openDatabase(file).sqlite
    const ciphertext = db.prepare('SELECT qq_cipher FROM commission_submissions').pluck().get()
    db.exec('UPDATE commission_key_state SET cleanup_pending = 1')
    db.close()
    expect(evaluateReadiness({ databaseFile: file }).ready).toBe(false)
    expect((await migrateDatabase(file)).applied).toBe(0)
    expect(evaluateReadiness({ databaseFile: file }).ready).toBe(true)
    const ready = openDatabase(file).sqlite
    try { expect(ready.prepare('SELECT qq_cipher FROM commission_submissions').pluck().get()).toBe(ciphertext) }
    finally { ready.close() }
  })
})
