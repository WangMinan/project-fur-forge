import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { resourceIdSchema } from '../../../../../../shared/schemas/api'
import {
  updateCommissionContactRequestSchema,
  updateCommissionSubmissionRequestSchema,
  updateCommissionSubmissionResponseSchema,
} from '../../../../../../shared/schemas/commission'
import { createApiError } from '../../../../../utils/api-error'
import { getDatabase } from '../../../../../utils/database'
import { adminSessionFor } from '../../../../../utils/route/auth-session'
import { readAdminJsonBody } from '../../../../../utils/route/request-body'
import { updateCommissionContact, updateCommissionSubmission, cleanupExpiredCommissionUploads } from '../../../../../utils/service/commission-management'
import { updateManualCommission } from '../../../../../utils/service/manual-commission'

import { getMediaStorage } from '../../../../../utils/media-storage'
import { asSafeApiError } from '../../../../../utils/service-error'

export default defineAdminHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  const id = resourceIdSchema.safeParse(getRouterParam(event, 'id'))
  const raw = await readAdminJsonBody(event)
  if (id.success && raw && typeof raw === 'object' && 'fields' in raw) {
    try {
      const data = updateManualCommission(getDatabase().sqlite, adminSessionFor(event).user.id, id.data, raw)
      await cleanupExpiredCommissionUploads({ sqlite: getDatabase().sqlite, storage: getMediaStorage(), dryRun: false }).catch(() => {})
      return updateCommissionSubmissionResponseSchema.parse({ data })
    }
    catch (error) { asSafeApiError(error) }
  }
  const edit = updateCommissionContactRequestSchema.safeParse(raw)
  if (id.success && edit.success) {
    try {
      const data = updateCommissionContact(getDatabase().sqlite, id.data, edit.data.expectedVersion,
        edit.data.contact, adminSessionFor(event).user.id)
      return updateCommissionSubmissionResponseSchema.parse({ data })
    }
    catch (error) { asSafeApiError(error) }
  }
  const body = updateCommissionSubmissionRequestSchema.safeParse(raw)
  if (!id.success || !body.success) {
    throw createApiError(400, 'VALIDATION_ERROR', 'Request is invalid.')
  }
  try {
    return updateCommissionSubmissionResponseSchema.parse({
      data: updateCommissionSubmission(
        getDatabase().sqlite,
        id.data,
        body.data.expectedVersion,
        {
          actorUserId: adminSessionFor(event).user.id,
          internalNote: body.data.payload.internalNote,
          status: body.data.payload.status,
        },
      ),
    })
  }
  catch (error) {
    asSafeApiError(error)
  }
})
