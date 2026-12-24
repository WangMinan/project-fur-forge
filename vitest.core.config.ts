import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

Object.assign(process.env, {
  APP_ENV: 'test',
  PII_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PII_INDEX_KEY: randomBytes(32).toString('base64'),
  PII_KEY_VERSION: '1',
  PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL ?? 'https://public.test.invalid',
  ADMIN_BASE_URL: process.env.ADMIN_BASE_URL ?? 'https://admin.test.invalid',
  MEDIA_BASE_URL: process.env.MEDIA_BASE_URL ?? 'https://media.test.invalid',
  OSS_UPLOAD_BASE_URL: process.env.OSS_UPLOAD_BASE_URL ?? 'https://upload.test.invalid',
})

export default defineConfig({
  resolve: {
    alias: {
      '~~': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/{unit,integration}/**/*.test.ts'],
    testTimeout: 120_000,
  },
})
