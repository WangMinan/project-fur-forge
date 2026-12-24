import { assertDatabaseMigrated, resolveDatabaseFile } from '../utils/database'
import { getRuntimeConfig } from '../utils/runtime-config'

export default defineNitroPlugin(() => {
  const config = getRuntimeConfig()
  const file = resolveDatabaseFile(config)
  if (config.appEnv === 'production') assertDatabaseMigrated(file)
})
