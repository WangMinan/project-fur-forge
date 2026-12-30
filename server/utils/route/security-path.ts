import type { H3Event } from 'h3'

// H3 dispatches on event.path. originalUrl is only used to reject ambiguous
// spellings, never to select a weaker policy. Queries may contain encoded data.
export function securityPath(event: H3Event) {
  const path = event.path.split('?', 1)[0]!
  const raw = event.node.req.originalUrl?.split('?', 1)[0] ?? path
  for (const value of [raw, path]) {
    if (!value.startsWith('/') || value.startsWith('//')
      || /[\\#]|\/\/[^/]|\/\.{1,2}(?:\/|$)/u.test(value)
      || /\p{Cc}/u.test(value)) {
      return null
    }
  }

  const pathname = path.replace(/\/+$/u, '') || '/'
  if (/^\/(?:api|admin|preview)(?:\/|$)/iu.test(pathname)
    && (raw !== path || path.includes('%'))) {
    return null
  }
  return pathname
}
