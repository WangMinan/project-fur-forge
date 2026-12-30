import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
import { pnpmInvocation } from './pnpm-invocation.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const JSON_OUTPUT = 'app/assets/licenses/third-party-notices.json'
const SUMMARY_OUTPUT = 'app/assets/licenses/third-party-summary.json'
const TEXT_OUTPUT = 'public/THIRD_PARTY_NOTICES.txt'
const MANUAL_ASSETS = 'config/third-party-assets.json'

export function assertNoticePlatform(platform = process.platform, arch = process.arch) {
  if (platform !== 'linux' || arch !== 'x64') {
    throw new Error('Third-party notices must be generated and checked on linux/x64 to match the release image target.')
  }
}

function stableCompare(left, right) {
  const leftKey = `${left.name}\u0000${left.version}\u0000${left.source}`
  const rightKey = `${right.name}\u0000${right.version}\u0000${right.source}`
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0
}

function assertKnownLicense(license, name) {
  if (!license
    || /^(?:unknown|unlicensed|none|see license(?:\s+in\b.*)?)$/iu.test(license.trim())) {
    throw new Error(`Unknown license for ${name}.`)
  }
}

function npmNotices(licenseReport, readAsset) {
  const notices = []
  for (const [groupLicense, packages] of Object.entries(licenseReport)) {
    if (!Array.isArray(packages)) {
      throw new Error(`Invalid pnpm license group ${groupLicense}.`)
    }
    for (const pkg of packages) {
      let license = String(pkg.license ?? groupLicense).trim()
      const name = String(pkg.name ?? '').trim()
      let noticeText = null
      // This exact npm release omits package.json's license, but ships the Zlib
      // license. Verify every installed copy; other versions/bytes still fail closed.
      if (name === 'tosource' && pkg.versions?.length === 1 && pkg.versions[0] === '2.0.0-alpha.3'
        && pkg.paths?.length > 0) {
        for (const path of pkg.paths) {
          const content = readAsset(resolve(path, 'LICENSE'))
          if (createHash('sha256').update(content).digest('hex') !== '22cfaab2256435450e4375ef5593354cc3d53501f0ead3564336415b3909bae4') {
            throw new Error('Unverified tosource license bytes.')
          }
          noticeText = content.toString('utf8')
        }
        license = 'Zlib'
      }
      assertKnownLicense(license, name || 'unnamed package')
      if (!name || !Array.isArray(pkg.versions) || pkg.versions.length === 0) {
        throw new Error(`Incomplete pnpm license entry in ${groupLicense}.`)
      }
      for (const version of pkg.versions) {
        notices.push({
          name,
          version: String(version),
          license,
          repository: null,
          homepage: typeof pkg.homepage === 'string' ? pkg.homepage : null,
          copyright: [],
          noticeText,
          source: 'pnpm-prod',
          usage: name === '@seydx/node-av-ffmpeg-lgpl'
            ? 'Platform-specific FFmpeg executable provider npm package; separate from the Linux release-image binary registry.'
            : 'Installed production dependency in the generator environment snapshot; platform-selected optional packages are not a target Linux runtime claim.',
          artifactSha256: null,
          correspondingSourceUrl: null,
          sourceRevision: null,
          buildConfiguration: null,
          patches: [],
        })
      }
    }
  }
  return notices
}

function manualNotices(manualAssets, readAsset) {
  return manualAssets.map((asset) => {
    assertKnownLicense(asset.license, asset.name)
    const content = readAsset(asset.assetPath)
    return {
      name: asset.name,
      version: asset.version,
      license: asset.license,
      repository: null,
      homepage: asset.homepage,
      copyright: [],
      noticeText: asset.noticeText,
      source: 'manual-asset',
      usage: asset.usage,
      artifactSha256: createHash('sha256').update(content).digest('hex'),
      correspondingSourceUrl: asset.homepage,
      sourceRevision: null,
      buildConfiguration: null,
      patches: [],
    }
  })
}

export function buildThirdPartyNotices({
  licenseReport,
  manualAssets,
  readAsset,
}) {
  const notices = [
    ...npmNotices(licenseReport, readAsset),
    ...manualNotices(manualAssets, readAsset),
  ].sort(stableCompare)
  const identities = new Set()
  for (const notice of notices) {
    const identity = `${notice.source}\u0000${notice.name}\u0000${notice.version}`
    if (identities.has(identity)) {
      throw new Error(`Duplicate third-party notice ${notice.name}@${notice.version}.`)
    }
    identities.add(identity)
  }
  return notices
}

export function renderThirdPartyNoticesText(notices) {
  const lines = [
    'DITE DOG - THIRD-PARTY NOTICES',
    '',
    'Generated deterministically from the production dependencies installed in the generator environment and the reviewed asset registry.',
    'Platform-selected optional packages reflect that generator environment; this list is not the target Linux runtime closure.',
    'No Linux FFmpeg runtime-binary version, digest, source revision, patches, or build configuration is asserted until the release-image registry is completed.',
    '',
  ]
  for (const notice of notices) {
    lines.push(`${notice.name}@${notice.version}`)
    lines.push(`License: ${notice.license}`)
    lines.push(`Source class: ${notice.source}`)
    lines.push(`Usage: ${notice.usage}`)
    if (notice.homepage) lines.push(`Homepage: ${notice.homepage}`)
    if (notice.artifactSha256) lines.push(`Artifact SHA-256: ${notice.artifactSha256}`)
    if (notice.noticeText) lines.push(`Notice: ${notice.noticeText}`)
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

export function buildThirdPartyNoticeSummary(notices) {
  const packages = notices.filter(notice => notice.source === 'pnpm-prod')
  const licenseCounts = new Map()
  for (const notice of packages) {
    licenseCounts.set(
      notice.license,
      (licenseCounts.get(notice.license) ?? 0) + 1,
    )
  }
  const ffmpegPackage = packages.find(notice => notice.name === '@seydx/node-av-ffmpeg-lgpl')
  return {
    generatorScope: 'installed-production-snapshot',
    packageCount: packages.length,
    licenseCounts: [...licenseCounts.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([license, count]) => ({ license, count })),
    ffmpegPackage: ffmpegPackage
      ? {
          name: ffmpegPackage.name,
          version: ffmpegPackage.version,
          license: ffmpegPackage.license,
        }
      : null,
    assets: notices
      .filter(notice => notice.source === 'manual-asset')
      .map(notice => ({
        name: notice.name,
        version: notice.version,
        license: notice.license,
        homepage: notice.homepage,
        noticeText: notice.noticeText,
        usage: notice.usage,
      })),
  }
}

function loadPnpmLicenseReport() {
  const invocation = pnpmInvocation(['licenses', 'list', '--prod', '--json'])
  const output = execFileSync(
    invocation.command,
    invocation.args,
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  )
  return JSON.parse(output)
}

export function generateThirdPartyNoticeArtifacts() {
  const manualAssets = JSON.parse(readFileSync(resolve(ROOT, MANUAL_ASSETS), 'utf8'))
  const notices = buildThirdPartyNotices({
    licenseReport: loadPnpmLicenseReport(),
    manualAssets,
    readAsset: path => readFileSync(resolve(ROOT, path)),
  })
  return {
    json: `${JSON.stringify(notices, null, 2)}\n`,
    summary: `${JSON.stringify(buildThirdPartyNoticeSummary(notices), null, 2)}\n`,
    text: renderThirdPartyNoticesText(notices),
  }
}

function run() {
  assertNoticePlatform()
  const check = process.argv.slice(2).includes('--check')
  const artifacts = generateThirdPartyNoticeArtifacts()
  const outputs = [
    [JSON_OUTPUT, artifacts.json],
    [SUMMARY_OUTPUT, artifacts.summary],
    [TEXT_OUTPUT, artifacts.text],
  ]
  if (check) {
    const drift = outputs.filter(([path, expected]) => {
      try {
        return readFileSync(resolve(ROOT, path), 'utf8') !== expected
      }
      catch {
        return true
      }
    }).map(([path]) => path)
    if (drift.length > 0) {
      throw new Error(`Third-party notice drift: ${drift.join(', ')}`)
    }
    return
  }
  for (const [path, content] of outputs) {
    writeFileSync(resolve(ROOT, path), content)
  }
}

if (process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run()
}
