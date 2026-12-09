import { randomBytes } from 'node:crypto'
import { getRuntimeConfig } from '../utils/runtime-config'

const { sessionSecret } = getRuntimeConfig()
// The prefix keeps even an all-numeric SESSION_SECRET a string in Nitro.
export const sessionAppSecret = sessionSecret
  ? `session:${sessionSecret}`
  : process.env.NUXT_APP_SECRET || randomBytes(32).toString('hex')
process.env.NUXT_APP_SECRET = sessionAppSecret
