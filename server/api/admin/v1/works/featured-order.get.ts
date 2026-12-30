import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { featuredWorkOrderResponseSchema } from '../../../../../shared/schemas/work'
import { getDatabase } from '../../../../utils/database'
import { listFeaturedManagedWorks } from '../../../../utils/service/work-management'

export default defineAdminHandler(() => featuredWorkOrderResponseSchema.parse({
  data: listFeaturedManagedWorks(getDatabase().sqlite),
}))
