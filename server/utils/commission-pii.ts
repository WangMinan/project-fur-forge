import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

export interface CommissionPrivateFields {
  phoneNumber: string | null
  qq: string | null
  heightCm: number | null
  weightKgTenths: number | null
  otherContact: string | null
  internalNote: string | null
}

type Field = keyof CommissionPrivateFields
type IndexKind = 'phone' | 'qq' | 'request'
const failure = () => new Error('Commission data authentication failed.')

function readKey(value: string | undefined) {
  const bytes = Buffer.from(value ?? '', 'base64')
  if (bytes.length !== 32 || bytes.toString('base64') !== value || value === process.env.SESSION_SECRET) {
    throw new Error('Invalid commission key configuration.')
  }
  return bytes
}

// Read only on the server after .env has loaded. No defaults or Nuxt runtimeConfig serialization.
export function commissionPii() {
  const encryption = readKey(process.env.PII_ENCRYPTION_KEY)
  const lookup = readKey(process.env.PII_INDEX_KEY)
  const version = process.env.PII_KEY_VERSION
  if (!version || !/^[1-9]\d{0,8}$/u.test(version) || encryption.equals(lookup)) {
    throw new Error('Invalid commission key configuration.')
  }

  function index(kind: IndexKind, value: string | null) {
    if (value === null) return null
    const canonical = kind === 'phone' ? '+86' + value : value
    return createHmac('sha256', lookup).update(kind + ':' + canonical).digest('hex')
  }

  function aad(id: string, field: Field) {
    return Buffer.from(JSON.stringify(['commission_submissions', version, id, field]))
  }

  function seal(id: string, field: Field, value: string | number | null) {
    if (value === null) return null
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', encryption, iv, { authTagLength: 16 })
    cipher.setAAD(aad(id, field))
    const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
    return 'v' + version + ':' + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
  }

  function open<K extends Field>(id: string, field: K, envelope: string | null): CommissionPrivateFields[K] {
    if (envelope === null) return null
    try {
      const prefix = 'v' + version + ':'
      const bytes = Buffer.from(envelope.slice(prefix.length), 'base64')
      if (bytes.length <= 28 || prefix + bytes.toString('base64') !== envelope) throw failure()
      const decipher = createDecipheriv('aes-256-gcm', encryption, bytes.subarray(0, 12), { authTagLength: 16 })
      decipher.setAAD(aad(id, field))
      decipher.setAuthTag(bytes.subarray(12, 28))
      const value: unknown = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString())
      if (field === 'heightCm' || field === 'weightKgTenths' ? !Number.isSafeInteger(value) : typeof value !== 'string') throw failure()
      return value as CommissionPrivateFields[K]
    }
    catch { throw failure() }
  }

  function protect(id: string, fields: CommissionPrivateFields) {
    return {
      phone_cipher: seal(id, 'phoneNumber', fields.phoneNumber),
      phone_index: index('phone', fields.phoneNumber),
      qq_cipher: seal(id, 'qq', fields.qq),
      qq_index: index('qq', fields.qq),
      height_cipher: seal(id, 'heightCm', fields.heightCm),
      weight_cipher: seal(id, 'weightKgTenths', fields.weightKgTenths),
      contact_cipher: seal(id, 'otherContact', fields.otherContact),
      note_cipher: seal(id, 'internalNote', fields.internalNote),
    }
  }

  function reveal(id: string, row: ProtectedCommissionFields): CommissionPrivateFields {
    const phoneNumber = open(id, 'phoneNumber', row.phone_cipher)
    const qq = open(id, 'qq', row.qq_cipher)
    if (row.phone_index !== index('phone', phoneNumber) || row.qq_index !== index('qq', qq)) throw failure()
    return {
      phoneNumber, qq,
      heightCm: open(id, 'heightCm', row.height_cipher),
      weightKgTenths: open(id, 'weightKgTenths', row.weight_cipher),
      otherContact: open(id, 'otherContact', row.contact_cipher),
      internalNote: open(id, 'internalNote', row.note_cipher),
    }
  }

  // Bind both keys and the version even for a database with no commissions yet.
  const verifier = createHmac('sha256', lookup)
    .update('commission-key-check:v' + version + ':').update(encryption).digest('hex')
  return { protect, reveal, seal, open, index, verifier }
}

export type ProtectedCommissionFields = ReturnType<ReturnType<typeof commissionPii>['protect']>
