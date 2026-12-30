import { parseArgs } from 'node:util'
import { getDatabase } from '../server/utils/database'
import { getMediaStorage } from '../server/utils/media-storage'
import { cleanupExpiredCommissionUploads } from '../server/utils/service/commission-management'

export function parseCommissionCleanupArgs(args: string[]) {
  const { values } = parseArgs({
    args: args.filter(argument => argument !== '--'),
    allowNegative: true,
    options: {
      'dry-run': { type: 'boolean' },
      limit: { type: 'string' },
      confirm: { type: 'string' },
    },
  })
  const limit = Number(values.limit ?? 200)
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('Invalid cleanup limit.')
  const dryRun = values['dry-run'] !== false
  if (!dryRun && values.confirm !== 'DELETE_EXPIRED_COMMISSION_UPLOADS') {
    throw new Error('Commission cleanup requires explicit confirmation.')
  }
  return { dryRun, limit }
}

export async function runCommissionCleanup(args: string[]) {
  const options = parseCommissionCleanupArgs(args)
  const result = await cleanupExpiredCommissionUploads({
    ...options,
    sqlite: getDatabase().sqlite,
    storage: getMediaStorage(),
  })
  if (result.failed > 0) process.exitCode = 1
  return result
}
