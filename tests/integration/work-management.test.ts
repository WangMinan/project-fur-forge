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
import {
  createWorkRequestSchema,
  managedWorkDtoSchema,
  replaceDesignSheetRequestSchema,
  replaceStudioPhotosRequestSchema,
} from '../../shared/schemas/work'
import {
  migrateDatabase,
  openDatabase,
} from '../../server/utils/database'
import {
  createManagedWork,
  deleteManagedWork,
  getManagedWork,
  getPublicSafeWorkPreview,
  listFeaturedManagedWorks,
  listManagedWorks,
  replaceManagedDesignSheet,
  replaceManagedStudioPhotos,
  saveFeaturedManagedWorkOrder,
  updateManagedWork,
  updateManagedWorkPresentation,
} from '../../server/utils/service/work-management'
import { generatePublicVariants } from '../../server/utils/recipe/media-recipe'
import { createSyntheticTransparentPng } from '../../scripts/oss-preflight-core.mjs'
import { FakeMediaStorage } from '../helpers/fake-media-storage'

const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const NOW = Date.UTC(2026, 7, 1)

let directory: string
let sqlite: Database.Database

const workInput = {
  slug: 'tuan-zi',
  characterName: '团子',
  species: '犬科',
  purpose: 'showcase' as const,
  sortOrder: 10,
  featured: false,
}

function insertUser() {
  sqlite.prepare(`
    INSERT INTO users (
      id, username, password_hash, password_changed_at, created_at, updated_at
    ) VALUES (?, 'admin', 'hash', ?, ?, ?)
  `).run(USER_ID, NOW, NOW, NOW)
}

function insertReadyWorkAsset(
  workId: string,
  workVersion: number,
  assetId: string,
  role: 'design_sheet' | 'studio_photo',
  dimensions?: { height: number, width: number },
) {
  const width = dimensions?.width ?? (role === 'studio_photo' ? 2400 : 3000)
  const height = dimensions?.height ?? (role === 'studio_photo' ? 3000 : 2400)
  const sha = assetId.replaceAll('-', '').padEnd(64, 'a').slice(0, 64)
    .replaceAll(/[^0-9a-f]/gu, 'a')
  const key = `test/t17-fixture/original/${assetId}/source.png`
  sqlite.prepare(`
    INSERT INTO assets (
      id, role, status, private_object_key, sha256, byte_size,
      mime_type, width, height, created_at, updated_at
    ) VALUES (?, ?, 'READY', ?, ?, 1024,
              'image/png', ?, ?, ?, ?)
  `).run(assetId, role, key, sha, width, height, NOW, NOW)
  sqlite.prepare(`
    INSERT INTO upload_sessions (
      id, owner_type, owner_id, owner_version, media_role,
      private_object_key, expected_content_type, expected_bytes,
      expected_content_md5, expected_sha256, expected_width,
      expected_height, created_by, status, asset_id, version,
      created_at, expires_at, updated_at
    ) VALUES (?, 'work', ?, ?, ?, ?, 'image/png', 1024,
              'AAAAAAAAAAAAAAAAAAAAAA==', ?, ?, ?, ?, 'COMPLETED', ?, 3,
              ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    workId,
    workVersion,
    role,
    key,
    sha,
    width,
    height,
    USER_ID,
    assetId,
    NOW,
    NOW + 300_000,
    NOW + 1_000,
  )
  return key
}

function insertReadyPhoto(workId: string, workVersion: number, assetId: string) {
  return insertReadyWorkAsset(
    workId,
    workVersion,
    assetId,
    'studio_photo',
  )
}

function addPortraitPhoto(work: { id: string, version: number }, now: number) {
  const assetId = crypto.randomUUID()
  insertReadyPhoto(work.id, work.version, assetId)
  return replaceManagedStudioPhotos(
    sqlite,
    work.id,
    work.version,
    [photo(assetId, true, '竖版出厂照')],
    now,
  )
}

function createFeaturedWork(
  input: typeof workInput & { characterName?: string, slug: string },
  now: number,
) {
  const created = createManagedWork(sqlite, { ...input, featured: false }, now)
  const withPhoto = addPortraitPhoto(created, now + 1)
  return updateManagedWorkPresentation(
    sqlite,
    created.id,
    withPhoto.version,
    { featured: true },
    now + 2,
  )
}

function photo(assetId: string, primary: boolean, alt: string) {
  return {
    assetId,
    alt,
    primary,
    focalX: 0.25,
    focalY: 0.75,
    crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
  }
}

beforeEach(async () => {
  directory = mkdtempSync(resolve(tmpdir(), 'fur-forge-work-'))
  const databaseFile = resolve(directory, 'work.db')
  await migrateDatabase(databaseFile)
  sqlite = openDatabase(databaseFile).sqlite
  insertUser()
})

afterEach(() => {
  sqlite.close()
  rmSync(directory, { force: true, recursive: true })
})

describe('T22 work management', () => {
  it('saves public artist credit, preserves omitted updates and clears explicit blanks or non-adoption purpose', () => {
    const input = { ...workInput, purpose: 'adoption' as const, adoptionStatus: 'available' as const, priceCnyMinor: 880050 }
    let work = createManagedWork(sqlite, createWorkRequestSchema.parse({ ...input, artist: '  测试画师  ' }))
    expect(work).toMatchObject({ artist: '测试画师', priceCnyMinor: 880050 })
    expect(listManagedWorks(sqlite)).toEqual(expect.arrayContaining([expect.objectContaining({ id: work.id, artist: '测试画师' })]))
    work = updateManagedWork(sqlite, work.id, work.version, { ...input, adoptionStatus: 'adopted' })
    expect(work).toMatchObject({ artist: '测试画师', adoptionStatus: 'adopted', priceCnyMinor: 880050 })
    work = updateManagedWork(sqlite, work.id, work.version, createWorkRequestSchema.parse({ ...input, artist: '  ' }))
    expect(work).toMatchObject({ artist: null })
    work = updateManagedWork(sqlite, work.id, work.version, { ...input, artist: '测试画师' })
    work = updateManagedWork(sqlite, work.id, work.version, workInput)
    expect(work).not.toHaveProperty('artist')
    expect(sqlite.prepare('SELECT artist FROM works WHERE id = ?').get(work.id)).toEqual({ artist: null })
    expect(createWorkRequestSchema.safeParse({ ...workInput, artist: '不适用' }).success).toBe(false)
    expect(createWorkRequestSchema.safeParse({ ...input, artist: 'a'.repeat(101) }).success).toBe(false)
  })
  it('uses the live management DTO without leaking private identities or adoption fields', () => {
    const created = createManagedWork(sqlite, { ...workInput, sortOrder: undefined }, NOW)
    const dto = getManagedWork(sqlite, created.id)
    expect(dto.sortOrder).toBe(0)
    expect(dto).not.toHaveProperty('adoptionStatus')
    expect(dto).not.toHaveProperty('priceCnyMinor')
    expect(dto).not.toHaveProperty('originalObjectKeys')
    expect(managedWorkDtoSchema.safeParse({ ...dto, originalObjectKeys: ['test/private'] }).success).toBe(false)
  })

  it('creates, lists, reads and updates a private draft with optimistic versions', () => {
    const created = createManagedWork(sqlite, workInput, NOW)
    expect(created).toMatchObject({
      version: 1,
      publicationStatus: 'draft',
      studioPhotos: [],
      sortOrder: 0,
      featured: false,
    })
    expect(listManagedWorks(sqlite)).toEqual([
      expect.objectContaining({
        id: created.id,
        studioPhotoCount: 0,
        primaryAssetId: null,
      }),
    ])
    expect(getManagedWork(sqlite, created.id)).toEqual(created)

    const withPhoto = addPortraitPhoto(created, NOW + 500)
    const updated = updateManagedWork(
      sqlite,
      created.id,
      withPhoto.version,
      {
        ...workInput,
        slug: 'tuan-zi-v2',
        purpose: 'commission',
        sortOrder: 2,
        featured: true,
      },
      NOW + 1_000,
    )
    expect(updated).toMatchObject({
      version: 3,
      slug: 'tuan-zi-v2',
      purpose: 'commission',
      sortOrder: 0,
      featured: true,
    })
    expect(() => updateManagedWork(
      sqlite,
      created.id,
      1,
      workInput,
    )).toThrow(/stale/u)
  })

  it('updates presentation and basic fields on a published work while keeping media locked', () => {
    createFeaturedWork({
      ...workInput,
      slug: 'occupied-featured-order',
      sortOrder: 0,
    }, NOW - 1)
    const work = addPortraitPhoto(createManagedWork(sqlite, workInput, NOW), NOW + 1)
    sqlite.prepare(`
      UPDATE works SET publication_status = 'published' WHERE id = ?
    `).run(work.id)

    const updated = updateManagedWorkPresentation(sqlite, work.id, work.version, {
      sortOrder: 0,
      featured: true,
    }, NOW + 1)
    expect(updated).toMatchObject({
      version: 3,
      publicationStatus: 'published',
      sortOrder: 1,
      featured: true,
    })
    expect(() => updateManagedWorkPresentation(sqlite, work.id, 1, {
      sortOrder: 4,
      featured: false,
    })).toThrow(/stale/u)
    const renamed = updateManagedWork(
      sqlite,
      work.id,
      updated.version,
      { ...workInput, characterName: '在线改名' },
    )
    expect(renamed).toMatchObject({ characterName: '在线改名', publicationStatus: 'published' })
    expect(() => replaceManagedStudioPhotos(sqlite, work.id, renamed.version, []))
      .toThrow(expect.objectContaining({ reason: 'WORK_PUBLISHED_READONLY' }))
    expect(() => updateManagedWork(sqlite, work.id, renamed.version, {
      ...workInput, purpose: 'adoption', adoptionStatus: 'available', priceCnyMinor: null,
    })).toThrow(expect.objectContaining({ reason: 'WORK_PURPOSE_MEDIA_REQUIRED' }))
  })

  it('requires a portrait studio photo before and while a work is featured', () => {
    const work = createManagedWork(sqlite, {
      ...workInput,
      slug: 'portrait-required',
    }, NOW)
    const landscapeId = crypto.randomUUID()
    insertReadyWorkAsset(
      work.id,
      work.version,
      landscapeId,
      'studio_photo',
      { width: 3000, height: 2400 },
    )
    const landscapeOnly = replaceManagedStudioPhotos(
      sqlite,
      work.id,
      work.version,
      [photo(landscapeId, true, '横版出厂照')],
      NOW + 1,
    )
    expect(listManagedWorks(sqlite)[0]?.portraitStudioPhotoAssetId).toBeNull()
    expect(() => updateManagedWorkPresentation(
      sqlite,
      work.id,
      landscapeOnly.version,
      { featured: true },
      NOW + 2,
    )).toThrowError(expect.objectContaining({
      reason: 'FEATURED_PORTRAIT_PHOTO_REQUIRED',
    }))

    const portraitId = crypto.randomUUID()
    insertReadyPhoto(work.id, landscapeOnly.version, portraitId)
    const withPortrait = replaceManagedStudioPhotos(
      sqlite,
      work.id,
      landscapeOnly.version,
      [photo(portraitId, true, '竖版出厂照')],
      NOW + 3,
    )
    const featured = updateManagedWorkPresentation(
      sqlite,
      work.id,
      withPortrait.version,
      { featured: true },
      NOW + 4,
    )
    expect(() => replaceManagedStudioPhotos(
      sqlite,
      work.id,
      featured.version,
      [photo(landscapeId, true, '横版出厂照')],
      NOW + 5,
    )).toThrowError(expect.objectContaining({
      reason: 'FEATURED_PORTRAIT_PHOTO_REQUIRED',
    }))
  })

  it('appends, compacts, normalizes and atomically reorders featured works', () => {
    const created = Array.from({ length: 5 }, (_, index) => createFeaturedWork(
      {
        ...workInput,
        slug: `featured-${index}`,
        characterName: `精选 ${index}`,
        sortOrder: 99 - index,
      },
      NOW + index,
    ))
    expect(created.map(work => work.sortOrder)).toEqual([0, 1, 2, 3, 4])

    const sixth = addPortraitPhoto(createManagedWork(sqlite, {
      ...workInput,
      slug: 'featured-sixth',
    }, NOW + 5), NOW + 6)
    expect(() => updateManagedWorkPresentation(
      sqlite,
      sixth.id,
      sixth.version,
      { featured: true },
      NOW + 7,
    )).toThrowError(expect.objectContaining({ reason: 'FEATURED_LIMIT_REACHED' }))

    const before = listFeaturedManagedWorks(sqlite)
    const reordered = saveFeaturedManagedWorkOrder(sqlite, before.toReversed()
      .map(work => ({ id: work.id, expectedVersion: work.version })), NOW + 10)
    expect(reordered.map(work => work.slug)).toEqual([
      'featured-4',
      'featured-3',
      'featured-2',
      'featured-1',
      'featured-0',
    ])
    expect(reordered.map(work => work.sortOrder)).toEqual([0, 1, 2, 3, 4])

    expect(() => saveFeaturedManagedWorkOrder(sqlite, before.map(work => ({
      id: work.id,
      expectedVersion: work.version,
    })), NOW + 11)).toThrowError(expect.objectContaining({
      reason: 'FEATURED_ORDER_CONFLICT',
    }))

    const removed = updateManagedWorkPresentation(
      sqlite,
      reordered[1]!.id,
      reordered[1]!.version,
      { featured: false },
      NOW + 12,
    )
    expect(removed).toMatchObject({ featured: false, sortOrder: 0 })
    expect(listFeaturedManagedWorks(sqlite).map(work => work.sortOrder))
      .toEqual([0, 1, 2, 3])

    sqlite.prepare('UPDATE works SET sort_order = 8 WHERE featured = 1').run()
    const sparse = listFeaturedManagedWorks(sqlite)
    updateManagedWorkPresentation(
      sqlite,
      sparse[0]!.id,
      sparse[0]!.version,
      { featured: true },
      NOW + 13,
    )
    expect(listFeaturedManagedWorks(sqlite).map(work => work.sortOrder))
      .toEqual([0, 1, 2, 3])
  })

  it('creates and updates all purposes while preserving the adoption matrix', () => {
    const commission = createManagedWork(sqlite, {
      ...workInput,
      slug: 'commission-work',
      purpose: 'commission',
    }, NOW)
    const adoption = createManagedWork(sqlite, {
      ...workInput,
      slug: 'adoption-work',
      purpose: 'adoption',
      adoptionStatus: 'available',
      priceCnyMinor: 1,
      sortOrder: 0,
      featured: false,
    }, NOW + 1)

    expect(commission).toMatchObject({
      purpose: 'commission',
    })
    expect(adoption).toMatchObject({
      purpose: 'adoption',
      adoptionStatus: 'available',
      priceCnyMinor: 1,
      sortOrder: 0,
      featured: false,
    })
    expect(listManagedWorks(sqlite).map(work => work.slug)).toEqual([
      'adoption-work',
      'commission-work',
    ])

    const showcased = updateManagedWork(sqlite, adoption.id, 1, {
      ...workInput,
      slug: 'adoption-became-showcase',
      purpose: 'showcase',
      sortOrder: 0,
    }, NOW + 2)
    expect(showcased).toMatchObject({
      version: 2,
      purpose: 'showcase',
      sortOrder: 0,
    })
    expect(showcased).not.toHaveProperty('adoptionStatus')
    expect(sqlite.prepare(`
      SELECT adoption_status, price_amount_minor, price_currency
      FROM works WHERE id = ?
    `).get(adoption.id)).toEqual({
      adoption_status: null,
      price_amount_minor: null,
      price_currency: null,
    })

    const adoptedAgain = updateManagedWork(sqlite, adoption.id, 2, {
      ...workInput,
      slug: 'showcase-became-adoption',
      purpose: 'adoption',
      adoptionStatus: 'adopted',
      priceCnyMinor: null,
      sortOrder: 4,
    }, NOW + 3)
    expect(adoptedAgain).toMatchObject({
      version: 3,
      purpose: 'adoption',
      adoptionStatus: 'adopted',
      priceCnyMinor: null,
    })
  })

  it('returns a readable conflict before leaving an adoption design sheet behind', () => {
    const work = createManagedWork(sqlite, {
      ...workInput,
      slug: 'adoption-with-design',
      purpose: 'adoption',
      adoptionStatus: 'available',
      priceCnyMinor: null,
    }, NOW)
    const assetId = crypto.randomUUID()
    sqlite.prepare(`
      INSERT INTO assets (
        id, role, status, private_object_key, sha256, byte_size,
        mime_type, width, height, created_at, updated_at
      ) VALUES (?, 'design_sheet', 'READY', ?, ?, 1024,
                'image/png', 1600, 900, ?, ?)
    `).run(
      assetId,
      `test/t22/original/${assetId}.png`,
      'a'.repeat(64),
      NOW,
      NOW,
    )
    sqlite.prepare(`
      INSERT INTO work_assets (work_id, asset_id, role, position)
      VALUES (?, ?, 'design_sheet', 0)
    `).run(work.id, assetId)

    expect(() => updateManagedWork(sqlite, work.id, 1, {
      ...workInput,
      slug: 'adoption-with-design',
      purpose: 'showcase',
    })).toThrow(/Remove adoption-only media/u)
    expect(getManagedWork(sqlite, work.id).purpose).toBe('adoption')
  })

  it('deletes only a non-published work, cleans public variants and retains private originals', async () => {
    const storage = new FakeMediaStorage()
    const work = createManagedWork(sqlite, workInput, NOW)
    const assetId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const privateKey = insertReadyPhoto(work.id, work.version, assetId)
    storage.seedPrivate(privateKey, createSyntheticTransparentPng(), 'image/png')
    const attached = replaceManagedStudioPhotos(
      sqlite,
      work.id,
      work.version,
      [photo(assetId, true, '待删除作品出厂照')],
      NOW + 1_000,
    )
    await generatePublicVariants(
      sqlite,
      storage,
      assetId,
      ['work-card'],
      NOW + 2_000,
    )

    await expect(deleteManagedWork(
      sqlite,
      storage,
      work.id,
      attached.version,
      USER_ID,
      NOW + 3_000,
    )).resolves.toEqual({ id: work.id })
    expect(listManagedWorks(sqlite)).toEqual([])
    expect(sqlite.prepare('SELECT count(*) FROM assets WHERE id = ?')
      .pluck().get(assetId)).toBe(1)
    expect(sqlite.prepare(`
      SELECT count(*) FROM asset_variants
      WHERE asset_id = ? AND storage_scope = 'PUBLIC'
    `).pluck().get(assetId)).toBe(0)
    expect(storage.deletedPublicKeys).toHaveLength(6)
  })

  it('requires a published work to be unpublished before deletion', async () => {
    const storage = new FakeMediaStorage()
    const work = createManagedWork(sqlite, workInput, NOW)
    sqlite.prepare(`
      UPDATE works SET publication_status = 'published' WHERE id = ?
    `).run(work.id)

    await expect(deleteManagedWork(
      sqlite,
      storage,
      work.id,
      work.version,
      USER_ID,
    )).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' })
    expect(getManagedWork(sqlite, work.id).publicationStatus).toBe('published')
  })

  it('replaces the ordered studio-photo aggregate and removes only relations', () => {
    const work = createManagedWork(sqlite, workInput, NOW)
    const firstId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const secondId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    insertReadyPhoto(work.id, work.version, firstId)
    insertReadyPhoto(work.id, work.version, secondId)

    const attached = replaceManagedStudioPhotos(
      sqlite,
      work.id,
      work.version,
      [
        photo(firstId, true, '团子正面出厂照'),
        photo(secondId, false, '团子侧面出厂照'),
      ],
      NOW + 1_000,
    )
    expect(attached.version).toBe(2)
    expect(attached.studioPhotos).toEqual([
      expect.objectContaining({
        assetId: firstId,
        alt: '团子正面出厂照',
        primary: true,
        position: 0,
        crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
      }),
      expect.objectContaining({
        assetId: secondId,
        primary: false,
        position: 1,
      }),
    ])
    expect(sqlite.prepare(`
      SELECT focal_x AS focalX, focal_y AS focalY,
             version
      FROM assets WHERE id = ?
    `).get(firstId)).toEqual({
      focalX: 0.25,
      focalY: 0.75,
      version: 2,
    })

    const replaced = replaceManagedStudioPhotos(
      sqlite,
      work.id,
      2,
      [photo(secondId, true, '团子侧面主图')],
      NOW + 2_000,
    )
    expect(replaced.studioPhotos).toEqual([
      expect.objectContaining({
        assetId: secondId,
        primary: true,
        position: 0,
      }),
    ])
    expect(sqlite.prepare(`
      SELECT count(*) FROM assets WHERE role = 'studio_photo'
    `).pluck().get()).toBe(2)
    expect(sqlite.prepare(`
      SELECT count(*) FROM work_assets WHERE asset_id = ?
    `).pluck().get(firstId)).toBe(0)
  })

  it('saves and replaces one design sheet but rejects removing the last visible image', () => {
    const work = createManagedWork(sqlite, {
      ...workInput,
      slug: 'design-sheet-work',
      purpose: 'adoption',
      adoptionStatus: 'available',
      priceCnyMinor: null,
    }, NOW)
    expect(work).toMatchObject({ showInHomeAdoptions: true, homeAdoptionOrder: null })
    const firstId = '11111111-1111-4111-8111-111111111111'
    const secondId = '22222222-2222-4222-8222-222222222222'
    insertReadyWorkAsset(work.id, work.version, firstId, 'design_sheet')
    insertReadyWorkAsset(work.id, work.version, secondId, 'design_sheet')

    const saved = replaceManagedDesignSheet(
      sqlite,
      work.id,
      work.version,
      { assetId: firstId, alt: '角色完整设定图' },
      NOW + 1,
    )
    expect(saved).toMatchObject({
      version: 2,
      showInHomeAdoptions: true,
      homeAdoptionOrder: 0,
      designSheet: {
        assetId: firstId,
        alt: '角色完整设定图',
        position: 0,
        status: 'READY',
      },
    })
    expect(() => replaceManagedDesignSheet(
      sqlite,
      work.id,
      work.version,
      { assetId: secondId, alt: '过期版本替换' },
    )).toThrow(/stale/u)

    const hidden = updateManagedWorkPresentation(sqlite, work.id, saved.version, { showInHomeAdoptions: false })
    const replaced = replaceManagedDesignSheet(
      sqlite,
      work.id,
      hidden.version,
      { assetId: secondId, alt: '新版完整设定图' },
      NOW + 2,
    )
    expect(replaced).toMatchObject({ showInHomeAdoptions: false, homeAdoptionOrder: null })
    expect(replaced.designSheet).toMatchObject({ assetId: secondId })
    expect(() => replaceManagedDesignSheet(
      sqlite,
      work.id,
      replaced.version,
      null,
      NOW + 3,
    )).toThrow(/至少保留/)
    expect(getManagedWork(sqlite, work.id)).toMatchObject({ version: replaced.version, designSheet: { assetId: secondId } })
    expect(sqlite.prepare(`
      SELECT count(*) FROM assets WHERE role = 'design_sheet'
    `).pluck().get()).toBe(2)
    expect(JSON.stringify(saved)).not.toContain('/original/')
  })

  it('rejects a design sheet on a non-adoption work', () => {
    const work = createManagedWork(sqlite, workInput, NOW)
    const assetId = '33333333-3333-4333-8333-333333333333'
    sqlite.prepare(`
      INSERT INTO assets (
        id, role, status, private_object_key, sha256, byte_size,
        mime_type, width, height, created_at, updated_at
      ) VALUES (?, 'design_sheet', 'READY', ?, ?, 1024,
                'image/png', 3000, 2400, ?, ?)
    `).run(
      assetId,
      `test/t17-fixture/original/${assetId}/source.png`,
      'a'.repeat(64),
      NOW,
      NOW,
    )
    expect(() => replaceManagedDesignSheet(
      sqlite,
      work.id,
      work.version,
      { assetId, alt: '不应关联的设定图' },
    )).toThrow(/adoption work/u)
  })

  it('returns a contact-free, key-free public preview', () => {
    const work = createManagedWork(sqlite, workInput, NOW)
    const assetId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    insertReadyPhoto(work.id, work.version, assetId)
    replaceManagedStudioPhotos(
      sqlite,
      work.id,
      work.version,
      [photo(assetId, true, '团子出厂照')],
      NOW + 1_000,
    )

    const preview = getPublicSafeWorkPreview(sqlite, work.id)
    expect(preview.mediaReady).toBe(true)
    const serialized = JSON.stringify(preview)
    expect(serialized).not.toContain('仅后台联系人')
    expect(serialized).not.toContain('privateObjectKey')
    expect(serialized).not.toContain('/original/')
    expect(preview).not.toHaveProperty('private')
  })

  it('rejects forbidden fields, invalid ownership and incomplete primary selection', () => {
    expect(createWorkRequestSchema.safeParse({
      ...workInput,
      featureTags: ['retired'],
    }).success).toBe(false)
    expect(createWorkRequestSchema.safeParse({
      ...workInput,
      ownerType: 'studio',
      deposit: 100,
      payment: 'paid',
      usd: 20,
    }).success).toBe(false)
    expect(replaceStudioPhotosRequestSchema.safeParse({
      expectedVersion: 1,
      payload: {
        photos: [
          photo('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', false, '照片'),
        ],
      },
    }).success).toBe(false)
    expect(replaceStudioPhotosRequestSchema.safeParse({
      expectedVersion: 1,
      payload: {
        photos: [
          photo('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', true, '重复一'),
          photo('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', false, '重复二'),
        ],
      },
    }).success).toBe(false)
    expect(replaceDesignSheetRequestSchema.safeParse({
      expectedVersion: 1,
      payload: { designSheet: null },
    }).success).toBe(true)

    const work = createManagedWork(sqlite, workInput, NOW)
    const other = createManagedWork(sqlite, {
      ...workInput,
      slug: 'other-work',
    }, NOW)
    const assetId = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
    insertReadyPhoto(other.id, other.version, assetId)
    expect(() => replaceManagedStudioPhotos(
      sqlite,
      work.id,
      work.version,
      [photo(assetId, true, '错误归属照片')],
    )).toThrow(/role, status or work ownership/u)
  })
})
