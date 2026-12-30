import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function source(path: string) {
  return readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
}

function serviceNames(compose: string) {
  const section = compose.split('\nservices:\n')[1]?.split('\nvolumes:\n')[0] ?? ''
  return [...section.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gmu)].map(match => match[1])
}

describe('T52-E6 production deployment contract', () => {
  it('keeps Compose app-only, immutable, loopback-bound, and persistent', () => {
    const compose = source('docker-compose.yaml')
    expect(serviceNames(compose)).toEqual(['app'])
    expect(compose).toContain('image: ${APP_IMAGE_REF:?')
    expect(compose).toContain('- "127.0.0.1:3000:3000"')
    expect(compose).toContain('DATABASE_FILE: ${DATABASE_FILE:?')
    expect(compose).toContain('TRUSTED_PROXY_CIDRS: ${TRUSTED_PROXY_CIDRS:?')
    expect(compose).toContain('PREFLIGHT_EVIDENCE_DIR: /app/backups/production-preflight')
    expect(compose).toContain('- app-data:/app/data')
    expect(compose).toContain('- app-backups:/app/backups')
    expect(compose).toContain('read_only: true')
    expect(compose).toContain('restart: unless-stopped')
    expect(compose).toContain("headers:{host}")
    expect(compose).toContain("path:'/api/health/ready'")
    expect(compose).toContain('subnet: 172.30.250.0/24')
    expect(compose).not.toMatch(/^\s+build:/mu)
    expect(compose).not.toMatch(/^\s+(nginx|migrate):$/mu)
    expect(compose).not.toContain('443:443')
    expect(compose).not.toContain('TLS_CERT')
  })

  it('supports an HTTP bootstrap and a verified dual-port origin', () => {
    const template = source('deploy/nginx/app.conf.template')
    const connectionMap = source('deploy/nginx/00-connection-map.conf')
    const handbook = source(
      'agent_docs/需求1-兽装工作室主页/implementation/PRODUCTION-LAUNCH-HANDBOOK.md',
    )
    const activeLines = template
      .split('\n')
      .filter(line => !line.trimStart().startsWith('#'))
      .join('\n')
    const templatePlaceholders = [...new Set(
      template.match(/@@[A-Z_]+@@/gu) ?? [],
    )].sort()
    const handbookReplacements = [...new Set(
      [...handbook.matchAll(/s\/(@@[A-Z_]+@@)\//gu)]
        .map(match => match[1]!),
    )].sort()

    expect(template).toContain('/etc/nginx/conf.d/ditedog.conf')
    expect(connectionMap).toContain('/etc/nginx/conf.d/00-connection-map.conf')
    expect(template).toContain('server 127.0.0.1:3000;')
    expect(template).toContain('server_name @@MEDIA_HOST@@;')
    expect(template).toContain('server_name @@PUBLIC_HOST@@ @@ADMIN_HOST@@;')
    expect(template).toContain('proxy_set_header X-Forwarded-Proto https;')
    expect(template).toContain('proxy_set_header X-Forwarded-Port  443;')
    expect(template).toContain('error_page 502 503 504 = @backend_unavailable;')
    expect(template).toContain('proxy_intercept_errors off;')
    expect(template).toContain('proxy_hide_header X-Ditedog-Origin-Failure;')
    expect(template).toContain('add_header X-Ditedog-Origin-Failure backend-unavailable always;')
    expect(template).toContain('add_header Cache-Control no-store always;')
    expect(template).not.toContain('backend is not running on')
    expect(template.match(/return 421;/gu)).toHaveLength(2)
    expect(activeLines).not.toMatch(/listen\s+(?:\[::\]:)?80\b/u)
    expect(activeLines).toContain('listen 443 ssl default_server;')
    const bootstrap = template.split('\n')
      .filter(line => !line.endsWith('# ORIGIN_TLS'))
      .join('\n').replaceAll('# ORIGIN_HTTP ', '')
    expect(bootstrap).toContain('listen 80 default_server;')
    expect(bootstrap).not.toMatch(/ssl_certificate|listen 443/iu)
    expect(connectionMap).not.toMatch(/listen|server_name|ssl/iu)
    expect(handbookReplacements).toEqual(templatePlaceholders)
  })

  it.skipIf(process.platform === 'win32')('accepts only isolated DoH HTTP-01 alongside HTTPS origins', () => {
    execFileSync('bash', ['tests/fixtures/verify-http-origin.sh'])
  })

  it('serves challenges outside Nitro and checks both HTTPS hosts and renewal', () => {
    const template = source('deploy/nginx/app.conf.template')
    expect(template).toContain('location ^~ /.well-known/acme-challenge/')
    expect(template).toContain('try_files $uri =404;')
    expect(template).toContain('listen 443 ssl default_server;')
    expect(template.match(/ssl_reject_handshake on;/gu)).toHaveLength(2)
    expect(template).toContain('ssl_certificate /etc/letsencrypt/live/ditedog-origin/fullchain.pem;')
    const verifier = source('deploy/host/verify-http-origin.sh')
    expect(verifier).toContain('unexpected-host-listen-80')
    expect(verifier).toContain('--resolve "$exact_host:443:127.0.0.1"')
    expect(verifier).toContain('systemctl is-active --quiet ditedog-renew.timer')
    const service = source('deploy/host/ditedog-renew.service')
    expect(service).toContain('certbot renew --quiet --cert-name ditedog-origin')
    expect(service).toContain('nginx -t && /usr/bin/systemctl reload nginx')
    expect(source('deploy/host/ditedog-renew.timer')).toContain('Persistent=true')
  })

  it('keeps the production example intentionally blocked until real values exist', () => {
    const environment = source('.env.compose.example')
    expect(environment).toMatch(/^APP_IMAGE_REF=.*@sha256:0{64}$/mu)
    expect(environment).toContain('DATABASE_FILE=/app/data/studio.db')
    expect(environment).toContain('TRUSTED_PROXY_CIDRS=172.30.250.1/32,replace-me-with-current-esa-cidrs')
    expect(environment).not.toMatch(/^TLS_/mu)
    expect(environment).not.toMatch(/^APP_IMAGE_TAG=/mu)
  })

  it('deploys only the pinned runtime workspace alongside Nitro output', () => {
    const app = JSON.parse(source('package.json'))
    const runtime = JSON.parse(source('deploy/runtime/package.json'))
    const dockerfile = source('Dockerfile')
    expect(Object.keys(runtime.dependencies).sort()).toEqual([
      '@alicloud/esa20240910', '@alicloud/openapi-core', '@seydx/node-av-ffmpeg-lgpl',
      'ali-oss', 'better-sqlite3', 'drizzle-orm',
    ])
    for (const [name, version] of Object.entries(runtime.dependencies)) {
      expect(version).toBe('catalog:')
      expect(app.dependencies[name]).toBe(version)
    }
    expect(dockerfile).toContain('COPY deploy/runtime/package.json ./deploy/runtime/')
    const install = dockerfile.slice(dockerfile.indexOf('RUN pnpm install'), dockerfile.indexOf('RUN pnpm build'))
    expect(install).toContain('--frozen-lockfile')
    expect(install).toContain('--prefer-offline')
    expect(dockerfile).toContain('pnpm --filter=' + runtime.name + ' --prod deploy --prefer-offline')
    expect(dockerfile).not.toContain('deploy --legacy')
  })

  it('runs the published image as the non-root Node user', () => {
    const dockerfile = source('Dockerfile')
    const containerOps = source('scripts/container-ops.ts')
    const backupRetirement = source('server/utils/runner/r3-stage-a-backup-retirement.ts')
    const database = source('server/utils/database.ts')
    expect(dockerfile).toMatch(/^USER node$/mu)
    expect(dockerfile).not.toMatch(/apt-get install[^\n]*(?:nginx|certbot|cron)/iu)
    expect(dockerfile).toContain('scripts/esa-sdk.mjs')
    expect(dockerfile).toContain('/app/shared/utils/privacy-policy-readiness.mjs ./shared/utils/privacy-policy-readiness.mjs')
    expect(dockerfile).toContain('new EsaClient(')
    expect(dockerfile).toContain('new PurgeCachesRequest(')
    expect(containerOps).toContain('confirmation: values.confirm')
    expect(containerOps).toContain("case 'upgrade-site-display-v2':")
    expect(containerOps).toContain("import('./site-display-upgrade-options')")
    expect(containerOps).toContain("case 'r3-stage-a-cleanup':")
    expect(containerOps).toContain("import('./r3-stage-a-cleanup')")
    expect(containerOps).toContain("case 'r3-stage-a-prune-backups':")
    expect(containerOps).toContain("import('./r3-stage-a-prune-backups')")
    expect(dockerfile).toContain('esbuild scripts/container-ops.ts')
    expect(backupRetirement).toContain("resolve('/app/backups')")
    expect(backupRetirement).toContain("resolve(dirname(databaseFile), 'backups')")
    expect(containerOps).not.toContain('return-photo-publication')
    expect(database).toContain("PRODUCTION_DATABASE_DIRECTORY = '/app/data'")
    expect(database).toContain('posix.dirname(databaseFile) !== PRODUCTION_DATABASE_DIRECTORY')
  })

  it('documents the one-time R3-A cleanup before Contract migration and backup retirement', () => {
    const deployment = source('docs/DEPLOYMENT.md')
    const stageA = deployment
      .split('### 4.1 需求3 R3-A 一次性永久退役\n')[1]
      ?.split('### 4.2 普通镜像更新\n')[0] ?? ''
    const cleanup = 'node ops/ops.mjs r3-stage-a-cleanup --environment-prefix prod/'
    const migrate = 'node ops/ops.mjs migrate'
    const cleanBackup = 'node ops/ops.mjs backup --output "$CLEAN_BACKUP"'
    const prune = 'node ops/ops.mjs r3-stage-a-prune-backups'

    expect(deployment).toContain('--confirm "DELETE R3-A RETIRED MEDIA"')
    expect(deployment).toContain('--confirm "DELETE R3-A OLD APP BACKUPS"')
    expect(stageA.indexOf(cleanup)).toBeLessThan(stageA.indexOf(migrate))
    expect(stageA.indexOf(migrate)).toBeLessThan(stageA.indexOf(cleanBackup))
    expect(stageA.indexOf(cleanBackup)).toBeLessThan(stageA.indexOf(prune))
  })

  it('keeps R3-A importable commands free of direct-execution side effects', () => {
    const cleanup = source('scripts/r3-stage-a-cleanup.ts')
    const cleanupCli = source('scripts/r3-stage-a-cleanup-cli.ts')
    const prune = source('scripts/r3-stage-a-prune-backups.ts')
    const pruneCli = source('scripts/r3-stage-a-prune-backups-cli.ts')
    const packageJson = source('package.json')

    for (const importableModule of [cleanup, prune]) {
      expect(importableModule).not.toContain('import.meta.url')
      expect(importableModule).not.toContain('process.stdout.write')
      expect(importableModule).not.toContain('process.exitCode')
    }
    expect(cleanupCli).toContain('runR3StageACleanupCli()')
    expect(pruneCli).toContain('runR3StageABackupPruneCli()')
    expect(packageJson).toContain('tsx scripts/r3-stage-a-cleanup-cli.ts')
    expect(packageJson).toContain('tsx scripts/r3-stage-a-prune-backups-cli.ts')
  })

  it('ships one v2 upgrade parser through pnpm and the frozen deployment image', () => {
    const packageJson = source('package.json')
    const localUpgrade = source('scripts/upgrade-site-display-v2.ts')
    const containerOps = source('scripts/container-ops.ts')
    const deployment = source('docs/DEPLOYMENT.md')
    const handbook = source(
      'agent_docs/需求1-兽装工作室主页/implementation/PRODUCTION-LAUNCH-HANDBOOK.md',
    )

    expect(packageJson).toContain('"media:upgrade-site-display-v2"')
    expect(localUpgrade).toContain("from './site-display-upgrade-options'")
    expect(containerOps).toContain("import('./site-display-upgrade-options')")
    for (const document of [deployment, handbook]) {
      expect(document).toContain('node ops/ops.mjs upgrade-site-display-v2 --scope all')
      expect(document).toContain('--scope all --no-dry-run')
    }
  })

  it('keeps publication manual and exercises the target deployment shape in CI', () => {
    const quality = source('.github/workflows/quality.yml')
    const release = source('.github/workflows/release-image.yml')
    const releaseTests = source('scripts/run-release-tests.mjs')
    const preflight = source('scripts/oss-preflight.mjs')
    const dependabot = source('.github/dependabot.yml')
    expect(quality).toContain('Generate ephemeral commission keys for deployment smoke\n        id: smoke_keys')
    expect(quality).toContain("Clean deployment smoke resources\n        if: always() && steps.smoke_keys.outcome == 'success'")
    expect(release).toContain('workflow_dispatch:')
    expect(release).toContain('PUBLISH_GATE_E_IMAGE')
    expect(release).toContain('if [[ "${GITHUB_REF}" != "refs/heads/main" ]]')
    expect(release).toContain('--arg commit "${GITHUB_SHA}"')
    expect(release).toContain('"${REQUESTED_TAG}" == "latest"')
    expect(release).toContain('type=raw,value=latest')
    expect(release).toContain('imageRef: $image_ref')
    expect(release).toContain('APP_IMAGE_REF=${image_ref}')
    expect(release).not.toContain('frozen_sha:')
    expect(release).not.toContain('REQUESTED_SHA')
    expect(release).toContain('steps.build.outputs.digest')
    expect(release).toContain('release: true')
    expect(release).toContain('  quality:\n    needs:\n      - authorize')
    expect(release).toContain('  publish:\n    name: publish\n    needs:\n      - quality')
    expect(release).toContain('DOCKER_BUILD_RECORD_UPLOAD: false')
    expect(release).not.toMatch(/^\s+push:$/mu)
    expect(release).not.toContain('push:\n    tags:')
    expect(quality).toContain("paths-ignore:\n      - '**/*.md'")
    expect(quality).toContain('run: pnpm lint')
    expect(quality).toContain('run: pnpm typecheck')
    expect(quality).toContain('run: pnpm test:core')
    expect(quality).toContain('run: pnpm test:release')
    expect(quality).toContain('RELEASE_PRODUCTION_VERIFIED_BY_IMAGE: "1"')
    expect(quality).toContain('google-chrome --version')
    expect(quality).not.toContain('playwright install --with-deps chromium')
    expect(quality).toContain('data-testid="public-home"')
    expect(quality).toContain('data-testid="admin-login"')
    expect(releaseTests).toContain("process.env.RELEASE_PRODUCTION_VERIFIED_BY_IMAGE !== '1'")
    expect(preflight).not.toContain('oss-write-prefix-overreach-denied')
    expect(preflight).not.toContain('outside-allowed-prefix')
    expect(quality).toContain('Upload failed release-test artifacts')
    expect(quality).toContain('retention-days: 3')
    expect(quality).toContain('DOCKER_BUILD_RECORD_UPLOAD: false')
    expect(quality).toContain('scope=release-image')
    expect(quality).not.toContain('run: pnpm test:e2e')
    expect(quality).toContain('node ops/ops.mjs restore-verify')
    expect(quality).toContain('node ops/ops.mjs recover-operations')
    expect(quality).toContain('node ops/ops.mjs reset-admin-password')
    expect(quality).toContain('--confirm RESET_SINGLE_ADMIN_PASSWORD')
    expect(quality).toContain('project-fur-forge:rollback-candidate')
    expect(quality).toContain('test "${old_image}" != "${candidate_image}"')
    expect(quality).toContain('nginx:1.30.4')
    expect(quality).toContain('docker exec fur-forge-nginx-test nginx -s reload')
    expect(quality).toContain("'Origin: https://admin.test.invalid'")
    expect(quality).toContain('http://127.0.0.1/api/auth/logout')
    expect(dependabot.match(/interval: monthly/gu)).toHaveLength(3)
    expect(dependabot.match(/open-pull-requests-limit: 1/gu)).toHaveLength(3)
    expect(dependabot.match(/rebase-strategy: disabled/gu)).toHaveLength(3)
  })
})
