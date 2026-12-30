import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { updateCommissionContentRequestSchema } from '../../../../../../../shared/schemas/site-content'
import { defineSiteContentSectionHandler } from '../../../../../../utils/route/site-content-route'

export default defineAdminHandler(defineSiteContentSectionHandler({
  requestSchema: updateCommissionContentRequestSchema,
  section: 'commission',
  toValues: payload => ({
    intro: payload.intro,
    estimateNote: payload.estimateNote,
    emailAction: payload.emailAction,
  }),
}))
