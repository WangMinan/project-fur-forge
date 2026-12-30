import { expect, it } from 'vitest'
import { parseCommissionCleanupArgs } from '../../scripts/commission-upload-cleanup-cli'

it('defaults to a bounded dry run and requires both execution flags', () => {
  expect(parseCommissionCleanupArgs([])).toEqual({ dryRun: true, limit: 200 })
  expect(() => parseCommissionCleanupArgs(['--limit', '0'])).toThrow()
  expect(() => parseCommissionCleanupArgs(['--no-dry-run'])).toThrow()
  const confirm = '--confirm=DELETE_EXPIRED_COMMISSION_UPLOADS'
  expect(parseCommissionCleanupArgs([confirm]).dryRun).toBe(true)
  expect(parseCommissionCleanupArgs(['--no-dry-run', confirm]).dryRun).toBe(false)
})
