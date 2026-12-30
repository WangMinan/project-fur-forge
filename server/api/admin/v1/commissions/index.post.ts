import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { commissionSubmissionDetailResponseSchema } from '../../../../../shared/schemas/commission'
import { getDatabase } from '../../../../utils/database'
import { adminSessionFor } from '../../../../utils/route/auth-session'
import { readAdminJsonBody } from '../../../../utils/route/request-body'
import { createManualCommission } from '../../../../utils/service/manual-commission'
import { asSafeApiError } from '../../../../utils/service-error'

export default defineAdminHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  try {
    return commissionSubmissionDetailResponseSchema.parse({ data: createManualCommission(getDatabase().sqlite,
      adminSessionFor(event).user.id, await readAdminJsonBody(event)) })
  }
  catch (error) { asSafeApiError(error) }
})
