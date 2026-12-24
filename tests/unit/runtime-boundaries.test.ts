import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import {
  dirname,
  resolve,
} from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { ORIGINAL_IMAGE_MAX_BYTES } from '../../shared/constants/project'
import { decideHostAccess, isPublicRequestOrigin } from '../../server/utils/route/host-policy'
import { getPublicSiteMeta } from '../../server/utils/service/site-meta'
import {
  loadRuntimeConfig,
  RUNTIME_CONFIG_ENV,
  RUNTIME_CONFIG_TYPES,
} from '../../server/utils/runtime-config'
import {
  redactLogText,
  redactLogValue,
  safeLog,
} from '../../server/utils/safe-log'

const projectRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../..',
)
const temporaryDirectories: string[] = []

function temporaryDirectory() {
  const directory = mkdtempSync(resolve(tmpdir(), 'fur-forge-config-'))
  temporaryDirectories.push(directory)
  return directory
}

function writeRuntimeFile(
  directory: string,
  values: Readonly<Record<string, unknown>>,
) {
  const path = resolve(directory, 'runtime.json')
  writeFileSync(path, JSON.stringify({
    schemaVersion: 1,
    configFileEnv: 'APP_CONFIG_FILE',
    types: RUNTIME_CONFIG_TYPES,
    env: RUNTIME_CONFIG_ENV,
    values,
  }))
  return path
}

afterEach(() => {
  temporaryDirectories.splice(0).forEach(directory => rmSync(
    directory,
    {
      force: true,
      recursive: true,
    },
  ))
})

describe('runtime configuration', () => {
  it('loads .env for CLI callers without overriding process environment', () => {
    const cwd = temporaryDirectory()
    const keys = [
      'APP_ENV',
      'PUBLIC_BASE_URL',
      'ADMIN_BASE_URL',
      'MEDIA_BASE_URL',
      'OSS_UPLOAD_BASE_URL',
      'DATABASE_FILE',
    ] as const
    const previous = Object.fromEntries(
      keys.map(key => [key, process.env[key]]),
    )

    writeFileSync(resolve(cwd, '.env'), [
      'APP_ENV=test',
      'PUBLIC_BASE_URL=http://dotenv-public.test',
      'ADMIN_BASE_URL=http://dotenv-admin.test',
      'MEDIA_BASE_URL=https://dotenv-media.test',
      'OSS_UPLOAD_BASE_URL=https://dotenv-upload.test',
      'DATABASE_FILE=dotenv.db',
    ].join('\n'))

    try {
      keys.forEach(key => Reflect.deleteProperty(process.env, key))
      process.env.PUBLIC_BASE_URL = 'http://process-public.test'

      const config = loadRuntimeConfig({ cwd })

      expect(config.publicBaseUrl).toBe('http://process-public.test')
      expect(config.adminBaseUrl).toBe('http://dotenv-admin.test')
      expect(config.databaseFile).toBe('dotenv.db')
    }
    finally {
      keys.forEach((key) => {
        const value = previous[key]
        if (value === undefined) {
          Reflect.deleteProperty(process.env, key)
        }
        else {
          process.env[key] = value
        }
      })
    }
  })

  it('uses environment over the active file', () => {
    const cwd = temporaryDirectory()
    const filePath = writeRuntimeFile(cwd, {
      appEnv: 'test',
      databaseFile: 'file.db',
      publicBaseUrl: 'http://public.test',
      adminBaseUrl: 'http://admin.test',
      mediaBaseUrl: 'https://media.test',
      ossUploadBaseUrl: 'https://upload.test',
    })
    const config = loadRuntimeConfig({
      cwd,
      filePath,
      env: {
        APP_ENV: 'test',
        DATABASE_FILE: 'environment.db',
      },
    })

    expect(config.databaseFile).toBe('environment.db')
    expect(config.publicBaseUrl).toBe('http://public.test')
  })

  it('uses the active file over safe fallback', () => {
    const cwd = temporaryDirectory()
    const filePath = writeRuntimeFile(cwd, {
      databaseFile: 'file.db',
      publicBaseUrl: 'http://public.test',
      adminBaseUrl: 'http://admin.test',
      mediaBaseUrl: 'https://media.test',
      ossUploadBaseUrl: 'https://upload.test',
    })
    const config = loadRuntimeConfig({
      cwd,
      env: { APP_ENV: 'test' },
      filePath,
    })

    expect(config.databaseFile).toBe('file.db')
    expect(config.publicBaseUrl).toBe('http://public.test')
  })

  it('uses safe fallback without an active file', () => {
    const config = loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: {
        APP_ENV: 'test',
        PUBLIC_BASE_URL: 'http://public.test',
        ADMIN_BASE_URL: 'http://admin.test',
        MEDIA_BASE_URL: 'https://media.test',
        OSS_UPLOAD_BASE_URL: 'https://upload.test',
      },
    })

    expect(config.databaseFile).toBe('.data/dev.db')
    expect(config.sessionSecret).toBeUndefined()
  })

  it('requires explicit origins outside tests', () => {
    expect(() => loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: { APP_ENV: 'development' },
    })).toThrowError(/publicBaseUrl/)
  })

  it('fails safely without leaking invalid values', () => {
    const secret = 'too-short'

    expect(() => loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: {
        APP_ENV: 'test',
        SESSION_SECRET: secret,
      },
    })).toThrowError(/sessionSecret/)

    try {
      loadRuntimeConfig({
        cwd: temporaryDirectory(),
        env: {
          APP_ENV: 'test',
          SESSION_SECRET: secret,
        },
      })
    }
    catch (error) {
      expect(String(error)).not.toContain(secret)
    }

    const productionCwd = temporaryDirectory()
    const productionBase = {
      APP_ENV: 'production',
      PUBLIC_BASE_URL: 'https://public.test',
      ADMIN_BASE_URL: 'https://admin.test',
      MEDIA_BASE_URL: 'https://public-media.ditedog.com',
      OSS_UPLOAD_BASE_URL:
        'https://test-private-bucket.oss-cn-hangzhou.aliyuncs.com',
      DATABASE_FILE: resolve(productionCwd, 'studio.db'),
      TRUSTED_PROXY_CIDRS: '172.30.250.1/32,192.0.2.0/24',
    }

    expect(() => loadRuntimeConfig({
      cwd: productionCwd,
      env: productionBase,
    })).toThrowError(/ossRegion/)

    expect(() => loadRuntimeConfig({
      cwd: productionCwd,
      env: {
        ...productionBase,
        OSS_REGION: 'oss-cn-hangzhou',
        OSS_PRIVATE_BUCKET: 'test-private-bucket',
        OSS_PUBLIC_BUCKET: 'test-public-bucket',
        OSS_ENDPOINT: 'https://oss-cn-hangzhou-internal.aliyuncs.com',
        OSS_ACCESS_KEY_ID: 'test-access-key-id',
        OSS_ACCESS_KEY_SECRET: 'test-access-key-secret',
      },
    })).toThrowError(/sessionSecret/)

    const productionRequired = {
      ...productionBase,
      OSS_REGION: 'oss-cn-hangzhou',
      OSS_PRIVATE_BUCKET: 'test-private-bucket',
      OSS_PUBLIC_BUCKET: 'test-public-bucket',
      OSS_ENDPOINT: 'https://oss-cn-hangzhou-internal.aliyuncs.com',
      OSS_ACCESS_KEY_ID: 'test-access-key-id',
      OSS_ACCESS_KEY_SECRET: 'test-access-key-secret',
      ESA_SITE_ID: '1234567890',
      ESA_API_ENDPOINT: 'https://esa.cn-hangzhou.aliyuncs.com',
      SESSION_SECRET: 'production-session-secret-at-least-32-characters',
      POLICE_FILING_STATUS: 'unconfigured',
      TRUSTED_PROXY_CIDRS: '172.30.250.1/32,192.0.2.0/24',
    }

    const productionConfig = loadRuntimeConfig({
      cwd: productionCwd,
      env: productionRequired,
    })
    expect(productionConfig).toMatchObject({
      appEnv: 'production',
      esaApiEndpoint: 'https://esa.cn-hangzhou.aliyuncs.com',
      esaSiteId: '1234567890',
      mediaBaseUrl: 'https://public-media.ditedog.com',
      ossEndpoint: 'https://oss-cn-hangzhou-internal.aliyuncs.com',
      ossUploadBaseUrl:
        'https://test-private-bucket.oss-cn-hangzhou.aliyuncs.com',
    })
  })

  it('locks production OSS, upload, media, and ESA boundaries', () => {
    const cwd = temporaryDirectory()
    const valid = {
      APP_ENV: 'production',
      PUBLIC_BASE_URL: 'https://ditedog.com',
      ADMIN_BASE_URL: 'https://admin.ditedog.com',
      MEDIA_BASE_URL: 'https://public-media.ditedog.com',
      OSS_UPLOAD_BASE_URL:
        'https://private-bucket.oss-cn-hangzhou.aliyuncs.com',
      DATABASE_FILE: resolve(cwd, 'studio.db'),
      OSS_REGION: 'oss-cn-hangzhou',
      OSS_PRIVATE_BUCKET: 'private-bucket',
      OSS_PUBLIC_BUCKET: 'public-bucket',
      OSS_ENDPOINT: 'https://oss-cn-hangzhou-internal.aliyuncs.com',
      OSS_ACCESS_KEY_ID: 'oss-access-key-id',
      OSS_ACCESS_KEY_SECRET: 'oss-access-key-secret',
      ESA_SITE_ID: '171890925863148',
      ESA_API_ENDPOINT: 'https://esa.cn-hangzhou.aliyuncs.com',
      SESSION_SECRET: 'production-session-secret-at-least-32-characters',
      POLICE_FILING_STATUS: 'unconfigured',
      TRUSTED_PROXY_CIDRS: '172.30.250.1/32,192.0.2.0/24',
    }

    expect(loadRuntimeConfig({ cwd, env: valid })).toMatchObject({
      esaSiteId: '171890925863148',
      mediaBaseUrl: 'https://public-media.ditedog.com',
      ossEndpoint: 'https://oss-cn-hangzhou-internal.aliyuncs.com',
    })
    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...valid,
        MEDIA_BASE_URL:
          'https://public-bucket.oss-cn-hangzhou.aliyuncs.com',
      },
    })).toThrowError(/mediaBaseUrl/)
    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...valid,
        MEDIA_BASE_URL: 'https://media.attacker.invalid',
      },
    })).toThrowError(/mediaBaseUrl/)
    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...valid,
        OSS_ENDPOINT: 'https://oss-cn-hangzhou.aliyuncs.com',
      },
    })).toThrowError(/ossEndpoint/)
    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...valid,
        OSS_UPLOAD_BASE_URL:
          'https://private-bucket.oss-cn-hangzhou-internal.aliyuncs.com',
      },
    })).toThrowError(/ossUploadBaseUrl/)
    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...valid,
        OSS_UPLOAD_BASE_URL:
          'https://other-bucket.oss-cn-hangzhou.aliyuncs.com',
      },
    })).toThrowError(/ossUploadBaseUrl/)
    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...valid,
        ESA_API_ENDPOINT: 'https://example.com',
      },
    })).toThrowError(/esaApiEndpoint/)
    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...valid,
        TRUSTED_PROXY_CIDRS: '172.30.250.1/32,replace-me',
      },
    })).toThrowError(/trustedProxyCidrs/)
    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...valid,
        TRUSTED_PROXY_CIDRS: '192.0.2.0/24,198.51.100.0/24',
      },
    })).toThrowError(/trustedProxyCidrs/)
  })

  it('requires distinct private and public buckets and rejects OSS_BUCKET', () => {
    const cwd = temporaryDirectory()
    const ossBase = {
      APP_ENV: 'test',
      PUBLIC_BASE_URL: 'http://public.test',
      ADMIN_BASE_URL: 'http://admin.test',
      MEDIA_BASE_URL: 'https://media.test',
      OSS_UPLOAD_BASE_URL: 'https://upload.test',
      OSS_REGION: 'oss-cn-hangzhou',
      OSS_ENDPOINT: 'https://oss-cn-hangzhou.aliyuncs.com',
      OSS_ACCESS_KEY_ID: 'test-access-key-id',
      OSS_ACCESS_KEY_SECRET: 'test-access-key-secret',
    }

    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...ossBase,
        OSS_PRIVATE_BUCKET: 'test-private-bucket',
      },
    })).toThrowError(/ossRegion/)

    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        ...ossBase,
        OSS_PRIVATE_BUCKET: 'same-bucket',
        OSS_PUBLIC_BUCKET: 'same-bucket',
      },
    })).toThrowError(/ossPublicBucket/)

    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        APP_ENV: 'test',
        OSS_BUCKET: 'legacy-bucket',
      },
    })).toThrowError(
      /OSS_BUCKET is no longer supported; use OSS_PRIVATE_BUCKET and OSS_PUBLIC_BUCKET/,
    )

    expect(() => loadRuntimeConfig({
      cwd,
      env: {
        APP_ENV: 'test',
        OSS_BUCKET: '',
      },
    })).toThrowError(
      /OSS_BUCKET is no longer supported; use OSS_PRIVATE_BUCKET and OSS_PUBLIC_BUCKET/,
    )

    expect(() => loadRuntimeConfig({
      cwd,
      env: { APP_ENV: 'test' },
      filePath: writeRuntimeFile(cwd, {
        ossBucket: 'legacy-bucket',
      }),
    })).toThrowError(/ossBucket\/OSS_BUCKET is no longer supported/)
  })

  it('keeps the tracked template aligned and hard limits out of config', () => {
    const nuxtConfig = readFileSync(
      resolve(projectRoot, 'nuxt.config.ts'),
      'utf8',
    )
    const envTemplateNames = readFileSync(
      resolve(projectRoot, '.env.example'),
      'utf8',
    )
      .split(/\r?\n/u)
      .flatMap((line) => {
        const match = line.match(/^([A-Z][A-Z0-9_]*)=/u)
        return match?.[1] ? [match[1]] : []
      })
    const template = JSON.parse(readFileSync(
      resolve(projectRoot, 'config/runtime.example.json'),
      'utf8',
    )) as {
      env: Record<string, string>
      types: Record<string, string>
      values: Record<string, unknown>
    }

    expect(template.env).toEqual(RUNTIME_CONFIG_ENV)
    expect(template.types).toEqual(RUNTIME_CONFIG_TYPES)
    expect(envTemplateNames).toEqual([
      'APP_CONFIG_FILE',
      ...Object.values(RUNTIME_CONFIG_ENV),
      // These secrets are read only by the encryption module, never from JSON.
      'PII_ENCRYPTION_KEY', 'PII_INDEX_KEY', 'PII_KEY_VERSION',
    ])
    expect(new Set(envTemplateNames).size).toBe(envTemplateNames.length)
    expect(template.values).toHaveProperty('ossPrivateBucket', '')
    expect(template.values).toHaveProperty('ossPublicBucket', '')
    expect(template.values).toMatchObject({
      icpFilingNumber: '',
      icpFilingUrl: '',
      policeFilingStatus: 'unconfigured',
      policeFilingNumber: '',
      policeFilingUrl: '',
    })
    expect(template.values).toMatchObject({
      publicBaseUrl: '',
      adminBaseUrl: '',
      mediaBaseUrl: '',
      ossUploadBaseUrl: '',
      esaSiteId: '',
      esaApiEndpoint: '',
    })
    expect(template.values).not.toHaveProperty('ossBucket')
    expect(template.values).not.toHaveProperty('originalImageMaxBytes')
    expect(nuxtConfig).not.toContain('process.env.SESSION_SECRET')
    expect(ORIGINAL_IMAGE_MAX_BYTES).toBe(30_000_000)
  })

  it('validates official filing pairs and hides unconfigured values truthfully', () => {
    const base = {
      APP_ENV: 'test',
      PUBLIC_BASE_URL: 'http://public.test',
      ADMIN_BASE_URL: 'http://admin.test',
      MEDIA_BASE_URL: 'https://media.test',
      OSS_UPLOAD_BASE_URL: 'https://upload.test',
    }

    expect(() => loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: {
        ...base,
        ICP_FILING_NUMBER: '浙 ICP 备 12345678 号',
      },
    })).toThrowError(/icpFilingNumber/)
    expect(() => loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: {
        ...base,
        ICP_FILING_NUMBER: '浙 ICP 备 12345678 号',
        ICP_FILING_URL: 'https://example.test/fake',
      },
    })).toThrowError(/icpFilingUrl/)
    expect(() => loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: {
        ...base,
        POLICE_FILING_STATUS: 'filed',
      },
    })).toThrowError(/policeFilingNumber/)

    const empty = loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: base,
    })
    expect(getPublicSiteMeta(empty).filings).toEqual({
      icp: null,
      police: null,
    })

    const icpOnly = loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: {
        ...base,
        ICP_FILING_NUMBER: '浙ICP备2026062899号',
        ICP_FILING_URL: 'https://beian.miit.gov.cn/#/Integrated/index',
        POLICE_FILING_STATUS: 'unconfigured',
      },
    })
    expect(getPublicSiteMeta(icpOnly).filings).toEqual({
      icp: {
        number: '浙ICP备2026062899号',
        url: 'https://beian.miit.gov.cn/#/Integrated/index',
      },
      police: null,
    })

    const configured = loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: {
        ...base,
        ICP_FILING_NUMBER: '浙 ICP 备 12345678 号',
        ICP_FILING_URL: 'https://beian.miit.gov.cn/',
        POLICE_FILING_STATUS: 'filed',
        POLICE_FILING_NUMBER: '浙公网安备 33010000000000 号',
        POLICE_FILING_URL:
          'https://beian.mps.gov.cn/#/query/webSearch?code=33010000000000',
      },
    })
    expect(getPublicSiteMeta(configured).filings).toEqual({
      icp: {
        number: '浙 ICP 备 12345678 号',
        url: 'https://beian.miit.gov.cn/',
      },
      police: {
        number: '浙公网安备 33010000000000 号',
        url: 'https://beian.mps.gov.cn/#/query/webSearch?code=33010000000000',
      },
    })
  })
})

describe('public media projection boundary', () => {
  it('keeps storage internals out of public route handlers', () => {
    const publicApiRoot = resolve(projectRoot, 'server/api/public')
    const source = readdirSync(publicApiRoot, {
      encoding: 'utf8',
      recursive: true,
    })
      .filter(path => path.endsWith('.ts'))
      .map(path => readFileSync(resolve(publicApiRoot, path), 'utf8'))
      .join('\n')

    expect(source).not.toMatch(
      /privateObjectKey|signedUrl|signatureUrl|getPrivate|signPrivate|\.aliyuncs\.com|x-oss/iu,
    )
  })

  it('does not add browser media signing keys or TTL configuration', () => {
    const environmentNames = Object.values(RUNTIME_CONFIG_ENV).join('\n')

    expect(environmentNames).not.toMatch(
      /(?:MEDIA|EDGE|CDN).*(?:AUTH|KEY|SIGN|TTL)/iu,
    )
  })
})

describe('host boundary', () => {
  const config = loadRuntimeConfig({
    cwd: temporaryDirectory(),
    env: {
      APP_ENV: 'test',
      PUBLIC_BASE_URL: 'http://public.test',
      ADMIN_BASE_URL: 'http://admin.test',
      MEDIA_BASE_URL: 'https://media.test',
      OSS_UPLOAD_BASE_URL: 'https://upload.test',
    },
  })

  it('allows private IPv4 public previews only in development and keeps origins same-site', () => {
    const development = { ...config, appEnv: 'development' as const, publicBaseUrl: 'http://127.0.0.1:3000', adminBaseUrl: 'http://localhost:3000' }
    for (const ip of ['10.31.0.253', '172.16.0.1', '172.31.255.254', '192.168.1.2']) {
      const host = `${ip}:3000`
      const requestUrl = new URL(`http://${host}/api/public/v1/analytics/events`)
      expect(decideHostAccess(host, '/works', development)).toEqual({ action: 'allow' })
      for (const path of ['/admin', '/api/admin/v1/works', '/api/auth/login', '/api/_auth/session', '/preview']) {
        expect(decideHostAccess(host, path, development)).toMatchObject({ action: 'reject', statusCode: 404 })
      }
      expect(isPublicRequestOrigin(requestUrl.origin, requestUrl, development)).toBe(true)
      expect(isPublicRequestOrigin('http://192.168.2.3:3000', requestUrl, development)).toBe(false)
      expect(isPublicRequestOrigin(undefined, requestUrl, development)).toBe(false)
      for (const appEnv of ['test', 'production'] as const) {
        expect(decideHostAccess(host, '/', { ...development, appEnv })).toMatchObject({ action: 'reject', statusCode: 421 })
        expect(isPublicRequestOrigin(requestUrl.origin, requestUrl, { ...development, appEnv })).toBe(false)
      }
    }
    for (const host of ['172.15.255.255:3000', '172.32.0.1:3000', '192.169.0.1:3000', '8.8.8.8:3000', '10.0.0.1:3001', '10.0.0.1.example:3000']) {
      expect(decideHostAccess(host, '/', development)).toMatchObject({ action: 'reject', statusCode: 421 })
    }
    expect(decideHostAccess('192.168.1.2:3000', '/', { ...development, adminBaseUrl: 'http://192.168.1.2:3000' })).toMatchObject({ action: 'redirect' })
    expect(decideHostAccess('192.168.1.2:3000', '/', { ...development, mediaBaseUrl: 'http://192.168.1.2:3000' })).toMatchObject({ action: 'reject', statusCode: 404 })
  })

  it('isolates public and admin routes', () => {
    expect(decideHostAccess(
      'public.test',
      '/works',
      config,
    )).toEqual({ action: 'allow' })
    expect(decideHostAccess(
      'public.test',
      '/api/auth/login',
      config,
    )).toMatchObject({
      action: 'reject',
      statusCode: 404,
    })
    expect(decideHostAccess(
      'public.test',
      '/api/_auth/session',
      config,
    )).toMatchObject({
      action: 'reject',
      statusCode: 404,
    })
    expect(decideHostAccess(
      'admin.test',
      '/admin/login',
      config,
    )).toEqual({ action: 'allow' })
    expect(decideHostAccess(
      'admin.test',
      '/api/site-meta',
      config,
    )).toEqual({ action: 'allow' })
    expect(decideHostAccess(
      'admin.test',
      '/api/_auth/session',
      config,
    )).toMatchObject({
      action: 'reject',
      statusCode: 404,
    })
    expect(decideHostAccess(
      'admin.test',
      '/works',
      config,
    )).toMatchObject({
      action: 'reject',
      statusCode: 404,
    })
    expect(decideHostAccess(
      'unknown.test',
      '/api/health',
      config,
    )).toMatchObject({
      action: 'reject',
      statusCode: 421,
    })
  })

  it('allows only the public locale bundle shape on the admin host, preserving host isolation', () => {
    for (const locale of ['zh-CN', 'en']) {
      const path = `/_i18n/b72d7967/${locale}/messages.json`
      expect(decideHostAccess('admin.test', path, config)).toEqual({ action: 'allow' })
      expect(decideHostAccess('unknown.test', path, config)).toMatchObject({ action: 'reject', statusCode: 421 })
      expect(decideHostAccess('media.test', path, config)).toMatchObject({ action: 'reject', statusCode: 404 })
    }
    for (const path of ['/_i18n', '/_i18n/b72d7967/private/messages.json', '/_i18n/b72d7967/en/admin.json', '/_i18n/b72d7967/en/messages.json/extra']) {
      expect(decideHostAccess('admin.test', path, config)).toMatchObject({ action: 'reject', statusCode: 404 })
    }
  })

  it('allows E2E fake OSS endpoints only in test environment', () => {
    expect(decideHostAccess(
      'admin.test',
      '/api/e2e-fake-oss/test/run/original/id/token.png',
      config,
    )).toEqual({ action: 'allow' })
    expect(decideHostAccess(
      'admin.test',
      '/api/e2e-fake-media-control',
      config,
    )).toEqual({ action: 'allow' })
    expect(decideHostAccess(
      'media.test',
      '/api/e2e-fake-oss/test/run/web/id/image.webp',
      config,
    )).toEqual({ action: 'allow' })
    expect(decideHostAccess(
      'media.test',
      '/test/run/web/id/image.webp',
      config,
    )).toEqual({ action: 'allow' })
    expect(decideHostAccess(
      'media.test',
      '/works',
      config,
    )).toMatchObject({ action: 'reject', statusCode: 404 })

    const productionConfig = loadRuntimeConfig({
      cwd: temporaryDirectory(),
      env: {
        APP_ENV: 'production',
        PUBLIC_BASE_URL: 'https://public.example',
        ADMIN_BASE_URL: 'https://admin.example',
        MEDIA_BASE_URL: 'https://public-media.ditedog.com',
        OSS_UPLOAD_BASE_URL:
          'https://private-bucket.oss-cn-hangzhou.aliyuncs.com',
        DATABASE_FILE: '/srv/app/data.db',
        OSS_REGION: 'oss-cn-hangzhou',
        OSS_PRIVATE_BUCKET: 'private-bucket',
        OSS_PUBLIC_BUCKET: 'public-bucket',
        OSS_ENDPOINT: 'https://oss-cn-hangzhou-internal.aliyuncs.com',
        OSS_ACCESS_KEY_ID: 'test-access-key-id',
        OSS_ACCESS_KEY_SECRET: 'test-access-key-secret',
        ESA_SITE_ID: '1234567890',
        ESA_API_ENDPOINT: 'https://esa.cn-hangzhou.aliyuncs.com',
        SESSION_SECRET: 'test-only-session-secret-with-32-chars',
        POLICE_FILING_STATUS: 'not_applicable',
        TRUSTED_PROXY_CIDRS: '172.30.250.1/32,192.0.2.0/24',
      },
    })
    expect(decideHostAccess(
      'admin.example',
      '/api/e2e-fake-oss/test/run/original/id/token.png',
      productionConfig,
    )).toMatchObject({
      action: 'reject',
      statusCode: 404,
    })
    expect(decideHostAccess(
      'public-media.ditedog.com',
      '/api/e2e-fake-oss/test/run/web/id/image.webp',
      productionConfig,
    )).toMatchObject({ action: 'reject', statusCode: 404 })
  })
})

describe('safe logging', () => {
  it('redacts sensitive keys and sensitive strings in structured context', () => {
    const redacted = JSON.stringify(redactLogValue({
      password: 'plain-password',
      ownerContact: 'private-contact',
      target: 'https://oss.test/object?Signature=private-signature',
      detail: 'Cookie: session=test-session owner@example.invalid',
      message: 'AccessKeyId=test-key-id AccessKeySecret=test-key-secret',
      nested: {
        originalObjectKeys: ['private/object.jpg'],
        note: 'prod/original/asset/private.jpg',
      },
    }))

    expect(redacted).not.toContain('plain-password')
    expect(redacted).not.toContain('private-contact')
    expect(redacted).not.toContain('private-signature')
    expect(redacted).not.toContain('test-session')
    expect(redacted).not.toContain('owner@example.invalid')
    expect(redacted).not.toContain('test-key-id')
    expect(redacted).not.toContain('test-key-secret')
    expect(redacted).not.toContain('private/object.jpg')
    expect(redacted).not.toContain('prod/original/asset/private.jpg')
    expect(redacted).toContain('[REDACTED]')
  })

  it('redacts message strings before logging', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const message = [
      'request failed',
      'password=plain-password',
      'Bearer test-session',
      'Cookie: browser-session',
      'AccessKeyId=test-key-id',
      'AccessKeySecret=test-key-secret',
      'owner@example.invalid',
      'https://oss.test/prod/original/private.jpg?Signature=test-signature',
    ].join(' ')

    expect(redactLogText(message)).not.toContain('plain-password')
    safeLog('error', message, {
      detail: 'ownerContact=private-contact',
      requestBody: {
        characterName: 'private-name',
      },
    })

    const output = JSON.stringify(error.mock.calls)
    expect(output).not.toContain('plain-password')
    expect(output).not.toContain('test-session')
    expect(output).not.toContain('browser-session')
    expect(output).not.toContain('test-key-id')
    expect(output).not.toContain('test-key-secret')
    expect(output).not.toContain('owner@example.invalid')
    expect(output).not.toContain('test-signature')
    expect(output).not.toContain('private-contact')
    expect(output).not.toContain('private-name')
    expect(output).toContain('[REDACTED]')
    error.mockRestore()
  })
})
