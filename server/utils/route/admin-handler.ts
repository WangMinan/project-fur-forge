import { defineEventHandler } from 'h3'
import type { H3Event } from 'h3'
import { adminSessionFor } from './auth-session'

// Only the middleware can attest to the session and write guards. Never
// start parsing bodies, opening the database or reading media without it.
export function defineAdminHandler<T>(handler: (event: H3Event) => T) {
  return defineEventHandler((event) => {
    adminSessionFor(event)
    return handler(event)
  })
}
