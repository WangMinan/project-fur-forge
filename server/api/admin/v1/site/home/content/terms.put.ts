import { defineAdminHandler } from '~~/server/utils/route/admin-handler'
import { updateTermsContentRequestSchema } from '../../../../../../../shared/schemas/site-content'
import { defineSiteContentSectionHandler } from '../../../../../../utils/route/site-content-route'

export default defineAdminHandler(defineSiteContentSectionHandler({
  requestSchema: updateTermsContentRequestSchema,
  section: 'terms',
  toValues: payload => ({ basicTerms: payload.basicTerms }),
}))
