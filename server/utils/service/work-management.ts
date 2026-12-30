import type { SuitType } from '../../../shared/schemas/suit-type'
import type { ImageCompositions, WorkDisplaySettings } from '../../../shared/schemas/image-composition'
import { assetCompositions, restoreWorkCompositions } from '../repository/work-composition-repository'
import { beginCompositionEdit, saveAssetCompositions } from './work-composition'
import { assertNoWorkOperation, assertWorkDisplay, displayMediaState, workDisplayState } from './work-display'
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  ADOPTION_CATALOG_MEDIA_HINT,
  managedAdoptionCoverDtoSchema,
  managedDesignSheetDtoSchema,
  managedWorkDtoSchema,
  publicSafeWorkPreviewDtoSchema,
  workListItemDtoSchema,
} from '../../../shared/schemas/work'
import type {
  ManagedAdoptionCoverDto,
  ManagedDesignSheetDto,
  ManagedWorkDto,
  FeaturedWorkOrderItem,
  PublicSafeWorkPreviewDto,
  WorkFields,
  WorkListItemDto,
} from '../../../shared/types/contracts'
import type { MediaStorage } from '../media-storage'
import { ServiceError } from '../service-error'
import { hasBlockingPublicationCleanup } from '../repository/publication-repository'
import { PUBLIC_FEATURED_LIMIT } from '../../../shared/constants/featured'

interface StudioPhotoInput {
  compositions?: ImageCompositions | undefined
  alt: string
  assetId: string
  crop: {
    height: number
    width: number
    x: number
    y: number
  }
  focalX: number
  focalY: number
  primary: boolean
}

interface DesignSheetInput {
  compositions?: ImageCompositions | undefined
  alt: string
  assetId: string
}

interface AdoptionCoverInput {
  compositions?: ImageCompositions | undefined
  alt: string
  assetId: string
  crop: StudioPhotoInput['crop']
  focalX: number
  focalY: number
}

interface WorkRow {
  adoptionStatus: 'available' | 'adopted' | null
  showInAdoptions: number
  showInHomeAdoptions: number
  homeAdoptionOrder: number | null
  hasAdoptionArtwork: number
  artist: string | null
  characterName: string
  featured: number
  id: string
  priceAmountMinor: number | null
  priceCurrency: 'CNY' | null
  publicationStatus: 'draft' | 'published' | 'unpublished'
  purpose: 'commission' | 'adoption' | 'showcase'
  slug: string
  sortOrder: number
  suitType: SuitType | null
  species: string
  version: number
}

interface FeaturedOrderRow {
  id: string
  sortOrder: number
  version: number
}

function hasAdoptionArtworkSql(owner: 'work' | 'works') {
  return `EXISTS (
      SELECT 1 FROM work_assets AS r JOIN assets AS a ON a.id = r.asset_id
      WHERE r.work_id = ${owner}.id AND r.role IN ('design_sheet', 'adoption_cover')
        AND a.role = r.role AND a.status = 'READY'
    )`
}

const selectWork = `
  SELECT
    id, version, slug, character_name AS characterName,
    species, suit_type AS suitType, purpose,
    adoption_status AS adoptionStatus, artist,
    COALESCE(show_in_adoptions, adoption_status = 'available', 0) AS showInAdoptions,
    ${hasAdoptionArtworkSql('works')} AS hasAdoptionArtwork,
    price_amount_minor AS priceAmountMinor,
    price_currency AS priceCurrency,
    publication_status AS publicationStatus,
    show_in_home_adoptions AS showInHomeAdoptions,
    sort_order AS sortOrder, featured, home_adoption_order AS homeAdoptionOrder
  FROM works
`

function findWork(sqlite: Database.Database, id: string) {
  return sqlite.prepare(`${selectWork} WHERE id = ?`)
    .get(id) as WorkRow | undefined
}

function requireWork(sqlite: Database.Database, id: string) {
  const work = findWork(sqlite, id)
  if (!work) {
    throw new ServiceError(404, 'NOT_FOUND', 'Work was not found.', 'RESOURCE_NOT_FOUND')
  }
  return work
}

function studioPhotos(sqlite: Database.Database, workId: string) {
  return sqlite.prepare(`
    SELECT
      relation.asset_id AS assetId,
      relation.alt_text AS alt,
      relation.position,
      relation.is_primary AS "primary",
      relation.focal_x AS focalX,
      relation.focal_y AS focalY,
      relation.crop_x AS cropX,
      relation.crop_y AS cropY,
      relation.crop_width AS cropWidth,
      relation.crop_height AS cropHeight,
      asset.version, asset.status, asset.width, asset.height,
      (
        SELECT count(*) FROM asset_variants AS variant
        WHERE variant.asset_id = asset.id
          AND variant.storage_scope = 'PUBLIC'
          AND variant.status = 'READY'
      ) AS publicVariantCount
    FROM work_assets AS relation
    JOIN assets AS asset ON asset.id = relation.asset_id
    WHERE relation.work_id = ? AND relation.role = 'studio_photo'
    ORDER BY relation.position
  `).all(workId).map((row) => {
    const photo = row as Record<string, unknown>
    return {
      assetId: photo.assetId,
      compositions: assetCompositions(sqlite, photo.assetId as string),
      alt: photo.alt,
      primary: Boolean(photo.primary),
      focalX: photo.focalX,
      focalY: photo.focalY,
      crop: {
        x: photo.cropX,
        y: photo.cropY,
        width: photo.cropWidth,
        height: photo.cropHeight,
      },
      version: photo.version,
      status: photo.status,
      width: photo.width,
      height: photo.height,
      position: photo.position,
      publicVariantCount: photo.publicVariantCount,
    }
  })
}

function designSheet(
  sqlite: Database.Database,
  workId: string,
): ManagedDesignSheetDto | null {
  const row = sqlite.prepare(`
    SELECT
      relation.asset_id AS assetId,
      relation.alt_text AS alt,
      relation.position,
      asset.version, asset.status, asset.width, asset.height,
      (
        SELECT count(*) FROM asset_variants AS variant
        WHERE variant.asset_id = asset.id
          AND variant.storage_scope = 'PUBLIC'
          AND variant.status = 'READY'
      ) AS publicVariantCount
    FROM work_assets AS relation
    JOIN assets AS asset ON asset.id = relation.asset_id
    WHERE relation.work_id = ? AND relation.role = 'design_sheet'
  `).get(workId)
  return row ? managedDesignSheetDtoSchema.parse({ ...row, compositions: assetCompositions(sqlite, (row as { assetId: string }).assetId) }) : null
}

function adoptionCover(
  sqlite: Database.Database,
  workId: string,
): ManagedAdoptionCoverDto | null {
  const row = sqlite.prepare(`
    SELECT
      relation.asset_id AS assetId,
      relation.alt_text AS alt,
      relation.position,
      relation.focal_x AS focalX,
      relation.focal_y AS focalY,
      relation.crop_x AS cropX,
      relation.crop_y AS cropY,
      relation.crop_width AS cropWidth,
      relation.crop_height AS cropHeight,
      asset.version, asset.status, asset.width, asset.height,
      (
        SELECT count(*) FROM asset_variants AS variant
        WHERE variant.asset_id = asset.id
          AND variant.storage_scope = 'PUBLIC'
          AND variant.status = 'READY'
          AND variant.usage = 'adoption-card'
      ) AS publicVariantCount
    FROM work_assets AS relation
    JOIN assets AS asset ON asset.id = relation.asset_id
    WHERE relation.work_id = ? AND relation.role = 'adoption_cover'
  `).get(workId) as Record<string, unknown> | undefined
  return row ? managedAdoptionCoverDtoSchema.parse({
    assetId: row.assetId,
    compositions: assetCompositions(sqlite, row.assetId as string),
    alt: row.alt,
    focalX: row.focalX,
    focalY: row.focalY,
    crop: {
      x: row.cropX,
      y: row.cropY,
      width: row.cropWidth,
      height: row.cropHeight,
    },
    version: row.version,
    status: row.status,
    width: row.width,
    height: row.height,
    position: row.position,
    publicVariantCount: row.publicVariantCount,
  }) : null
}

function managedWork(
  sqlite: Database.Database,
  row: WorkRow,
): ManagedWorkDto {
  const display = workDisplayState(sqlite, row.id)
  const base = {
    imageCompositionVersion: display.imageCompositionVersion,
    showAdoptionCoverInDetail: display.showAdoptionCoverInDetail,
    showDesignSheetInDetail: display.showDesignSheetInDetail,
    adoptionCoverSource: display.adoptionCoverSource,
    id: row.id,
    version: row.version,
    slug: row.slug,
    characterName: row.characterName,
    species: row.species, suitType: row.suitType,
    purpose: row.purpose,
    homeAdoptionOrder: row.homeAdoptionOrder,
    sortOrder: row.sortOrder,
    featured: Boolean(row.featured),
    publicationStatus: row.publicationStatus,
    studioPhotos: studioPhotos(sqlite, row.id),
  }
  return managedWorkDtoSchema.parse(row.purpose === 'adoption'
    ? {
        ...base,
        adoptionStatus: row.adoptionStatus,
        showInHomeAdoptions: Boolean(row.showInHomeAdoptions),
        showInAdoptions: Boolean(row.showInAdoptions && row.hasAdoptionArtwork),
        artist: row.artist,
        adoptionCover: adoptionCover(sqlite, row.id),
        designSheet: designSheet(sqlite, row.id),
        priceCnyMinor: row.priceCurrency === 'CNY'
          ? row.priceAmountMinor
          : null,
      }
    : base)
}

function translateConstraint(error: unknown): never {
  const message = String(error)
  if (message.includes('works.slug') || message.includes('works_slug_unique')) {
    throw new ServiceError(409, 'CONFLICT', 'Work slug is already in use.', 'WORK_SLUG_TAKEN')
  }
  if (
    message.includes('work_assets_asset_unique')
    || message.includes('UNIQUE constraint failed: work_assets.asset_id')
  ) {
    throw new ServiceError(409, 'CONFLICT', 'Asset is already linked to a work.', 'ASSET_ALREADY_LINKED')
  }
  throw error
}

function featuredOrderRows(sqlite: Database.Database) {
  return sqlite.prepare(`
    SELECT id, version, sort_order AS sortOrder
    FROM works
    WHERE featured = 1
    ORDER BY sort_order, id
  `).all() as FeaturedOrderRow[]
}

// Called inside the same transaction as the versioned work write.
function homeAdoptionOrderFor(sqlite: Database.Database, work: WorkRow, selected: boolean | undefined) {
  if (selected === undefined) return work.homeAdoptionOrder
  if (selected) {
    if (work.purpose !== 'adoption' || !work.hasAdoptionArtwork) {
      throw new ServiceError(409, 'CONFLICT', ADOPTION_CATALOG_MEDIA_HINT, 'ADOPTION_CATALOG_MEDIA_REQUIRED')
    }
    return work.homeAdoptionOrder ?? sqlite.prepare(
      'SELECT COALESCE(MAX(home_adoption_order), -1) + 1 FROM works',
    ).pluck().get() as number
  }
  if (work.homeAdoptionOrder !== null) {
    sqlite.prepare(`
      UPDATE works SET home_adoption_order = home_adoption_order - 1, version = version + 1
      WHERE home_adoption_order > ?
    `).run(work.homeAdoptionOrder)
  }
  return null
}

function syncHomeAdoptionArtwork(sqlite: Database.Database, id: string) {
  const work = requireWork(sqlite, id)
  const selected = Boolean(work.hasAdoptionArtwork && work.showInHomeAdoptions)
  if (selected !== (work.homeAdoptionOrder !== null)) {
    const position = homeAdoptionOrderFor(sqlite, work, selected)
    sqlite.prepare('UPDATE works SET home_adoption_order = ? WHERE id = ?').run(position, id)
  }
}

function portraitStudioPhotoAssetId(
  sqlite: Database.Database,
  workId: string,
) {
  return sqlite.prepare(`
    SELECT relation.asset_id
    FROM work_assets AS relation
    JOIN assets AS asset ON asset.id = relation.asset_id
    WHERE relation.work_id = ?
      AND relation.role = 'studio_photo'
      AND asset.role = 'studio_photo'
      AND asset.status = 'READY'
      AND asset.height > asset.width
    ORDER BY relation.is_primary DESC, relation.position, relation.asset_id
    LIMIT 1
  `).pluck().get(workId) as string | undefined
}

function assertFeaturedPortraitPhoto(
  sqlite: Database.Database,
  workId: string,
) {
  if (!portraitStudioPhotoAssetId(sqlite, workId)) {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Featured works require a portrait studio photo.',
      'FEATURED_PORTRAIT_PHOTO_REQUIRED',
    )
  }
}

function featuredIdsForMembership(
  sqlite: Database.Database,
  id: string,
  featured: boolean,
) {
  const ids = featuredOrderRows(sqlite).map(row => row.id)
  const existingIndex = ids.indexOf(id)
  if (!featured) {
    return ids.filter(value => value !== id)
  }
  if (existingIndex >= 0) {
    return ids
  }
  if (ids.length >= PUBLIC_FEATURED_LIMIT) {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Featured work limit was reached.',
      'FEATURED_LIMIT_REACHED',
    )
  }
  return [...ids, id]
}

/**
 * 把精选序号压成连续 0..n-1。只更新实际变化的其他作品，避免一次勾选
 * 无意义地使全部资源版本失效；目标作品由调用方与其业务字段一起更新。
 */
function normalizeFeaturedRows(
  sqlite: Database.Database,
  orderedIds: readonly string[],
  now: number,
  skipId?: string,
) {
  const current = new Map(featuredOrderRows(sqlite).map(row => [row.id, row]))
  const update = sqlite.prepare(`
    UPDATE works
    SET sort_order = ?, version = version + 1, updated_at = ?
    WHERE id = ? AND featured = 1 AND sort_order != ?
  `)
  orderedIds.forEach((id, index) => {
    if (id === skipId || current.get(id)?.sortOrder === index) {
      return
    }
    update.run(index, now, id, index)
  })
}

export function listManagedWorks(
  sqlite: Database.Database,
): WorkListItemDto[] {
  const rows = sqlite.prepare(`
    SELECT
      work.id, work.version, work.slug,
      work.character_name AS characterName,
      work.species, work.suit_type AS suitType, work.purpose,
      work.adoption_status AS adoptionStatus, work.artist,
      work.price_amount_minor AS priceAmountMinor,
      work.price_currency AS priceCurrency,
      work.publication_status AS publicationStatus,
      work.show_in_home_adoptions AS showInHomeAdoptions,
      work.sort_order AS sortOrder, work.featured, work.home_adoption_order AS homeAdoptionOrder,
      ${hasAdoptionArtworkSql('work')} AS hasAdoptionArtwork,
      count(photo.asset_id) AS studioPhotoCount,
      max(CASE WHEN photo.is_primary = 1 THEN photo.asset_id END) AS primaryAssetId,
      (
        SELECT portrait_relation.asset_id
        FROM work_assets AS portrait_relation
        JOIN assets AS portrait_asset ON portrait_asset.id = portrait_relation.asset_id
        WHERE portrait_relation.work_id = work.id
          AND portrait_relation.role = 'studio_photo'
          AND portrait_asset.role = 'studio_photo'
          AND portrait_asset.status = 'READY'
          AND portrait_asset.height > portrait_asset.width
        ORDER BY portrait_relation.is_primary DESC,
          portrait_relation.position, portrait_relation.asset_id
        LIMIT 1
      ) AS portraitStudioPhotoAssetId,
      (
        SELECT asset_id FROM work_assets
        WHERE work_id = work.id AND role = 'design_sheet'
      ) AS designSheetAssetId,
      (
        SELECT asset_id FROM work_assets
        WHERE work_id = work.id AND role = 'adoption_cover'
      ) AS adoptionCoverAssetId
    FROM works AS work
    LEFT JOIN work_assets AS photo
      ON photo.work_id = work.id AND photo.role = 'studio_photo'
    GROUP BY work.id
    ORDER BY work.updated_at DESC, work.id
  `).all()
  return rows.map((value) => {
    const row = value as WorkRow & {
      primaryAssetId: string | null
      portraitStudioPhotoAssetId: string | null
      adoptionCoverAssetId: string | null
      designSheetAssetId: string | null
      studioPhotoCount: number
    }
    const display = workDisplayState(sqlite, row.id)
    const base = {
      imageCompositionVersion: display.imageCompositionVersion,
      showAdoptionCoverInDetail: display.showAdoptionCoverInDetail,
      showDesignSheetInDetail: display.showDesignSheetInDetail,
      adoptionCoverSource: display.adoptionCoverSource,
      id: row.id,
      version: row.version,
      slug: row.slug,
      characterName: row.characterName,
      species: row.species, suitType: row.suitType,
      purpose: row.purpose,
      publicationStatus: row.publicationStatus,
      homeAdoptionOrder: row.homeAdoptionOrder,
      sortOrder: row.sortOrder,
      featured: Boolean(row.featured),
      studioPhotoCount: row.studioPhotoCount,
      primaryAssetId: row.primaryAssetId,
      portraitStudioPhotoAssetId: row.portraitStudioPhotoAssetId,
    }
    return workListItemDtoSchema.parse(row.purpose === 'adoption'
      ? {
          ...base,
          adoptionStatus: row.adoptionStatus,
          artist: row.artist,
          showInHomeAdoptions: Boolean(row.showInHomeAdoptions),
          hasAdoptionArtwork: Boolean(row.hasAdoptionArtwork),
          adoptionCoverAssetId: row.adoptionCoverAssetId,
          designSheetAssetId: row.designSheetAssetId,
          priceCnyMinor: row.priceCurrency === 'CNY'
            ? row.priceAmountMinor
            : null,
        }
      : base)
  })
}

export function listFeaturedManagedWorks(
  sqlite: Database.Database,
) {
  return listManagedWorks(sqlite)
    .filter(work => work.featured)
    .toSorted((left, right) => (
      left.sortOrder - right.sortOrder || (left.id < right.id ? -1 : 1)
    ))
}

function saveManagedWorkOrder(
  sqlite: Database.Database,
  items: readonly FeaturedWorkOrderItem[],
  collection: 'featured' | 'home-adoptions',
  now: number,
) {
  sqlite.transaction(() => {
    const home = collection === 'home-adoptions'
    const current = home
      ? sqlite.prepare('SELECT id, version FROM works WHERE home_adoption_order IS NOT NULL').all() as Pick<WorkRow, 'id' | 'version'>[]
      : featuredOrderRows(sqlite)
    const submittedIds = items.map(item => item.id)
    const uniqueIds = new Set(submittedIds)
    const currentIds = new Set(current.map(row => row.id))
    const versions = new Map(current.map(row => [row.id, row.version]))
    const sameSet = uniqueIds.size === submittedIds.length
      && submittedIds.length === current.length
      && submittedIds.every(id => currentIds.has(id))
    const versionsMatch = sameSet && items.every(
      item => versions.get(item.id) === item.expectedVersion,
    )
    if (!sameSet || !versionsMatch) {
      throw new ServiceError(
        409,
        'CONFLICT',
        'Work order changed.',
        home ? 'VERSION_CONFLICT' : 'FEATURED_ORDER_CONFLICT',
      )
    }

    const update = sqlite.prepare(home ? `
      UPDATE works SET home_adoption_order = ?, version = version + 1
      WHERE id = ? AND version = ? AND home_adoption_order IS NOT NULL
    ` : `
      UPDATE works
      SET sort_order = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND version = ? AND featured = 1
    `)
    items.forEach((item, index) => {
      const result = home ? update.run(index, item.id, item.expectedVersion) : update.run(index, now, item.id, item.expectedVersion)
      if (result.changes !== 1) {
        throw new ServiceError(
          409,
          'CONFLICT',
          'Work order changed.',
          home ? 'VERSION_CONFLICT' : 'FEATURED_ORDER_CONFLICT',
        )
      }
    })
  })()

  return collection === 'featured' ? listFeaturedManagedWorks(sqlite) : listHomeAdoptionWorks(sqlite)
}


export function listHomeAdoptionWorks(sqlite: Database.Database) {
  return listManagedWorks(sqlite)
    .filter(work => work.homeAdoptionOrder !== null)
    .toSorted((a, b) => a.homeAdoptionOrder! - b.homeAdoptionOrder! || a.id.localeCompare(b.id))
}

export function saveHomeAdoptionOrder(sqlite: Database.Database, items: readonly FeaturedWorkOrderItem[]) {
  return saveManagedWorkOrder(sqlite, items, 'home-adoptions', Date.now())
}

export function saveFeaturedManagedWorkOrder(sqlite: Database.Database, items: readonly FeaturedWorkOrderItem[], now = Date.now()) {
  return saveManagedWorkOrder(sqlite, items, 'featured', now)
}

export function getManagedWork(
  sqlite: Database.Database,
  id: string,
) {
  return managedWork(sqlite, requireWork(sqlite, id))
}

export function createManagedWork(
  sqlite: Database.Database,
  input: WorkFields,
  now = Date.now(),
) {
  const id = randomUUID()
  if (input.purpose === 'adoption' && (input.showInAdoptions || input.showInHomeAdoptions)) {
    throw new ServiceError(409, 'CONFLICT', ADOPTION_CATALOG_MEDIA_HINT, 'ADOPTION_CATALOG_MEDIA_REQUIRED')
  }
  if (input.featured) {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Upload a portrait studio photo before featuring a work.',
      'FEATURED_PORTRAIT_PHOTO_REQUIRED',
    )
  }
  try {
    sqlite.transaction(() => {
      sqlite.prepare(`
        INSERT INTO works (
          id, slug, character_name, species, suit_type, purpose, adoption_status, show_in_adoptions, show_in_home_adoptions, artist,
          price_amount_minor, price_currency,
          publication_status, sort_order, featured, image_composition_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, 0, 1, ?, ?)
      `).run(
        id,
        input.slug,
        input.characterName,
        input.species,
        input.suitType ?? null,
        input.purpose,
        input.purpose === 'adoption' ? input.adoptionStatus : null,
        input.purpose === 'adoption' ? Number(input.showInAdoptions ?? (input.adoptionStatus === 'available')) : null,
        Number(input.purpose !== 'adoption' || (input.showInHomeAdoptions ?? true)),
        input.purpose === 'adoption' ? input.artist ?? null : null,
        input.purpose === 'adoption' ? input.priceCnyMinor : null,
        input.purpose === 'adoption' && input.priceCnyMinor !== null
          ? 'CNY'
          : null,
        now,
        now,
      )
    })()
  }
  catch (error) {
    translateConstraint(error)
  }
  return getManagedWork(sqlite, id)
}

export function updateManagedWork(
  sqlite: Database.Database,
  id: string,
  expectedVersion: number,
  input: WorkFields,
  now = Date.now(),
) {
  const current = requireWork(sqlite, id)
  if (current.version !== expectedVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (current.publicationStatus === 'published' && current.purpose !== 'adoption' && input.purpose === 'adoption') {
    throw new ServiceError(409, 'CONFLICT', '请先下架，再将用途改为领养作品，按领养状态补齐发布所需图片。', 'WORK_PURPOSE_MEDIA_REQUIRED')
  }
  if (input.featured && !current.featured) {
    assertFeaturedPortraitPhoto(sqlite, id)
  }
  if (current.purpose === 'adoption' && input.purpose !== 'adoption') {
    const adoptionMediaCount = sqlite.prepare(`
      SELECT count(*) FROM work_assets
      WHERE work_id = ? AND role IN ('adoption_cover', 'design_sheet')
    `).pluck().get(id) as number
    if (adoptionMediaCount > 0) {
      throw new ServiceError(
        409,
        'CONFLICT',
        'Remove adoption-only media before changing the work purpose.',
      )
    }
  }
  try {
    sqlite.transaction(() => {
      assertNoWorkOperation(sqlite, id)
      const featuredIds = featuredIdsForMembership(sqlite, id, input.featured)
      const sortOrder = input.featured ? featuredIds.indexOf(id) : 0
      // A full-form save may echo the default preference while still awaiting artwork.
      const homeSelection = input.purpose === 'adoption' ? input.showInHomeAdoptions : false
      const awaitingArtwork = homeSelection && current.showInHomeAdoptions && !current.hasAdoptionArtwork
      const homeOrder = homeAdoptionOrderFor(sqlite, current, awaitingArtwork ? undefined : homeSelection)
      let showInAdoptions: number | null = null
      const sameIdentity = input.purpose === current.purpose && input.slug === current.slug
        && input.characterName === current.characterName && input.species === current.species
        && input.featured === Boolean(current.featured)
      const suitChanged = input.suitType !== undefined && input.suitType !== current.suitType
      let preserveOrdering = sameIdentity && suitChanged
      if (input.purpose === 'adoption') {
        if (input.showInAdoptions && !current.hasAdoptionArtwork) {
          throw new ServiceError(409, 'CONFLICT', ADOPTION_CATALOG_MEDIA_HINT, 'ADOPTION_CATALOG_MEDIA_REQUIRED')
        }
        const enteringAdopted = input.adoptionStatus === 'adopted' && current.adoptionStatus !== 'adopted'
        const previous = current.adoptionStatus === null ? input.adoptionStatus === 'available' : Boolean(current.showInAdoptions)
        showInAdoptions = Number(input.showInAdoptions ?? (!enteringAdopted && previous))
        // 单独调整展示位置时保留目录的更新时间排序。
        preserveOrdering = (suitChanged || showInAdoptions !== current.showInAdoptions || homeOrder !== current.homeAdoptionOrder)
          && sameIdentity && input.adoptionStatus === current.adoptionStatus
          && (input.artist === undefined || input.artist === current.artist)
          && input.priceCnyMinor === current.priceAmountMinor
      }
      const result = sqlite.prepare(`
        UPDATE works
        SET slug = ?, character_name = ?, species = ?, suit_type = ?, purpose = ?,
            adoption_status = ?, show_in_adoptions = ?, home_adoption_order = ?, show_in_home_adoptions = ?, artist = ?,
            price_amount_minor = ?, price_currency = ?,
            sort_order = ?, featured = ?,
            version = version + 1, updated_at = CASE WHEN ? THEN updated_at ELSE ? END
        WHERE id = ? AND version = ?
      `).run(
        input.slug,
        input.characterName,
        input.species,
        input.suitType === undefined ? current.suitType : input.suitType,
        input.purpose,
        input.purpose === 'adoption' ? input.adoptionStatus : null,
        showInAdoptions,
        homeOrder,
        input.purpose === 'adoption' ? Number(input.showInHomeAdoptions ?? current.showInHomeAdoptions) : 1,
        input.purpose === 'adoption' ? (input.artist === undefined ? current.artist : input.artist) : null,
        input.purpose === 'adoption' ? input.priceCnyMinor : null,
        input.purpose === 'adoption' && input.priceCnyMinor !== null
          ? 'CNY'
          : null,
        sortOrder,
        input.featured ? 1 : 0,
        Number(preserveOrdering),
        now,
        id,
        expectedVersion,
      )
      if (result.changes !== 1) {
        throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
      }
      if (current.publicationStatus === 'published' && current.adoptionStatus === 'adopted'
        && input.purpose === 'adoption' && input.adoptionStatus === 'available') {
        assertWorkDisplay(sqlite, id, true)
      }
      if (current.featured || input.featured) {
        normalizeFeaturedRows(sqlite, featuredIds, now, id)
      }
    })()
  }
  catch (error) {
    if (error instanceof ServiceError) {
      throw error
    }
    translateConstraint(error)
  }
  return getManagedWork(sqlite, id)
}

/** 展示设置和图片说明不修改媒体资产，可在发布后更新。 */
export function updateManagedWorkPresentation(
  sqlite: Database.Database,
  id: string,
  expectedVersion: number,
  input: { [K in keyof WorkDisplaySettings]?: WorkDisplaySettings[K] | undefined } & { showInHomeAdoptions?: boolean | undefined, featured?: boolean | undefined, sortOrder?: number | undefined, mediaDescriptions?: Array<{ assetId: string, alt: string }> | undefined },
  now = Date.now(),
) {
  sqlite.transaction(() => {
    const current = requireWork(sqlite, id)
    if (current.version !== expectedVersion) throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
    assertNoWorkOperation(sqlite, id)
    for (const description of input.mediaDescriptions ?? []) {
      const updated = sqlite.prepare('UPDATE work_assets SET alt_text = ? WHERE work_id = ? AND asset_id = ?')
        .run(description.alt, id, description.assetId)
      if (updated.changes !== 1) throw new ServiceError(409, 'CONFLICT', '图片已不属于此作品，请刷新后重试。', 'VERSION_CONFLICT')
    }
    const previous = workDisplayState(sqlite, id)
    const changesDisplay = input.showAdoptionCoverInDetail !== undefined || input.showDesignSheetInDetail !== undefined || input.adoptionCoverSource !== undefined
    if (changesDisplay && current.purpose !== 'adoption') throw new ServiceError(400, 'VALIDATION_ERROR', '仅领养作品支持此展示设置')
    if (input.showInHomeAdoptions !== undefined && current.purpose !== 'adoption') {
      throw new ServiceError(400, 'VALIDATION_ERROR', '仅领养作品可在首页设定领养中展示。')
    }
    const homeOrder = homeAdoptionOrderFor(sqlite, current, input.showInHomeAdoptions)
    const before = displayMediaState(sqlite, id).visibleCount
    const featured = input.featured ?? Boolean(current.featured)
    if (featured && !current.featured) assertFeaturedPortraitPhoto(sqlite, id)
    const featuredIds = featuredIdsForMembership(sqlite, id, featured)
    const result = sqlite.prepare(`
      UPDATE works SET home_adoption_order=?,show_in_home_adoptions=?,sort_order=?,featured=?,show_adoption_cover_in_detail=?,show_design_sheet_in_detail=?,adoption_cover_source=?,
        version=version+1,updated_at=CASE WHEN ? THEN ? ELSE updated_at END WHERE id=? AND version=?
    `).run(homeOrder, Number(input.showInHomeAdoptions ?? current.showInHomeAdoptions), featured ? featuredIds.indexOf(id) : 0, featured ? 1 : 0,
      (input.showAdoptionCoverInDetail ?? previous.showAdoptionCoverInDetail) ? 1 : 0,
      (input.showDesignSheetInDetail ?? previous.showDesignSheetInDetail) ? 1 : 0,
      input.adoptionCoverSource ?? previous.adoptionCoverSource, input.featured !== undefined || input.mediaDescriptions !== undefined ? 1 : 0, now, id, expectedVersion)
    if (result.changes !== 1) throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
    if (changesDisplay) assertWorkDisplay(sqlite, id, before > 0 || current.publicationStatus === 'published')
    if (input.featured !== undefined && (current.featured || featured)) normalizeFeaturedRows(sqlite, featuredIds, now, id)
  })()
  return getManagedWork(sqlite, id)
}

export async function deleteManagedWork(
  sqlite: Database.Database,
  storage: MediaStorage,
  id: string,
  expectedVersion: number,
  actorUserId: string,
  now = Date.now(),
) {
  const current = requireWork(sqlite, id)
  if (current.version !== expectedVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (current.publicationStatus === 'published') {
    throw new ServiceError(409, 'CONFLICT', 'Unpublish the work before deleting it.', 'WORK_PUBLISHED_READONLY')
  }
  if (hasBlockingPublicationCleanup(sqlite, 'WORK', id)) {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Finish public media cleanup before deleting the work.',
      'PUBLICATION_CLEANUP_PENDING',
    )
  }
  const claimed = sqlite.prepare(`
    UPDATE works SET version = version + 1, updated_at = ?
    WHERE id = ? AND version = ? AND publication_status != 'published'
  `).run(now, id, expectedVersion)
  if (claimed.changes !== 1) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }

  const publicKeys = sqlite.prepare(`
    SELECT variant.object_key
    FROM asset_variants AS variant
    JOIN work_assets AS relation ON relation.asset_id = variant.asset_id
    WHERE relation.work_id = ? AND variant.storage_scope = 'PUBLIC'
  `).pluck().all(id) as string[]

  try {
    for (const key of publicKeys) {
      await storage.deletePublic(key)
      sqlite.prepare(`
        DELETE FROM asset_variants
        WHERE storage_scope = 'PUBLIC' AND object_key = ?
      `).run(key)
    }

    sqlite.transaction(() => {
      const deleted = sqlite.prepare(`
        DELETE FROM works
        WHERE id = ? AND version = ? AND publication_status != 'published'
      `).run(id, expectedVersion + 1)
      if (deleted.changes !== 1) {
        throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
      }
      sqlite.prepare(`
        INSERT INTO audit_logs (
          id, actor_user_id, action, entity_type, entity_id, result, created_at
        ) VALUES (?, ?, 'WORK_DELETE', 'WORK', ?, 'SUCCESS', ?)
      `).run(randomUUID(), actorUserId, id, now)
      homeAdoptionOrderFor(sqlite, current, false)
      if (current.featured) {
        normalizeFeaturedRows(
          sqlite,
          featuredOrderRows(sqlite).map(row => row.id),
          now,
        )
      }
    })()
  }
  catch (error) {
    if (error instanceof ServiceError) {
      throw error
    }
    throw new ServiceError(500, 'INTERNAL_ERROR', 'Work deletion failed.')
  }

  return { id }
}

function assertReadyWorkAsset(
  sqlite: Database.Database,
  workId: string,
  assetId: string,
  role: 'adoption_cover' | 'design_sheet' | 'studio_photo',
) {
  const select = sqlite.prepare(`
    SELECT
      asset.role, asset.status,
      relation.work_id AS linkedWorkId,
      EXISTS (
        SELECT 1 FROM upload_sessions AS upload
        WHERE upload.asset_id = asset.id
          AND upload.owner_type = 'work'
          AND upload.owner_id = ?
          AND upload.status = 'COMPLETED'
      ) AS ownedByWork
    FROM assets AS asset
    LEFT JOIN work_assets AS relation ON relation.asset_id = asset.id
    WHERE asset.id = ?
  `)
  const row = select.get(workId, assetId) as {
    linkedWorkId: string | null
    ownedByWork: number
    role: string
    status: string
  } | undefined
  if (!row) {
    throw new ServiceError(404, 'NOT_FOUND', 'Work media asset was not found.')
  }
  if (row.role !== role || row.status !== 'READY' || row.ownedByWork !== 1) {
    throw new ServiceError(409, 'CONFLICT', 'Asset role, status or work ownership is invalid.')
  }
  if (row.linkedWorkId !== null && row.linkedWorkId !== workId) {
    throw new ServiceError(409, 'CONFLICT', 'Asset is already linked to a work.', 'ASSET_ALREADY_LINKED')
  }
}

function assertStudioPhotoAssets(
  sqlite: Database.Database,
  workId: string,
  photos: readonly StudioPhotoInput[],
) {
  photos.forEach(photo => assertReadyWorkAsset(
    sqlite,
    workId,
    photo.assetId,
    'studio_photo',
  ))
}

function hasPortraitStudioPhotoAsset(
  sqlite: Database.Database,
  photos: readonly StudioPhotoInput[],
) {
  const isPortrait = sqlite.prepare(`
    SELECT 1 FROM assets
    WHERE id = ? AND role = 'studio_photo' AND status = 'READY'
      AND height > width
  `)
  return photos.some(photo => Boolean(isPortrait.get(photo.assetId)))
}

export function replaceManagedDesignSheet(
  sqlite: Database.Database,
  workId: string,
  expectedVersion: number,
  input: DesignSheetInput | null,
  now = Date.now(),
) {
  const current = requireWork(sqlite, workId)
  if (current.version !== expectedVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (current.purpose !== 'adoption') {
    throw new ServiceError(409, 'CONFLICT', 'Design sheets require an adoption work.')
  }
  if (current.publicationStatus === 'published') {
    throw new ServiceError(409, 'CONFLICT', 'Unpublish the work before editing media.', 'WORK_PUBLISHED_READONLY')
  }
  if (input) {
    assertReadyWorkAsset(sqlite, workId, input.assetId, 'design_sheet')
  }
  try {
    sqlite.transaction(() => {
      assertNoWorkOperation(sqlite, workId)
      const beforeCount = displayMediaState(sqlite, workId).visibleCount
      const preserved = beginCompositionEdit(sqlite, workId, input ? [input] : [])
      sqlite.prepare(`
        DELETE FROM work_assets
        WHERE work_id = ? AND role = 'design_sheet'
      `).run(workId)
      if (input) {
        sqlite.prepare(`
          INSERT INTO work_assets (
            work_id, asset_id, role, alt_text, position, is_primary
          ) VALUES (?, ?, 'design_sheet', ?, 0, 0)
        `).run(workId, input.assetId, input.alt)
      }
      restoreWorkCompositions(sqlite, preserved)
      if (input) saveAssetCompositions(sqlite, workId, input.assetId, input.compositions)
      assertWorkDisplay(sqlite, workId, beforeCount > 0)
      syncHomeAdoptionArtwork(sqlite, workId)
      const result = sqlite.prepare(`
        UPDATE works SET version = version + 1, updated_at = ?
        WHERE id = ? AND version = ? AND publication_status != 'published'
      `).run(now, workId, expectedVersion)
      if (result.changes !== 1) {
        throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
      }
    })()
  }
  catch (error) {
    if (error instanceof ServiceError) {
      throw error
    }
    translateConstraint(error)
  }
  return getManagedWork(sqlite, workId)
}

export function replaceManagedAdoptionCover(
  sqlite: Database.Database,
  workId: string,
  expectedVersion: number,
  input: AdoptionCoverInput | null,
  now = Date.now(),
) {
  const current = requireWork(sqlite, workId)
  if (current.version !== expectedVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (current.purpose !== 'adoption') {
    throw new ServiceError(409, 'CONFLICT', 'Adoption covers require an adoption work.')
  }
  if (current.publicationStatus === 'published') {
    throw new ServiceError(409, 'CONFLICT', 'Unpublish the work before editing media.', 'WORK_PUBLISHED_READONLY')
  }
  if (input) {
    assertReadyWorkAsset(sqlite, workId, input.assetId, 'adoption_cover')
  }
  try {
    sqlite.transaction(() => {
      assertNoWorkOperation(sqlite, workId)
      const beforeCount = displayMediaState(sqlite, workId).visibleCount
      const preserved = beginCompositionEdit(sqlite, workId, input ? [input] : [])
      sqlite.prepare(`
        DELETE FROM work_assets
        WHERE work_id = ? AND role = 'adoption_cover'
      `).run(workId)
      if (input) {
        sqlite.prepare(`
          INSERT INTO work_assets (
            work_id, asset_id, role, alt_text, position, is_primary,
            focal_x, focal_y, crop_x, crop_y, crop_width, crop_height
          ) VALUES (?, ?, 'adoption_cover', ?, 0, 0, ?, ?, ?, ?, ?, ?)
        `).run(
          workId,
          input.assetId,
          input.alt,
          input.focalX,
          input.focalY,
          input.crop.x,
          input.crop.y,
          input.crop.width,
          input.crop.height,
        )
        sqlite.prepare(`
          UPDATE assets
          SET focal_x = ?, focal_y = ?, version = version + 1, updated_at = ?
          WHERE id = ? AND status = 'READY' AND role = 'adoption_cover'
        `).run(input.focalX, input.focalY, now, input.assetId)
      }
      restoreWorkCompositions(sqlite, preserved)
      if (input) saveAssetCompositions(sqlite, workId, input.assetId, input.compositions)
      assertWorkDisplay(sqlite, workId, beforeCount > 0)
      syncHomeAdoptionArtwork(sqlite, workId)
      const result = sqlite.prepare(`
        UPDATE works SET version = version + 1, updated_at = ?
        WHERE id = ? AND version = ? AND publication_status != 'published'
      `).run(now, workId, expectedVersion)
      if (result.changes !== 1) {
        throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
      }
    })()
  }
  catch (error) {
    if (error instanceof ServiceError) {
      throw error
    }
    translateConstraint(error)
  }
  return getManagedWork(sqlite, workId)
}

/** No PII or inferred status leaves this explicit human-review inventory. */
export function listAmbiguousAdoptionStatusReviews(sqlite: Database.Database) {
  return sqlite.prepare(`
    SELECT
      id, character_name AS characterName,
      publication_status AS publicationStatus
    FROM works
    WHERE purpose = 'adoption' AND adoption_status IS NULL
    ORDER BY publication_status = 'published' DESC, character_name, id
  `).all() as Array<{
    characterName: string
    id: string
    publicationStatus: WorkRow['publicationStatus']
  }>
}

export function replaceManagedStudioPhotos(
  sqlite: Database.Database,
  workId: string,
  expectedVersion: number,
  photos: readonly StudioPhotoInput[],
  now = Date.now(),
) {
  const current = requireWork(sqlite, workId)
  if (current.version !== expectedVersion) {
    throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
  }
  if (current.publicationStatus === 'published') {
    throw new ServiceError(409, 'CONFLICT', 'Unpublish the work before editing media.', 'WORK_PUBLISHED_READONLY')
  }
  assertStudioPhotoAssets(sqlite, workId, photos)
  if (current.featured && !hasPortraitStudioPhotoAsset(sqlite, photos)) {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Featured works require a portrait studio photo.',
      'FEATURED_PORTRAIT_PHOTO_REQUIRED',
    )
  }
  try {
    sqlite.transaction(() => {
      assertNoWorkOperation(sqlite, workId)
      const beforeCount = displayMediaState(sqlite, workId).visibleCount
      const preserved = beginCompositionEdit(sqlite, workId, photos)
      sqlite.prepare(`
        DELETE FROM work_assets
        WHERE work_id = ? AND role = 'studio_photo'
      `).run(workId)
      const insert = sqlite.prepare(`
        INSERT INTO work_assets (
          work_id, asset_id, role, alt_text, position, is_primary,
          focal_x, focal_y, crop_x, crop_y, crop_width, crop_height
        ) VALUES (?, ?, 'studio_photo', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const updateAssetPresentation = sqlite.prepare(`
        UPDATE assets
        SET focal_x = ?, focal_y = ?,
            version = version + 1, updated_at = ?
        WHERE id = ? AND status = 'READY' AND role = 'studio_photo'
      `)
      photos.forEach((photo, position) => {
        insert.run(
          workId,
          photo.assetId,
          photo.alt,
          position,
          photo.primary ? 1 : 0,
          photo.focalX,
          photo.focalY,
          photo.crop.x,
          photo.crop.y,
          photo.crop.width,
          photo.crop.height,
        )
        updateAssetPresentation.run(
          photo.focalX,
          photo.focalY,
          now,
          photo.assetId,
        )
      })
      restoreWorkCompositions(sqlite, preserved)
      for (const photo of photos) saveAssetCompositions(sqlite, workId, photo.assetId, photo.compositions)
      assertWorkDisplay(sqlite, workId, beforeCount > 0)
      const result = sqlite.prepare(`
        UPDATE works SET version = version + 1, updated_at = ?
        WHERE id = ? AND version = ? AND publication_status != 'published'
      `).run(now, workId, expectedVersion)
      if (result.changes !== 1) {
        throw new ServiceError(409, 'CONFLICT', 'Resource version is stale.', 'VERSION_CONFLICT')
      }
    })()
  }
  catch (error) {
    if (error instanceof ServiceError) {
      throw error
    }
    translateConstraint(error)
  }
  return getManagedWork(sqlite, workId)
}

export function getPublicSafeWorkPreview(
  sqlite: Database.Database,
  id: string,
): PublicSafeWorkPreviewDto {
  const work = getManagedWork(sqlite, id)
  return publicSafeWorkPreviewDtoSchema.parse({
    ...work,
    mediaReady: (work.purpose === 'adoption' && work.adoptionStatus !== 'adopted'
      ? work.adoptionStatus !== null && (
        Boolean(work.adoptionCover?.status === 'READY' && work.adoptionCover.alt?.trim())
        || Boolean(work.designSheet?.status === 'READY' && work.designSheet.alt?.trim())
      )
      : work.studioPhotos.length > 0)
      && (work.studioPhotos.length === 0
        || (work.studioPhotos.filter(photo => photo.primary).length === 1
          && work.studioPhotos.every(photo =>
            photo.status === 'READY' && photo.alt.trim() !== '',
          ))),
  })
}
