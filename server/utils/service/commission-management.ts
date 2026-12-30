import type { CommissionContact } from '../../../shared/schemas/commission'
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  createCommissionSubmissionResponseSchema,
  commissionSubmissionDetailDtoSchema,
  commissionSubmissionListItemDtoSchema,
  commissionUploadSessionDtoSchema,
} from '../../../shared/schemas/commission'
import type {
  CreateCommissionSubmissionRequest,
  CommissionSubmissionDetailDto,
  CommissionSubmissionListItemDto,
  CommissionSubmissionStatus,
  CommissionUploadSessionDto,
  ConditionalPutDto,
} from '../../../shared/types/contracts'
import type { MediaStorage } from '../media-storage'
import type { RuntimeConfig } from '../runtime-config'
import { commissionPii } from '../commission-pii'
import { getRuntimeConfig } from '../runtime-config'
import { getExactObjectStore } from '../exact-object-storage'
import { smtpConfiguration } from '../smtp-config'
import { enqueueCommissionEmails, commissionEmailSummary } from '../repository/commission-email'
import { ServiceError } from '../service-error'
import {
  acquireCommissionUploadValidation,
  expireCommissionUpload,
  failCommissionUpload,
  findCommissionSubmission,
  findCommissionUpload,
  hasPendingCommissionForQq,
  insertCommissionUpload,
  listCommissionSubmissionRows,
  updateCommissionSubmissionRow,
  updateWebsiteContactRow,
} from '../repository/commission-repository'
import { safeLog } from '../safe-log'
import type {
  CommissionSubmissionSummary,
  CommissionUploadRow,
} from '../repository/commission-repository'
import {
  PrivateImageValidationError,
  verifyConditionalImageUpload,
} from './private-image-validation'
import { assertCommissionDeletionUnlocked } from './commission-retention'
import { assertCommissionPrivacyPolicyReady } from './privacy-policy-readiness'

export const COMMISSION_UPLOAD_TTL_MS = 10 * 60 * 1_000
const COMMISSION_RECEIPT_ATTEMPTS = 8

export interface CommissionUploadExpected {
  byteSize: number
  contentMd5: string
  contentType: 'image/jpeg' | 'image/png' | 'image/webp'
  height: number
  sha256: string
  width: number
}

interface CreateOptions {
  actorUserId?: string | undefined
  id?: string
  keyPrefix?: string
  now?: number
  objectToken?: string
  token?: string
}

const testRunId = randomBytes(8).toString('hex')

function environmentPrefix(environment: RuntimeConfig['appEnv']) {
  if (environment === 'test') {
    return `test/${testRunId}`
  }
  return environment === 'production' ? 'prod' : 'dev'
}

function extensionFor(contentType: CommissionUploadExpected['contentType']) {
  if (contentType === 'image/jpeg') {
    return 'jpg'
  }
  return contentType === 'image/png' ? 'png' : 'webp'
}

function tokenDigest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function assertCommissionUploadToken(row: CommissionUploadRow, token: string, actorUserId?: string) {
  if ((row.created_by ?? null) !== (actorUserId ?? null) || row.retired_at != null) {
    throw new ServiceError(404, 'NOT_FOUND', 'Commission upload was not found.')
  }
  const actual = Buffer.from(tokenDigest(token), 'hex')
  const expected = Buffer.from(row.tokenDigest, 'hex')
  if (
    actual.length !== expected.length
    || !timingSafeEqual(actual, expected)
  ) {
    throw new ServiceError(404, 'NOT_FOUND', 'Commission upload was not found.')
  }
}

function requireUpload(sqlite: Database.Database, id: string) {
  const row = findCommissionUpload(sqlite, id)
  if (!row) {
    throw new ServiceError(404, 'NOT_FOUND', 'Commission upload was not found.')
  }
  return row
}

function sessionDto(row: CommissionUploadRow): CommissionUploadSessionDto {
  return commissionUploadSessionDtoSchema.parse({
    uploadSessionId: row.id,
    status: row.status,
    version: row.version,
    failureCode: row.failureCode,
    failureStage: row.failureStage,
    assetId: row.assetId,
    createdAt: new Date(row.createdAt).toISOString(),
    expiresAt: new Date(row.expiresAt).toISOString(),
  })
}

export async function createCommissionUpload(
  sqlite: Database.Database,
  storage: MediaStorage,
  config: Pick<RuntimeConfig, 'appEnv'>,
  expected: CommissionUploadExpected,
  options: CreateOptions = {},
): Promise<{
  session: CommissionUploadSessionDto
  token: string
  upload: ConditionalPutDto
}> {
  if (!options.actorUserId) assertCommissionPrivacyPolicyReady(sqlite)
  const id = options.id ?? randomUUID()
  const token = options.token ?? randomBytes(32).toString('base64url')
  const objectToken = options.objectToken ?? randomBytes(24).toString('hex')
  const now = options.now ?? Date.now()
  const expiresAt = now + COMMISSION_UPLOAD_TTL_MS
  const prefix = options.keyPrefix ?? environmentPrefix(config.appEnv)
  const privateObjectKey = `${prefix}/commission/original/${id}/${objectToken}.${extensionFor(expected.contentType)}`
  let upload: ConditionalPutDto
  try {
    upload = await storage.signConditionalPut({
      byteSize: expected.byteSize,
      contentMd5: expected.contentMd5,
      contentType: expected.contentType,
      expiresAt,
      objectKey: privateObjectKey,
      sha256: expected.sha256,
    })
  }
  catch {
    throw new ServiceError(500, 'INTERNAL_ERROR', 'Upload service is unavailable.')
  }

  try {
    insertCommissionUpload(sqlite, {
      id,
      tokenDigest: tokenDigest(token),
      privateObjectKey,
      expectedContentType: expected.contentType,
      expectedBytes: expected.byteSize,
      expectedContentMd5: expected.contentMd5,
      expectedSha256: expected.sha256,
      expectedWidth: expected.width,
      expectedHeight: expected.height,
      createdAt: now,
      expiresAt,
      updatedAt: now,
    })
  }
  catch {
    await storage.deletePrivate(privateObjectKey).catch(() => {})
    throw new ServiceError(500, 'INTERNAL_ERROR', 'Upload session could not be created.')
  }
  if (options.actorUserId) sqlite.prepare('UPDATE commission_upload_sessions SET created_by = ? WHERE id = ?').run(options.actorUserId, id)
  return {
    session: sessionDto(requireUpload(sqlite, id)),
    token,
    upload,
  }
}

async function failAndClean(
  sqlite: Database.Database,
  storage: MediaStorage,
  row: CommissionUploadRow,
  error: PrivateImageValidationError,
  now: number,
): Promise<never> {
  failCommissionUpload(
    sqlite,
    row.id,
    error.failureCode,
    error.failureStage,
    now,
  )
  try {
    await storage.deletePrivate(row.privateObjectKey)
  }
  catch {
    sqlite.prepare(`
      UPDATE commission_upload_sessions
      SET failure_code = 'UPLOAD_CLEANUP_FAILED', failure_stage = 'CLEANUP',
          version = version + 1, updated_at = ?
      WHERE id = ? AND status = 'FAILED'
    `).run(now, row.id)
  }
  throw new ServiceError(400, 'VALIDATION_ERROR', 'Uploaded media validation failed.')
}

export async function completeCommissionUpload(
  sqlite: Database.Database,
  storage: MediaStorage,
  id: string,
  token: string,
  expectedVersion: number,
  now = Date.now(),
  actorUserId?: string,
) {
  let row = requireUpload(sqlite, id)
  assertCommissionUploadToken(row, token, actorUserId)
  if (row.status === 'COMPLETED') {
    return sessionDto(row)
  }
  if (row.version !== expectedVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (row.status !== 'AWAITING_UPLOAD') {
    throw new ServiceError(409, 'CONFLICT', 'Commission upload cannot be completed.')
  }
  if (row.expiresAt <= now) {
    expireCommissionUpload(sqlite, id, expectedVersion, now)
    await storage.deletePrivate(row.privateObjectKey).catch(() => {})
    throw new ServiceError(409, 'CONFLICT', 'Commission upload has expired.', 'UPLOAD_SESSION_EXPIRED')
  }
  if (acquireCommissionUploadValidation(
    sqlite,
    id,
    expectedVersion,
    now,
  ) !== 1) {
    throw new ServiceError(409, 'CONFLICT', 'Commission upload is already being validated.')
  }
  row = requireUpload(sqlite, id)
  let verified
  try {
    verified = await verifyConditionalImageUpload(storage, {
      byteSize: row.expectedBytes,
      contentMd5: row.expectedContentMd5,
      contentType: row.expectedContentType,
      height: row.expectedHeight,
      mediaRole: 'commission_design_reference',
      objectKey: row.privateObjectKey,
      sha256: row.expectedSha256,
      width: row.expectedWidth,
    })
  }
  catch (error) {
    return failAndClean(
      sqlite,
      storage,
      row,
      error instanceof PrivateImageValidationError
        ? error
        : new PrivateImageValidationError('UPLOAD_STORAGE_FAILURE', 'HEAD'),
      now,
    )
  }
  try {
    sqlite.transaction(() => {
      sqlite.prepare(`
        INSERT INTO assets (
          id, role, status, private_object_key, sha256, byte_size,
          mime_type, width, height, exif_orientation,
          fit_mode, created_at, updated_at
        ) VALUES (?, 'commission_design_reference', 'READY', ?, ?, ?, ?,
          ?, ?, ?, 'contain', ?, ?)
      `).run(
        row.id,
        row.privateObjectKey,
        row.expectedSha256,
        row.expectedBytes,
        row.expectedContentType,
        verified.width,
        verified.height,
        verified.orientation,
        now,
        now,
      )
      const completed = sqlite.prepare(`
        UPDATE commission_upload_sessions
        SET status = 'COMPLETED', asset_id = id, completed_at = ?,
            version = version + 1, updated_at = ?
        WHERE id = ? AND status = 'VALIDATING' AND version = ?
      `).run(now, now, id, row.version)
      if (completed.changes !== 1) {
        throw new Error('Commission upload completion lost its version.')
      }
    })()
  }
  catch {
    throw new ServiceError(500, 'INTERNAL_ERROR', 'Commission upload could not be persisted.')
  }
  return sessionDto(requireUpload(sqlite, id))
}

export async function cancelCommissionUpload(
  sqlite: Database.Database,
  storage: MediaStorage,
  id: string,
  token: string,
  expectedVersion: number,
  now = Date.now(),
  actorUserId?: string,
) {
  const row = requireUpload(sqlite, id)
  assertCommissionUploadToken(row, token, actorUserId)
  if (row.status === 'CANCELLED') {
    return sessionDto(row)
  }
  if (row.version !== expectedVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (!['AWAITING_UPLOAD', 'COMPLETED'].includes(row.status)) {
    throw new ServiceError(409, 'CONFLICT', 'Commission upload cannot be cancelled.')
  }

  const cancelled = sqlite.transaction(() => {
    const result = sqlite.prepare(`
      UPDATE commission_upload_sessions
      SET status = 'CANCELLED', asset_id = NULL, completed_at = NULL,
          failure_code = NULL, failure_stage = NULL,
          version = version + 1, updated_at = ?
      WHERE id = ? AND status = ? AND version = ?
    `).run(now, id, row.status, expectedVersion)
    if (result.changes !== 1) {
      throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
    }
    if (row.assetId !== null) {
      const removed = sqlite.prepare(`
        DELETE FROM assets
        WHERE id = ? AND role = 'commission_design_reference'
          AND NOT EXISTS (
            SELECT 1 FROM commission_submissions WHERE design_asset_id = assets.id
          )
      `).run(row.assetId)
      if (removed.changes !== 1) {
        throw new ServiceError(409, 'CONFLICT', 'Commission upload cannot be cancelled.')
      }
    }
    return requireUpload(sqlite, id)
  })()

  // Exact-key deletion is idempotent. A transient failure stays eligible for
  // the anonymous cleanup runner after the session TTL.
  await storage.deletePrivate(row.privateObjectKey).catch(() => {})
  return sessionDto(cancelled)
}

export async function retryCommissionUpload(
  sqlite: Database.Database,
  storage: MediaStorage,
  config: Pick<RuntimeConfig, 'appEnv'>,
  id: string,
  token: string,
  expectedVersion: number,
  now = Date.now(),
  actorUserId?: string,
) {
  let row = requireUpload(sqlite, id)
  assertCommissionUploadToken(row, token, actorUserId)
  if (row.version !== expectedVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (row.status === 'AWAITING_UPLOAD' && row.expiresAt <= now) {
    if (expireCommissionUpload(sqlite, id, expectedVersion, now) !== 1) {
      throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
    }
    row = requireUpload(sqlite, id)
  }
  if (!['FAILED', 'CANCELLED', 'EXPIRED'].includes(row.status)) {
    throw new ServiceError(409, 'CONFLICT', 'Commission upload cannot be retried.')
  }

  const replacement = await createCommissionUpload(
    sqlite,
    storage,
    config,
    {
      byteSize: row.expectedBytes,
      contentMd5: row.expectedContentMd5,
      contentType: row.expectedContentType,
      height: row.expectedHeight,
      sha256: row.expectedSha256,
      width: row.expectedWidth,
    },
    { now, actorUserId },
  )
  await storage.deletePrivate(row.privateObjectKey).catch(() => {})
  return replacement
}

export interface CommissionUploadCleanupResult {
  deletedAssets: number
  deletedObjects: number
  deletedSessions: number
  dryRun: boolean
  failed: number
  scanned: number
}

interface CleanableCommissionUpload {
  retiredAt: number | null
  assetId: string | null
  id: string
  privateObjectKey: string
  status: CommissionUploadRow['status']
}

export async function cleanupExpiredCommissionUploads(options: {
  dryRun?: boolean
  limit?: number
  now?: number
  sqlite: Database.Database
  storage: MediaStorage
}): Promise<CommissionUploadCleanupResult> {
  const now = options.now ?? Date.now()
  const limit = Math.max(1, Math.min(options.limit ?? 200, 1_000))
  const dryRun = options.dryRun !== false
  const rows = options.sqlite.prepare(`
    SELECT session.id, session.private_object_key AS privateObjectKey,
           session.status, session.asset_id AS assetId, session.retired_at AS retiredAt
    FROM commission_upload_sessions AS session
    WHERE (session.status != 'CONSUMED' OR session.retired_at IS NOT NULL)
      AND (session.expires_at <= ? OR session.retired_at IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1 FROM commission_submissions AS submission
        WHERE submission.design_asset_id = session.asset_id
      )
    ORDER BY session.expires_at, session.id
    LIMIT ?
  `).all(now, limit) as CleanableCommissionUpload[]
  const result: CommissionUploadCleanupResult = {
    deletedAssets: 0,
    deletedObjects: 0,
    deletedSessions: 0,
    dryRun,
    failed: 0,
    scanned: rows.length,
  }
  if (dryRun) {
    return result
  }

  for (const row of rows) {
    try {
      if (row.retiredAt !== null) {
        const store = getExactObjectStore()
        await store.deleteAll('private', row.privateObjectKey)
        const remaining = await store.inspect('private', row.privateObjectKey)
        if (remaining.current || remaining.versions || remaining.deleteMarkers) throw new Error('Retired image cleanup is incomplete.')
      }
      else await options.storage.deletePrivate(row.privateObjectKey)
      const removed = options.sqlite.transaction(() => {
        const session = options.sqlite.prepare(`
          DELETE FROM commission_upload_sessions
          WHERE id = ? AND (status != 'CONSUMED' OR retired_at IS NOT NULL) AND (expires_at <= ? OR retired_at IS NOT NULL)
            AND NOT EXISTS (
              SELECT 1 FROM commission_submissions
              WHERE design_asset_id = commission_upload_sessions.asset_id
            )
        `).run(row.id, now)
        if (session.changes !== 1) {
          throw new Error('Commission upload cleanup lost its target.')
        }
        const asset = row.assetId === null
          ? 0
          : options.sqlite.prepare(`
              DELETE FROM assets
              WHERE id = ? AND role = 'commission_design_reference'
                AND NOT EXISTS (
                  SELECT 1 FROM commission_submissions
                  WHERE design_asset_id = assets.id
                )
            `).run(row.assetId).changes
        if (row.assetId !== null && asset !== 1) {
          throw new Error('Commission upload cleanup could not remove its asset.')
        }
        return { asset, session: session.changes }
      })()
      result.deletedObjects += 1
      result.deletedSessions += removed.session
      result.deletedAssets += removed.asset
    }
    catch {
      result.failed += 1
    }
  }
  safeLog('info', 'Expired commission upload cleanup finished.', {
    scanned: result.scanned,
    deletedObjects: result.deletedObjects,
    deletedSessions: result.deletedSessions,
    deletedAssets: result.deletedAssets,
    failed: result.failed,
  })
  return result
}

function randomReceiptCode() {
  return `DD-${randomBytes(6).toString('hex').toUpperCase()}`
}

export function createCommissionSubmission(
  sqlite: Database.Database,
  input: Omit<CreateCommissionSubmissionRequest, 'website'>,
  token: string,
  options: {
    id?: string
    now?: number
    receiptCode?: (attempt: number) => string
    notificationsEnabled?: boolean
  } = {},
) {
  if (input.adultConfirmed !== true || input.privacyNoticeAcknowledged !== true) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'Commission confirmations are required.')
  }
  assertCommissionPrivacyPolicyReady(sqlite)
  const now = options.now ?? Date.now()
  const initial = requireUpload(sqlite, input.uploadSessionId)
  assertCommissionUploadToken(initial, token)
  if (initial.version !== input.expectedUploadVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (initial.status !== 'COMPLETED' || initial.assetId === null) {
    throw new ServiceError(409, 'CONFLICT', 'Commission upload cannot be submitted.')
  }
  if (initial.expiresAt <= now) {
    throw new ServiceError(409, 'CONFLICT', 'Commission upload has expired.')
  }

  function assertNoPendingQq() {
    if (hasPendingCommissionForQq(sqlite, input.qq)) {
      throw new ServiceError(
        409,
        'CONFLICT',
        'A pending commission submission already exists for this QQ number.',
        'COMMISSION_QQ_PENDING',
      )
    }
  }

  assertNoPendingQq()
  for (let attempt = 0; attempt < COMMISSION_RECEIPT_ATTEMPTS; attempt += 1) {
    const receiptCode = (options.receiptCode ?? randomReceiptCode)(attempt)
    try {
      return sqlite.transaction(() => {
        const current = requireUpload(sqlite, input.uploadSessionId)
        assertCommissionUploadToken(current, token)
        if (
          current.status !== 'COMPLETED'
          || current.assetId === null
          || current.version !== input.expectedUploadVersion
          || current.expiresAt <= now
        ) {
          throw new ServiceError(409, 'CONFLICT', 'Commission upload cannot be submitted.')
        }
        const assetReady = sqlite.prepare(`
          SELECT count(*) FROM assets
          WHERE id = ? AND role = 'commission_design_reference' AND status = 'READY'
        `).pluck().get(current.assetId) as number
        if (assetReady !== 1) {
          throw new ServiceError(409, 'CONFLICT', 'Commission upload cannot be submitted.')
        }
        assertNoPendingQq()
        const submissionId = options.id ?? randomUUID()
        const fields = commissionPii().protect(submissionId, {
          phoneNumber: input.phone?.number ?? null, qq: input.qq,
          heightCm: input.heightCm, weightKgTenths: Math.round(input.weightKg * 10),
          otherContact: null, internalNote: null,
        })
        sqlite.prepare(`
          INSERT INTO commission_submissions (
            id, receipt_code, nickname, species, suit_type, phone_cipher, phone_index, qq_cipher, qq_index,
            height_cipher, weight_cipher, design_asset_id, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        `).run(
          submissionId, receiptCode, input.nickname, input.species, input.suitType,
          fields.phone_cipher, fields.phone_index, fields.qq_cipher, fields.qq_index,
          fields.height_cipher, fields.weight_cipher, current.assetId, now, now,
        )
        const consumed = sqlite.prepare(`
          UPDATE commission_upload_sessions
          SET status = 'CONSUMED', consumed_at = ?,
              version = version + 1, updated_at = ?
          WHERE id = ? AND status = 'COMPLETED' AND version = ?
        `).run(now, now, input.uploadSessionId, input.expectedUploadVersion)
        if (consumed.changes !== 1) {
          throw new ServiceError(409, 'CONFLICT', 'Commission upload cannot be submitted.')
        }
        const config = getRuntimeConfig()
        enqueueCommissionEmails(sqlite, submissionId, options.notificationsEnabled
          ?? (config.appEnv !== 'test' && smtpConfiguration(config).status === 'ready'), now)
        return createCommissionSubmissionResponseSchema.shape.data.parse({ receiptCode })
      }).immediate()
    }
    catch (error) {
      if (error instanceof ServiceError) {
        throw error
      }
      // 数据库唯一索引是并发兜底；只向调用方返回稳定原因，不回显 QQ 号。
      assertNoPendingQq()
      const collided = sqlite.prepare(`
        SELECT count(*) FROM commission_submissions WHERE receipt_code = ?
      `).pluck().get(receiptCode) as number
      if (collided === 1 && attempt + 1 < COMMISSION_RECEIPT_ATTEMPTS) {
        continue
      }
      throw new ServiceError(500, 'INTERNAL_ERROR', 'Commission submission could not be created.')
    }
  }
  throw new ServiceError(500, 'INTERNAL_ERROR', 'Commission submission could not be created.')
}

export function commissionListItem(sqlite: Database.Database, row: CommissionSubmissionSummary): CommissionSubmissionListItemDto {
  return commissionSubmissionListItemDtoSchema.parse({
    id: row.id,
    receiptCode: row.receiptCode,
    origin: row.origin, channel: row.channel, channelLabel: row.channelLabel, originalAppliedOn: row.originalAppliedOn,
    emailNotificationStatus: row.origin === 'manual' ? 'not_applicable' : commissionEmailSummary(sqlite, row.id),
    nickname: row.nickname,
    species: row.species,
    suitType: row.suitType,
    status: row.status,
    createdAt: new Date(row.createdAt).toISOString(),
    version: row.version,
  })
}

export function listCommissionSubmissions(
  sqlite: Database.Database,
  status?: CommissionSubmissionStatus,
) {
  return listCommissionSubmissionRows(sqlite, status).map(row => commissionListItem(sqlite, row))
}

export function getCommissionSubmissionDetail(
  sqlite: Database.Database,
  id: string,
): CommissionSubmissionDetailDto {
  const row = findCommissionSubmission(sqlite, id)
  if (!row) {
    throw new ServiceError(404, 'NOT_FOUND', 'Commission submission was not found.')
  }
  return commissionSubmissionDetailDtoSchema.parse({
    ...commissionListItem(sqlite, row),
    phone: row.phoneNumber === null ? null : { countryCode: row.phoneCountryCode, number: row.phoneNumber },
    qq: row.qq,
    heightCm: row.heightCm,
    weightKg: row.weightKgTenths === null ? null : row.weightKgTenths / 10,
    otherContact: row.otherContact, historicalHandledOn: row.historicalHandledOn,
    offlineAdultConfirmed: Boolean(row.offlineAdultConfirmed), offlinePrivacyConfirmed: Boolean(row.offlinePrivacyConfirmed),
    internalNote: row.internalNote,
    updatedAt: new Date(row.updatedAt).toISOString(),
    handledAt: row.handledAt === null
      ? null
      : new Date(row.handledAt).toISOString(),
    designReferencePreviewHref: row.designAssetId === null ? null : `/api/admin/v1/commissions/${row.id}/design-reference`,
  })
}

export function updateCommissionContact(
  sqlite: Database.Database, id: string, expectedVersion: number,
  input: CommissionContact, actorUserId: string, now = Date.now(),
) {
  assertCommissionDeletionUnlocked(id)
  return sqlite.transaction(() => {
    const current = findCommissionSubmission(sqlite, id)
    if (!current || current.version !== expectedVersion) {
      throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
    }
    if (current.origin !== 'website' || (current.suitType && !input.suitType) || (current.species && !input.species)) {
      throw new ServiceError(400, 'VALIDATION_ERROR', 'Invalid contact update.')
    }
    if (current.status === 'pending' && current.qq !== input.qq && hasPendingCommissionForQq(sqlite, input.qq)) {
      throw new ServiceError(409, 'CONFLICT', 'QQ already has a pending application.', 'COMMISSION_QQ_PENDING')
    }
    if (updateWebsiteContactRow(sqlite, id, expectedVersion, input, now) !== 1) {
      throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
    }
    sqlite.prepare(`INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id, result, created_at)
      VALUES (?, ?, 'COMMISSION_SUBMISSION_UPDATE', 'COMMISSION_SUBMISSION', ?, 'SUCCESS', ?)`)
      .run(randomUUID(), actorUserId, id, now)
    return getCommissionSubmissionDetail(sqlite, id)
  }).immediate()
}

export function updateCommissionSubmission(
  sqlite: Database.Database,
  id: string,
  expectedVersion: number,
  input: {
    actorUserId: string
    internalNote: string | null
    status: CommissionSubmissionStatus
  },
  now = Date.now(),
) {
  assertCommissionDeletionUnlocked(id)
  if (findCommissionSubmission(sqlite, id)?.origin === 'manual') throw new ServiceError(400, 'VALIDATION_ERROR', 'Use the manual commission editor.')
  return sqlite.transaction(() => {
    if (updateCommissionSubmissionRow(
      sqlite,
      id,
      expectedVersion,
      input,
      now,
    ) !== 1) {
      throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
    }
    sqlite.prepare(`
      INSERT INTO audit_logs (
        id, actor_user_id, action, entity_type, entity_id, result, created_at
      ) VALUES (?, ?, 'COMMISSION_SUBMISSION_UPDATE', 'COMMISSION_SUBMISSION', ?, 'SUCCESS', ?)
    `).run(randomUUID(), input.actorUserId, id, now)
    return getCommissionSubmissionDetail(sqlite, id)
  })()
}

export async function getCommissionDesignReference(
  sqlite: Database.Database,
  storage: MediaStorage,
  submissionId: string,
) {
  const row = sqlite.prepare(`
    SELECT asset.private_object_key AS objectKey, asset.mime_type AS mimeType
    FROM commission_submissions AS submission
    JOIN assets AS asset ON asset.id = submission.design_asset_id
    WHERE submission.id = ?
      AND asset.role = 'commission_design_reference'
      AND asset.status = 'READY'
  `).get(submissionId) as { mimeType: string, objectKey: string } | undefined
  if (!row) {
    throw new ServiceError(404, 'NOT_FOUND', 'Commission design reference was not found.')
  }
  return {
    content: await storage.getPrivate(row.objectKey),
    mimeType: row.mimeType,
  }
}
