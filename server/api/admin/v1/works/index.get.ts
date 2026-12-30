import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { workListResponseSchema } from '../../../../../shared/schemas/work'
import { getDatabase } from '../../../../utils/database'
import { listManagedWorks } from '../../../../utils/service/work-management'

export default defineAdminHandler(() => workListResponseSchema.parse({
  data: listManagedWorks(getDatabase().sqlite),
}))
