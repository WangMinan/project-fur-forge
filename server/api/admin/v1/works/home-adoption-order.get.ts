import { featuredWorkOrderResponseSchema } from '../../../../../shared/schemas/work'
import { getDatabase } from '../../../../utils/database'
import { listHomeAdoptionWorks } from '../../../../utils/service/work-management'

export default defineEventHandler(() => featuredWorkOrderResponseSchema.parse({
  data: listHomeAdoptionWorks(getDatabase().sqlite),
}))
