import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { resourceIdSchema } from '../../../../../../shared/schemas/api'
import { workPublicationCheckResponseSchema } from '../../../../../../shared/schemas/publication'
import { createApiError } from '../../../../../utils/api-error'
import { getDatabase } from '../../../../../utils/database'
import { asApiError } from '../../../../../utils/service-error'
import { checkWorkPublication } from '../../../../../utils/runner/work-publication'

export default defineAdminHandler((event) => {
  const id = resourceIdSchema.safeParse(getRouterParam(event, 'id'))
  if (!id.success) {
    throw createApiError(404, 'NOT_FOUND', 'Work was not found.')
  }
  try {
    return workPublicationCheckResponseSchema.parse({
      data: checkWorkPublication(getDatabase().sqlite, id.data),
    })
  }
  catch (error) {
    asApiError(error)
  }
})
