import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createError } from 'h3'
import type { H3Event } from 'h3'
import { afterEach, expect, it, vi } from 'vitest'
import { defineAdminHandler } from '../../server/utils/route/admin-handler'
import { securityPath } from '../../server/utils/route/security-path'

afterEach(() => vi.unstubAllGlobals())

it('requires the session guard on every admin endpoint', () => {
  const root = resolve('server/api/admin')
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    const source = readFileSync(resolve(root, file), 'utf8')
    expect(source, file).toContain("import { defineAdminHandler } from '~~/server/utils/route/admin-handler'")
    expect(source, file).toMatch(/^export default defineAdminHandler\(/mu)
  }
})

it('does not enter the handler if middleware did not grant access', () => {
  vi.stubGlobal('createError', createError)
  const business = vi.fn()
  const handle = defineAdminHandler(business)
  expect(() => handle({ context: {} } as H3Event)).toThrow()
  expect(business).not.toHaveBeenCalled()
})

it.each(['/api/../admin', '/preview/./item', '//api', '/api//admin', '/admin\\item', '/api/%25'])(
  'rejects ambiguous paths %s', (path) => {
    expect(securityPath({ path, node: { req: { originalUrl: path } } } as H3Event)).toBeNull()
  },
)
