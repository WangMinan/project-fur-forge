import { sessionAppSecret } from '../runtime/session-secret'

export default defineNitroPlugin(() => {
  if (useRuntimeConfig().appSecret !== sessionAppSecret) {
    throw new Error('Nuxt could not initialize the configured session secret.')
  }
})
