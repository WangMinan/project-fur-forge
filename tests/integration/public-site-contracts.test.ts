import { publicWorkAssetSources } from '../../server/utils/recipe/work-public-sources'
import type { ImageCompositions } from '../../shared/schemas/image-composition'
import { getManagedWork,
  updateManagedWork,
  createManagedWork,
  replaceManagedAdoptionCover,
  replaceManagedDesignSheet,
  replaceManagedStudioPhotos,
  updateManagedWorkPresentation } from '../../server/utils/service/work-management'
import { unpublishWork, checkWorkPublication, publishWork  } from '../../server/utils/runner/work-publication'
import { assetCompositions } from '../../server/utils/repository/work-composition-repository'
import {
  createHash,
  randomUUID,
} from 'node:crypto'
import {
  mkdtempSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import type Database from 'better-sqlite3'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest'
import { createSyntheticTransparentPng } from '../../scripts/oss-preflight-core.mjs'
import {
  migrateDatabase,
  openDatabase,
} from '../../server/utils/database'
import {
  createSqlitePublicSiteRepository,
} from '../../server/utils/repository/public-site-repository'
import { FakeMediaStorage } from '../helpers/fake-media-storage'
import { setPublicMediaCacheForTests } from '../../server/utils/public-media-cache'

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const NOW = Date.UTC(2026, 7, 2)
const MEDIA_BASE_URL = 'https://media.example.test'

let directory: string
let sqlite: Database.Database
let storage: FakeMediaStorage
let sequence = 1

function digest(content: Buffer) {
  return createHash('sha256').update(content).digest('hex')
}

function insertUser() {
  sqlite.prepare(`
    INSERT INTO users (
      id, username, password_hash, password_changed_at, created_at, updated_at
    ) VALUES (?, 'admin', 'hash', ?, ?, ?)
  `).run(USER_ID, NOW, NOW, NOW)
}

function insertCompletedUpload(
  ownerId: string,
  ownerVersion: number,
  assetId: string,
  role: 'adoption_cover' | 'design_sheet' | 'studio_photo',
  key: string,
  content: Buffer,
  width: number,
  height: number,
) {
  sqlite.prepare(`
    INSERT INTO upload_sessions (
      id, owner_type, owner_id, owner_version, media_role,
      private_object_key, expected_content_type, expected_bytes,
      expected_content_md5, expected_sha256, expected_width,
      expected_height, created_by, status, asset_id, version,
      created_at, expires_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'image/png', ?, ?, ?, ?, ?, ?,
              'COMPLETED', ?, 3, ?, ?, ?)
  `).run(
    randomUUID(),
    role.startsWith('home_hero_') ? 'site' : 'work',
    ownerId,
    ownerVersion,
    role,
    key,
    content.length,
    createHash('md5').update(content).digest('base64'),
    digest(content),
    width,
    height,
    USER_ID,
    assetId,
    NOW,
    NOW + 300_000,
    NOW + 1_000,
  )
}

async function createPublishedWork(input: {
  featured: boolean
  legacy?: boolean
  compositions?: ImageCompositions
  purpose?: 'adoption' | 'commission' | 'showcase'
  slug: string
  sortOrder: number
}) {
  const common = {
    slug: input.slug,
    characterName: input.slug === 'first-work' ? '团子' : '雪球',
    species: '犬科',
    sortOrder: input.sortOrder,
    featured: false,
  } as const
  const work = createManagedWork(sqlite, input.purpose === 'adoption'
    ? {
        ...common,
        purpose: 'adoption',
        adoptionStatus: 'available',
        priceCnyMinor: 100,
      }
    : {
        ...common,
        purpose: input.purpose ?? 'showcase',
      }, NOW + sequence++)
  const assetId = randomUUID()
  const content = createSyntheticTransparentPng()
  const key = `test/t19/original/${assetId}/source.png`
  sqlite.prepare(`
    INSERT INTO assets (
      id, role, status, private_object_key, sha256, byte_size,
      mime_type, width, height, created_at, updated_at
    ) VALUES (?, 'studio_photo', 'READY', ?, ?, ?,
              'image/png', 2400, 3200, ?, ?)
  `).run(assetId, key, digest(content), content.length, NOW, NOW)
  insertCompletedUpload(work.id, work.version, assetId, 'studio_photo', key, content, 2400, 3200)
  storage.seedPrivate(key, content, 'image/png', digest(content), {
    fileSize: content.length,
    format: 'png',
    height: 3200,
    orientation: 1,
    width: 2400,
  })
  let adoptionCoverAssetId: string | null = null
  let designAssetId: string | null = null
  if (input.purpose === 'adoption') {
    adoptionCoverAssetId = randomUUID()
    const coverKey = `test/t19/original/${adoptionCoverAssetId}/cover.png`
    sqlite.prepare(`
      INSERT INTO assets (
        id, role, status, private_object_key, sha256, byte_size,
        mime_type, width, height, created_at, updated_at
      ) VALUES (?, 'adoption_cover', 'READY', ?, ?, ?,
                'image/png', 3200, 1800, ?, ?)
    `).run(adoptionCoverAssetId, coverKey, digest(content), content.length, NOW, NOW)
    insertCompletedUpload(
      work.id,
      work.version,
      adoptionCoverAssetId,
      'adoption_cover',
      coverKey,
      content,
      3200,
      1800,
    )
    storage.seedPrivate(coverKey, content, 'image/png', digest(content), {
      fileSize: content.length,
      format: 'png',
      height: 1800,
      orientation: 1,
      width: 3200,
    })
    designAssetId = randomUUID()
    const designKey = `test/t19/original/${designAssetId}/design.png`
    sqlite.prepare(`
      INSERT INTO assets (
        id, role, status, private_object_key, sha256, byte_size,
        mime_type, width, height, created_at, updated_at
      ) VALUES (?, 'design_sheet', 'READY', ?, ?, ?,
                'image/png', 3200, 1800, ?, ?)
    `).run(designAssetId, designKey, digest(content), content.length, NOW, NOW)
    insertCompletedUpload(
      work.id,
      work.version,
      designAssetId,
      'design_sheet',
      designKey,
      content,
      3200,
      1800,
    )
    storage.seedPrivate(designKey, content, 'image/png', digest(content), {
      fileSize: content.length,
      format: 'png',
      height: 1800,
      orientation: 1,
      width: 3200,
    })
  }
  let current = replaceManagedStudioPhotos(sqlite, work.id, work.version, [{
    assetId,
    alt: `${work.characterName}出厂照`,
    primary: true,
    focalX: 0.5,
    focalY: 0.5,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    ...(input.compositions ? { compositions: input.compositions } : {}),
  }], NOW + sequence++)
  if (adoptionCoverAssetId) {
    current = replaceManagedAdoptionCover(
      sqlite,
      work.id,
      current.version,
      {
        assetId: adoptionCoverAssetId,
        alt: `${work.characterName}领养横版封面`,
        focalX: 0.5,
        focalY: 0.5,
        crop: { x: 0, y: 0, width: 1, height: 1 },
      },
      NOW + sequence++,
    )
  }
  if (designAssetId) {
    current = replaceManagedDesignSheet(sqlite, work.id, current.version, {
      assetId: designAssetId,
      alt: `${work.characterName}完整设定图`,
    }, NOW + sequence++)
  }
  if (input.featured) {
    current = updateManagedWorkPresentation(
      sqlite,
      work.id,
      current.version,
      { featured: true },
      NOW + sequence++,
    )
  }
  if (input.legacy) sqlite.prepare('UPDATE works SET image_composition_version=0 WHERE id=?').run(work.id)
  const published = await publishWork(
    sqlite,
    storage,
    work.id,
    current.version,
    USER_ID,
    NOW + sequence++,
  )
  expect(
    published.work.publicationStatus,
    JSON.stringify(published.operation),
  ).toBe('published')
  return {
    adoptionCoverAssetId,
    assetId,
    assetSha256: digest(content),
    designAssetId,
    workId: work.id,
  }
}

beforeEach(async () => {
  directory = mkdtempSync(resolve(tmpdir(), 'fur-forge-public-site-'))
  const databaseFile = resolve(directory, 'public-site.db')
  await migrateDatabase(databaseFile)
  sqlite = openDatabase(databaseFile).sqlite
  storage = new FakeMediaStorage()
  sequence = 1
  insertUser()
})

afterEach(() => {
  setPublicMediaCacheForTests()
  sqlite.close()
  rmSync(directory, { force: true, recursive: true })
})

describe('T19/T20 public repository contracts', () => {
  it('edits suit type on published works without reordering or republishing', async () => {
    const { workId } = await createPublishedWork({ slug: 'suit-test', purpose: 'commission', featured: false, sortOrder: 0 })
    const repo = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    const timestamps = () => sqlite.prepare('SELECT updated_at, published_at FROM works WHERE id = ?').get(workId)
    const before = timestamps()
    let work = getManagedWork(sqlite, workId)
    expect(repo.getWorkBySlug(work.slug)?.work).not.toHaveProperty('suitType')
    for (const suitType of ['fullsuit', 'partial', null] as const) {
      work = updateManagedWork(sqlite, work.id, work.version, {
        slug: work.slug, characterName: work.characterName, species: work.species,
        purpose: 'commission', featured: false, suitType,
      })
      expect(work).toMatchObject({ suitType, publicationStatus: 'published' })
      expect(repo.getWorkBySlug(work.slug)?.work.suitType).toBe(suitType ?? undefined)
      expect(timestamps()).toEqual(before)
    }
  })

  it('returns current-profile published works in manual, filtered and featured order', async () => {
    const second = await createPublishedWork({
      slug: 'second-work',
      sortOrder: 20,
      featured: true,
    })
    const first = await createPublishedWork({
      slug: 'first-work',
      sortOrder: 10,
      featured: true,
    })
    const draft = createManagedWork(sqlite, {
      slug: 'draft-work',
      characterName: '草稿',
      species: '犬科',
      purpose: 'showcase',
      sortOrder: 0,
      featured: false,
    }, NOW + sequence++)
    sqlite.prepare(`
      INSERT INTO asset_variants (
        id, asset_id, storage_scope, status, object_key, input_sha256,
        media_role, usage, width, height, format, quality, crop_identity,
        recipe_version, sha256, byte_size, created_at, updated_at
      ) VALUES (?, ?, 'PUBLIC', 'READY', ?, ?, 'studio_photo', 'work-card',
                480, 640, 'jpeg', 86, 'legacy', 'recipe-v1', ?, 10, ?, ?)
    `).run(
      randomUUID(),
      first.assetId,
      'test/t19/web/legacy-retired-field-marker.jpg',
      first.assetSha256,
      'c'.repeat(64),
      NOW,
      NOW,
    )

    const repository = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    const list = repository.listWorks()
    expect(list.items.map(item => item.work.slug)).toEqual([
      'first-work',
      'second-work',
    ])
    expect(list.resultCount).toBe(2)
    expect(repository.listWorks({ suitType: 'retired' }).items)
      .toHaveLength(2)
    expect(repository.listWorks({ q: '  团子  ' }).items.map(item => item.work.slug))
      .toEqual(['first-work'])
    expect(repository.listWorks({ q: ['团子'] })).toMatchObject({
      items: [],
      resultCount: 0,
    })
    expect(repository.listWorks({ purpose: 'retired' }).resultCount).toBe(2)
    expect(repository.listFeaturedWorks().items.map(item => item.work.slug))
      .toEqual(['second-work', 'first-work'])
    expect(repository.getWorkBySlug(draft.slug)).toBeNull()

    const detail = repository.getWorkBySlug('first-work')!
    expect(detail.media.card.sources.webp.map(item => item.width)).toEqual([
      480,
      768,
      1200,
    ])
    expect(detail.media.gallery[0]?.sources.webp.map(item => item.width)).toEqual([
      960,
      1600,
      2400,
    ])
    // FU-15/FU-19：详情不再提供上一件/下一件导航，也不再提供「继续浏览」。
    expect(detail).not.toHaveProperty('navigation')
    expect(detail).not.toHaveProperty('related')
    const visible = JSON.stringify(detail)
    expect(visible).not.toContain('legacy-retired-field-marker')
    expect(visible).not.toContain('/original/')
    expect(visible).not.toContain('watermarkProfile')
    expect(visible).not.toContain('variantId')
    expect(visible).toContain(MEDIA_BASE_URL)
    expect(second.workId).not.toBe(first.workId)

    expect(repository.listFeaturedWorks().items.map(item => item.work.slug))
      .toEqual([
        'second-work',
        'first-work',
      ])
    expect(repository.listFeaturedWorks().resultCount).toBe(2)

    await createPublishedWork({
      slug: 'published-after-first-read',
      sortOrder: 3,
      featured: false,
    })
    expect(repository.listWorks().items.map(item => item.work.slug))
      .toContain('published-after-first-read')
    sqlite.prepare(`
      UPDATE works SET publication_status = 'unpublished' WHERE id = ?
    `).run(second.workId)
    expect(repository.getWorkBySlug('second-work')).toBeNull()
    expect(repository.listWorks().items.map(item => item.work.slug))
      .not.toContain('second-work')
  })

  it('uses one complete recipe-v3 source set while recipe-v4 is incomplete', async () => {
    const legacy = await createPublishedWork({
      slug: 'legacy-recipe-work',
      legacy: true,
      sortOrder: 0,
      featured: false,
    })
    sqlite.prepare(`
      INSERT INTO asset_variants (
        id, asset_id, source_variant_id, storage_scope, status, object_key,
        input_sha256, media_role, usage, width, height, format, quality,
        crop_identity, recipe_version,
        sha256, byte_size, version, internal_error_code, created_at, updated_at
      )
      SELECT
        lower(hex(randomblob(16))), asset_id, source_variant_id, storage_scope,
        status, replace(object_key, '/recipe-v4/', '/recipe-v3/'), input_sha256,
        media_role, usage, width, height, format, quality, crop_identity,
        'recipe-v3', sha256, byte_size,
        version, internal_error_code, created_at, updated_at
      FROM asset_variants
      WHERE asset_id = ? AND recipe_version = 'recipe-v4'
    `).run(legacy.assetId)
    sqlite.prepare(`
      UPDATE asset_variants
      SET status = 'FAILED'
      WHERE asset_id = ? AND recipe_version = 'recipe-v4'
        AND id != (
          SELECT id FROM asset_variants
          WHERE asset_id = ? AND recipe_version = 'recipe-v4'
          ORDER BY usage, width, format
          LIMIT 1
        )
    `).run(legacy.assetId, legacy.assetId)

    const detail = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
      .getWorkBySlug('legacy-recipe-work')!
    const urls = [
      ...detail.media.card.sources.webp,
      ...detail.media.card.sources.fallback,
      ...detail.media.gallery.flatMap(item => [
        ...item.sources.webp,
        ...item.sources.fallback,
      ]),
    ].map(item => item.src)
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.every(url => url.includes('/recipe-v3/'))).toBe(true)
    expect(urls.some(url => url.includes('/recipe-v4/'))).toBe(false)
  })

  it('projects all three published purposes without private fields', async () => {
    const emptyRepository = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    expect(emptyRepository.listFeaturedWorks()).toEqual({
      items: [],
      resultCount: 0,
    })
    await createPublishedWork({
      slug: 'commission-purpose',
      sortOrder: 1,
      featured: false,
      purpose: 'commission',
    })
    await createPublishedWork({
      slug: 'adoption-purpose',
      sortOrder: 2,
      featured: false,
      purpose: 'adoption',
    })
    await createPublishedWork({
      slug: 'showcase-purpose',
      sortOrder: 3,
      featured: false,
      purpose: 'showcase',
    })

    const repository = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    // T35-F5：公开列表按发布时间倒序，越新的越靠前。
    // 三件作品按 commission → adoption → showcase 顺序发布，因此这里反序。
    expect(repository.listWorks().items.map(item => item.work.slug)).toEqual([
      'showcase-purpose',
      'adoption-purpose',
      'commission-purpose',
    ])
    expect(repository.getWorkBySlug('adoption-purpose')?.work).toEqual({
      id: expect.any(String),
      slug: 'adoption-purpose',
      characterName: '雪球',
      species: '犬科',
    })
    const adoptionList = repository.listAdoptions()
    expect(JSON.stringify(adoptionList)).not.toMatch(/"(?:price|minorUnits|priceCnyMinor)"/u)
    expect(repository.getWorkBySlug('adoption-purpose')?.adoption).toMatchObject({ priceCnyMinor: 100 })
    expect(sqlite.prepare('SELECT price_amount_minor FROM works WHERE slug = ?').get('adoption-purpose'))
      .toMatchObject({ price_amount_minor: 100 })
    expect(adoptionList).toMatchObject({
      availableCount: 1,
      resultCount: 1,
      items: [{
        work: {
          slug: 'adoption-purpose',
          adoptionStatus: 'available',
        },
        href: '/works/adoption-purpose',
      }],
    })
    expect(adoptionList.items[0]?.cover.sources.webp.map(item => item.width))
      .toEqual([960, 1600, 2400])
    expect(repository.listAdoptions({ q: '雪球' })).toMatchObject({
      items: [{ work: { slug: 'adoption-purpose' } }],
      resultCount: 1,
    })
    expect(repository.listAdoptions({ q: { invalid: true } })).toMatchObject({
      items: [],
      resultCount: 0,
      filter: { valid: false },
    })
    const adoptionDetail = repository.getWorkBySlug('adoption-purpose')
    expect(adoptionDetail?.media.designSheet?.assetId)
      .toBeTruthy()
    expect(adoptionDetail?.media.primaryAssetId)
      .toBe(adoptionDetail?.media.gallery[0]?.assetId)
    expect(adoptionDetail?.media.primaryAssetId)
      .not.toBe(adoptionDetail?.media.designSheet?.assetId)
    expect(adoptionDetail?.media.gallery).toHaveLength(1)

    expect(repository.getWorkBySlug('commission-purpose')?.media)
      .not.toHaveProperty('designSheet')
    expect(repository.getWorkBySlug('showcase-purpose')?.media)
      .not.toHaveProperty('designSheet')
    const serialized = JSON.stringify({
      adoptions: adoptionList,
      detail: adoptionDetail,
      works: repository.listWorks(),
    })
    expect(serialized).not.toContain('/original/')
    expect(serialized).not.toContain('ownerContact')
    expect(serialized).not.toContain('privateObjectKey')
  })

  it('projects artist and price independently by placement for both adoption states', async () => {
    await createPublishedWork({ slug: 'r13-projection', purpose: 'adoption', featured: false, sortOrder: 0 })
    const repository = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    for (const status of ['available', 'adopted']) {
      for (const artist of [null, '测试画师']) {
        for (const price of [null, 880050]) {
          sqlite.prepare("UPDATE works SET artist = ?, price_amount_minor = ?, price_currency = ?, adoption_status = ?, show_in_adoptions = 1 WHERE slug = 'r13-projection'")
            .run(artist, price, price === null ? null : 'CNY', status)
          const detail = repository.getWorkBySlug('r13-projection')!
          expect(detail.adoption).toEqual({ adoptionStatus: status, priceCnyMinor: price, ...(artist ? { artist } : {}) })
          const adoptions = repository.listAdoptions()
          expect(JSON.stringify(adoptions)).not.toMatch(/"(?:price|minorUnits|priceCnyMinor)"/u)
          expect(adoptions.items).toHaveLength(1)
          expect(adoptions.items[0]?.work.adoptionStatus).toBe(status)
          expect(adoptions.items[0]?.work.artist).toBe(artist ?? undefined)
          for (const data of [repository.listWorks(), repository.listFeaturedWorks(), repository.getHomeAggregate()]) {
            expect(JSON.stringify(data)).not.toMatch(/"(?:artist|price|minorUnits|priceCnyMinor)"/u)
          }
        }
      }
    }
  })

  it('uses the complete design sheet for adoption listings while keeping detail media separate', async () => {
    const created = await createPublishedWork({
      slug: 'three-media-adoption',
      sortOrder: 1,
      featured: false,
      purpose: 'adoption',
    })
    const repository = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    const listItem = repository.listAdoptions().items[0]
    const detail = repository.getWorkBySlug('three-media-adoption')

    expect(listItem?.cover.assetId).toBe(created.designAssetId)
    expect(detail?.media.primaryAssetId).toBe(created.assetId)
    expect(detail?.media.card.assetId).toBe(created.assetId)
    expect(detail?.media.designSheet?.assetId).toBe(created.designAssetId)
    expect(repository.listWorks().items).toHaveLength(1)
  })

})


describe('R6 independent composition and display settings', () => {
  it('publishes distinct 1:1, 4:5 and 3:4 outputs without changing full detail', async () => {
    const item = await createPublishedWork({ slug: 'composed-work', sortOrder: 0, featured: true, compositions: {
      'detail-thumbnail': { mode: 'crop', rect: { x: 0.2, y: 0, width: 0.4, height: 0.3 } },
      'work-catalog': { mode: 'crop', rect: { x: 0.1, y: 0, width: 0.8, height: 0.75 } },
    } })
    const repo = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    const detail = repo.getWorkBySlug('composed-work')!
    expect(detail.media.gallery[0]!.thumbnailSources!.webp.map(v => [v.width, v.height])).toEqual([[96,96],[192,192],[288,288]])
    expect(detail.media.card.sources.webp.map(v => v.width / v.height)).toEqual([0.8,0.8,0.8])
    expect(repo.listFeaturedWorks().items[0]!.card.sources.webp.map(v => v.width / v.height)).toEqual([0.75,0.75,0.75])
    expect(detail.media.gallery[0]!.sources.webp.at(-1)).toMatchObject({ width: 2400, height: 3200 })
    const thumb = storage.processCalls.find(call => call.objectKey.includes('/detail-thumbnail/'))!
    expect(thumb.process).toContain('crop,w_960,h_960,x_480,y_0')
    expect(storage.processCalls.filter(call => call.objectKey.includes('/detail/')).every(call => !call.process.includes('crop,'))).toBe(true)
    expect(checkWorkPublication(sqlite, item.workId).missingVariantCount).toBe(0)
  })

  it('keeps the cover source and four visibility combinations independent without changing sorting time', async () => {
    const item = await createPublishedWork({ slug: 'display-work', sortOrder: 0, featured: false, purpose: 'adoption' })
    const repo = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    const timestamp = sqlite.prepare('SELECT updated_at FROM works WHERE id=?').pluck().get(item.workId)
    const catalog = repo.listWorks().items[0]!.card.assetId
    for (const cover of [true, false]) for (const design of [true, false]) {
      const current = getManagedWork(sqlite, item.workId)
      updateManagedWorkPresentation(sqlite, item.workId, current.version, {
        showAdoptionCoverInDetail: cover, showDesignSheetInDetail: design, adoptionCoverSource: 'adoption_cover',
      }, NOW + sequence++)
      const detail = repo.getWorkBySlug('display-work')!
      expect(Boolean(detail.media.adoptionCover)).toBe(cover)
      expect(Boolean(detail.media.designSheet)).toBe(design)
      expect(detail.media.gallery).toHaveLength(1)
      expect(repo.listAdoptions().items[0]!.cover.assetId).toBe(item.adoptionCoverAssetId)
      expect(repo.listWorks().items[0]!.card.assetId).toBe(catalog)
      expect(sqlite.prepare('SELECT updated_at FROM works WHERE id=?').pluck().get(item.workId)).toBe(timestamp)
    }
  })

  it('rejects empty detail and preserves crops across metadata saves and source changes', async () => {
    const item = await createPublishedWork({ slug: 'retained-work', sortOrder: 0, featured: false, purpose: 'adoption' })
    let current = getManagedWork(sqlite, item.workId)
    await unpublishWork(sqlite, storage, item.workId, current.version, USER_ID, NOW + sequence++)
    current = getManagedWork(sqlite, item.workId)
    const photo = current.studioPhotos[0]!
    current = replaceManagedStudioPhotos(sqlite, item.workId, current.version, [{ ...photo, compositions: { 'detail-thumbnail': { mode: 'crop', rect: { x: 0, y: 0, width: 0.4, height: 0.3 } } } }])
    const saved = assetCompositions(sqlite, photo.assetId)
    current = replaceManagedStudioPhotos(sqlite, item.workId, current.version, [{ ...photo, alt: '新的图片说明' }])
    expect(assetCompositions(sqlite, photo.assetId)).toEqual(saved)
    current = updateManagedWorkPresentation(sqlite, item.workId, current.version, { showAdoptionCoverInDetail: false, showDesignSheetInDetail: false })
    expect(() => replaceManagedStudioPhotos(sqlite, item.workId, current.version, [])).toThrow(/至少保留/)
    expect(getManagedWork(sqlite, item.workId).version).toBe(current.version)
    current = updateManagedWorkPresentation(sqlite, item.workId, current.version, { showDesignSheetInDetail: true })
    current = replaceManagedStudioPhotos(sqlite, item.workId, current.version, [])
    expect(() => updateManagedWorkPresentation(sqlite, item.workId, current.version, { showDesignSheetInDetail: false })).toThrow(/至少保留/)
    expect(() => replaceManagedDesignSheet(sqlite, item.workId, current.version, { assetId: item.designAssetId!, alt: '设定', compositions: { 'home-featured': { mode: 'contain' } } })).toThrow(/不支持/)
  })

  it('opts an old work in only on composition edit and rejects incomplete or obsolete composition outputs', async () => {
    const item = await createPublishedWork({ slug: 'legacy-opt-in', sortOrder: 0, featured: true, legacy: true })
    const repo = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
    expect(repo.getWorkBySlug('legacy-opt-in')!.media.gallery[0]!.thumbnailSources).toBeUndefined()
    let current = getManagedWork(sqlite, item.workId)
    await unpublishWork(sqlite, storage, item.workId, current.version, USER_ID, NOW + sequence++)
    current = getManagedWork(sqlite, item.workId)
    const photo = current.studioPhotos[0]!
    current = replaceManagedStudioPhotos(sqlite, item.workId, current.version, [{ ...photo, alt: '旧模式说明' }])
    expect(current.imageCompositionVersion).toBe(0)
    current = replaceManagedStudioPhotos(sqlite, item.workId, current.version, [{ ...photo, compositions: { 'detail-thumbnail': null } }])
    expect(current.imageCompositionVersion).toBe(1)
    expect(assetCompositions(sqlite, photo.assetId)['home-featured']?.mode).toBe('crop')
    const result = await publishWork(sqlite, storage, item.workId, current.version, USER_ID, NOW + sequence++)
    expect(result.work.publicationStatus).toBe('published')
    expect(repo.getWorkBySlug('legacy-opt-in')!.media.gallery[0]!.thumbnailSources).toBeDefined()
    sqlite.prepare(`UPDATE asset_variants SET status='FAILED' WHERE asset_id=? AND usage='work-catalog' AND width=480`).run(item.assetId)
    expect(checkWorkPublication(sqlite, item.workId).missingVariantCount).toBeGreaterThan(0)
    expect(repo.getWorkBySlug('legacy-opt-in')).toBeNull()
  })
})


it('R6 validates auto sources and keeps adoption compositions independent', async () => {
  const item = await createPublishedWork({ slug: 'adoption-crops', sortOrder: 0, featured: false, purpose: 'adoption' })
  let current = getManagedWork(sqlite, item.workId)
  await unpublishWork(sqlite, storage, item.workId, current.version, USER_ID, NOW + sequence++)
  current = getManagedWork(sqlite, item.workId)
  if (current.purpose !== 'adoption') throw new Error('Expected adoption fixture')
  current = replaceManagedDesignSheet(sqlite, item.workId, current.version, { assetId: item.designAssetId!, alt: '完整设定', compositions: {
    'adoption-catalog': { mode: 'crop', rect: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 } },
    'home-adoption': { mode: 'crop', rect: { x: 0.3, y: 0.2, width: 0.6, height: 0.6 } },
  } })
  current = updateManagedWorkPresentation(sqlite, item.workId, current.version, { adoptionCoverSource: 'adoption_cover' })
  expect((await publishWork(sqlite, storage, item.workId, current.version, USER_ID, NOW + sequence++)).work.publicationStatus).toBe('published')
  const catalog = publicWorkAssetSources(sqlite, item.designAssetId!, 'adoption-catalog')!
  const home = publicWorkAssetSources(sqlite, item.designAssetId!, 'home-adoption')!
  expect(home.webp[0]!.src).not.toBe(catalog.webp[0]!.src)
  expect(home.webp[0]!.height).not.toBe(catalog.webp[0]!.height)
  const repo = createSqlitePublicSiteRepository(sqlite, MEDIA_BASE_URL)
  expect(repo.getWorkBySlug('adoption-crops')!.media.designSheet!.sources.webp.at(-1)).toMatchObject({ width: 2400, height: 1350 })
  sqlite.prepare(`UPDATE asset_variants SET status='FAILED' WHERE asset_id=? AND usage='adoption-catalog' AND width=768`).run(item.designAssetId)
  current = getManagedWork(sqlite, item.workId)
  expect(() => updateManagedWorkPresentation(sqlite, item.workId, current.version, { adoptionCoverSource: 'auto' })).toThrow(/来源不可用/)
  expect(getManagedWork(sqlite, item.workId).adoptionCoverSource).toBe('adoption_cover')
})
