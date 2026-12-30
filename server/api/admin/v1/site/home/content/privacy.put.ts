import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { updatePrivacyContentRequestSchema } from '../../../../../../../shared/schemas/site-content'
import { defineSiteContentSectionHandler } from '../../../../../../utils/route/site-content-route'

export default defineAdminHandler(defineSiteContentSectionHandler({
  requestSchema: updatePrivacyContentRequestSchema,
  section: 'privacy',
  toValues: payload => ({ privacyPolicy: payload.privacyPolicy }),
}))
