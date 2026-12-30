import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { adoptionStatusReviewResponseSchema } from '../../../../../shared/schemas/work'
import { getDatabase } from '../../../../utils/database'
import { listAmbiguousAdoptionStatusReviews } from '../../../../utils/service/work-management'

export default defineAdminHandler(() => adoptionStatusReviewResponseSchema.parse({
  data: listAmbiguousAdoptionStatusReviews(getDatabase().sqlite),
}))
