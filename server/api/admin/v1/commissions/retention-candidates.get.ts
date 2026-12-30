import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { commissionRetentionListResponseSchema } from '../../../../../shared/schemas/commission'
import { getDatabase } from '../../../../utils/database'
import { listCommissionRetentionCandidates } from '../../../../utils/service/commission-retention'

export default defineAdminHandler((event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  return commissionRetentionListResponseSchema.parse({
    data: listCommissionRetentionCandidates(getDatabase().sqlite),
  })
})
