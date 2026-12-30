import { securityPath } from '../utils/route/security-path'
const retiredPrefixes = [
  '/admin/returns',
  '/admin/updates',
  '/api/admin/v1/returns',
  '/api/admin/v1/updates',
] as const

export default defineEventHandler((event) => {
  const pathname = securityPath(event)
  if (pathname === null) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid request path' })
  }

  if (retiredPrefixes.some(prefix => (
    pathname === prefix || pathname.startsWith(`${prefix}/`)
  ))) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Page Not Found',
    })
  }
})
