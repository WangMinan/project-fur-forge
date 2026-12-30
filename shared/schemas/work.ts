import { suitTypeSchema } from './suit-type'
import { imageCompositionsSchema, workDisplaySettingsSchema } from './image-composition'
import { z } from 'zod'
import {
  apiSuccessSchema,
  resourceIdSchema,
  resourceVersionSchema,
  versionedRequestSchema,
} from './api'

export const WORK_PURPOSE_VALUES = ['commission', 'adoption', 'showcase'] as const
export const PUBLICATION_STATUS_VALUES = ['draft', 'published', 'unpublished'] as const

export const workPurposeSchema = z.enum(WORK_PURPOSE_VALUES)
export const publicationStatusSchema = z.enum(PUBLICATION_STATUS_VALUES)
export const adoptionStatusSchema = z.enum(['available', 'adopted'])
export const ADOPTION_CATALOG_MEDIA_HINT = '请先上传并保存设定图或领养横版封面，再开启展示。'
export const artistSchema = z.string().trim().max(100).transform(value => value || null).nullable()

export const adoptionStatusReviewItemSchema = z.object({
  id: resourceIdSchema,
  characterName: z.string().min(1).max(120),
  publicationStatus: publicationStatusSchema,
}).strict()

export const slugSchema = z.string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)

const publicWorkBaseSchema = z.object({
  suitType: suitTypeSchema.optional(),
  id: resourceIdSchema,
  slug: slugSchema,
  characterName: z.string().trim().min(1).max(100),
  species: z.string().trim().min(1).max(100),
}).strict()

export const publicAdoptionWorkDtoSchema = publicWorkBaseSchema.extend({
  adoptionStatus: adoptionStatusSchema,
  artist: z.string().trim().min(1).max(100).optional(),
}).strict()

export const publicWorkDtoSchema = publicWorkBaseSchema

const mutableWorkBaseSchema = z.object({
  suitType: suitTypeSchema.nullish(),
  slug: slugSchema,
  characterName: z.string().trim().min(1).max(100),
  species: z.string().trim().min(1).max(100),
  /** Accepted for older callers; ordering is managed by the featured collection. */
  sortOrder: z.number().int().nonnegative().optional(),
  featured: z.boolean(),
}).strict()

export const workFieldsSchema = z.discriminatedUnion('purpose', [
  mutableWorkBaseSchema.extend({
    purpose: z.literal('adoption'),
    adoptionStatus: adoptionStatusSchema,
    showInAdoptions: z.boolean().optional(),
    showInHomeAdoptions: z.boolean().optional(),
    artist: artistSchema.optional(),
    priceCnyMinor: z.number().int().positive().nullable(),
  }).strict(),
  mutableWorkBaseSchema.extend({ purpose: z.literal('commission') }).strict(),
  mutableWorkBaseSchema.extend({ purpose: z.literal('showcase') }).strict(),
])

export const createWorkRequestSchema = workFieldsSchema
export const updateWorkRequestSchema = versionedRequestSchema(workFieldsSchema)
export const updateWorkPresentationRequestSchema = versionedRequestSchema(
  z.object({
    featured: z.boolean().optional(),
    showInHomeAdoptions: z.boolean().optional(),
    mediaDescriptions: z.array(z.object({
      assetId: resourceIdSchema,
      alt: z.string().trim().min(1).max(500),
    }).strict()).min(1).max(7).refine(items => new Set(items.map(item => item.assetId)).size === items.length, '同一图片不能重复').optional(),
    ...workDisplaySettingsSchema.partial().shape,
    /** @deprecated 顺序只允许通过完整精选集合接口维护。 */
    sortOrder: z.number().int().nonnegative().optional(),
  }).strict().refine(input => input.showInHomeAdoptions !== undefined || input.featured !== undefined || input.mediaDescriptions !== undefined || input.showAdoptionCoverInDetail !== undefined || input.showDesignSheetInDetail !== undefined || input.adoptionCoverSource !== undefined, '请选择需要更新的展示设置或图片说明'),
)
export const deleteWorkRequestSchema = versionedRequestSchema(z.object({}).strict())
export const deleteWorkResponseSchema = apiSuccessSchema(
  z.object({ id: resourceIdSchema }).strict(),
)

const studioPhotoBaseSchema = z.object({
  compositions: imageCompositionsSchema.optional(),
  assetId: resourceIdSchema,
  alt: z.string().trim().min(1).max(500),
  primary: z.boolean(),
  focalX: z.number().min(0).max(1),
  focalY: z.number().min(0).max(1),
  crop: z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().gt(0).max(1),
    height: z.number().gt(0).max(1),
  }).strict().superRefine((crop, context) => {
    if (crop.x + crop.width > 1 || crop.y + crop.height > 1) {
      context.addIssue({ code: 'custom', message: '裁切区域超出图片边界' })
    }
  }),
}).strict()

export const studioPhotoInputSchema = studioPhotoBaseSchema

export const studioPhotoCollectionSchema = z.array(studioPhotoInputSchema)
  .max(5)
  .superRefine((photos, context) => {
    if (new Set(photos.map(photo => photo.assetId)).size !== photos.length) {
      context.addIssue({ code: 'custom', message: '同一资产不能重复关联' })
    }
    if (photos.length > 0 && photos.filter(photo => photo.primary).length !== 1) {
      context.addIssue({ code: 'custom', message: '出厂照必须且只能设置一张主图' })
    }
  })

export const replaceStudioPhotosRequestSchema = versionedRequestSchema(
  z.object({ photos: studioPhotoCollectionSchema }).strict(),
)

export const designSheetInputSchema = z.object({
  compositions: imageCompositionsSchema.optional(),
  assetId: resourceIdSchema,
  alt: z.string().trim().min(1).max(500),
}).strict()

export const replaceDesignSheetRequestSchema = versionedRequestSchema(
  z.object({ designSheet: designSheetInputSchema.nullable() }).strict(),
)

export const managedDesignSheetDtoSchema = designSheetInputSchema.extend({
  alt: z.string().trim().min(1).max(500).nullable(),
  version: resourceVersionSchema,
  status: z.enum(['PENDING', 'READY', 'FAILED']),
  width: z.number().int().positive().max(12_000),
  height: z.number().int().positive().max(12_000),
  position: z.literal(0),
  publicVariantCount: z.number().int().nonnegative(),
}).strict()

export const adoptionCoverInputSchema = studioPhotoBaseSchema.omit({
  primary: true,
}).extend({
  alt: z.string().trim().min(1).max(500),
}).strict()

export const replaceAdoptionCoverRequestSchema = versionedRequestSchema(
  z.object({ adoptionCover: adoptionCoverInputSchema.nullable() }).strict(),
)

export const managedAdoptionCoverDtoSchema = adoptionCoverInputSchema.extend({
  version: resourceVersionSchema,
  status: z.enum(['PENDING', 'READY', 'FAILED']),
  width: z.number().int().positive().max(12_000),
  height: z.number().int().positive().max(12_000),
  position: z.literal(0),
  publicVariantCount: z.number().int().nonnegative(),
}).strict()

export const managedStudioPhotoDtoSchema = studioPhotoBaseSchema.extend({
  version: resourceVersionSchema,
  status: z.enum(['PENDING', 'READY', 'FAILED']),
  width: z.number().int().positive().max(12_000),
  height: z.number().int().positive().max(12_000),
  position: z.number().int().min(0).max(4),
  publicVariantCount: z.number().int().nonnegative(),
}).strict()

const managedWorkBaseSchema = mutableWorkBaseSchema.extend({
  sortOrder: z.number().int().nonnegative(),
  homeAdoptionOrder: z.number().int().nonnegative().nullable().default(null),
  imageCompositionVersion: z.number().int().min(0).max(1).default(0),
  showAdoptionCoverInDetail: z.boolean().default(true),
  showDesignSheetInDetail: z.boolean().default(true),
  adoptionCoverSource: workDisplaySettingsSchema.shape.adoptionCoverSource.default('auto'),
  id: resourceIdSchema,
  version: resourceVersionSchema,
  publicationStatus: publicationStatusSchema,
  studioPhotos: z.array(managedStudioPhotoDtoSchema).max(5),
})

export const managedWorkDtoSchema = z.discriminatedUnion('purpose', [
  managedWorkBaseSchema.extend({
    purpose: z.literal('adoption'),
    adoptionStatus: adoptionStatusSchema.nullable(),
    showInHomeAdoptions: z.boolean(),
    showInAdoptions: z.boolean(),
    adoptionCover: managedAdoptionCoverDtoSchema.nullable(),
    designSheet: managedDesignSheetDtoSchema.nullable(),
    artist: artistSchema.default(null),
    priceCnyMinor: z.number().int().positive().nullable(),
  }).strict(),
  managedWorkBaseSchema.extend({ purpose: z.literal('commission') }).strict(),
  managedWorkBaseSchema.extend({ purpose: z.literal('showcase') }).strict(),
])

const workListItemBaseSchema = managedWorkBaseSchema.omit({
  studioPhotos: true,
}).extend({
  studioPhotoCount: z.number().int().min(0).max(5),
  primaryAssetId: resourceIdSchema.nullable(),
  portraitStudioPhotoAssetId: resourceIdSchema.nullable(),
})

export const workListItemDtoSchema = z.discriminatedUnion('purpose', [
  workListItemBaseSchema.extend({
    purpose: z.literal('adoption'),
    adoptionStatus: adoptionStatusSchema.nullable(),
    hasAdoptionArtwork: z.boolean(),
    showInHomeAdoptions: z.boolean(),
    adoptionCoverAssetId: resourceIdSchema.nullable(),
    designSheetAssetId: resourceIdSchema.nullable(),
    artist: artistSchema.default(null),
    priceCnyMinor: z.number().int().positive().nullable(),
  }).strict(),
  workListItemBaseSchema.extend({ purpose: z.literal('commission') }).strict(),
  workListItemBaseSchema.extend({ purpose: z.literal('showcase') }).strict(),
])

const publicSafeWorkPreviewBaseSchema = managedWorkBaseSchema.extend({
  mediaReady: z.boolean(),
})

export const publicSafeWorkPreviewDtoSchema = z.discriminatedUnion('purpose', [
  publicSafeWorkPreviewBaseSchema.extend({
    purpose: z.literal('adoption'),
    adoptionStatus: adoptionStatusSchema.nullable(),
    showInHomeAdoptions: z.boolean(),
    showInAdoptions: z.boolean(),
    adoptionCover: managedAdoptionCoverDtoSchema.nullable(),
    designSheet: managedDesignSheetDtoSchema.nullable(),
    artist: artistSchema.default(null),
    priceCnyMinor: z.number().int().positive().nullable(),
  }).strict(),
  publicSafeWorkPreviewBaseSchema.extend({ purpose: z.literal('commission') }).strict(),
  publicSafeWorkPreviewBaseSchema.extend({ purpose: z.literal('showcase') }).strict(),
])

export const managedWorkResponseSchema = apiSuccessSchema(managedWorkDtoSchema)
export const workListResponseSchema = apiSuccessSchema(z.array(workListItemDtoSchema))
export const adoptionStatusReviewResponseSchema = apiSuccessSchema(
  z.array(adoptionStatusReviewItemSchema),
)

export const featuredWorkOrderRequestSchema = z.object({
  payload: z.object({
    items: z.array(z.object({
      id: resourceIdSchema,
      expectedVersion: resourceVersionSchema,
    }).strict()),
  }).strict(),
}).strict().superRefine((input, context) => {
  const ids = input.payload.items.map(item => item.id)
  if (new Set(ids).size !== ids.length) {
    context.addIssue({
      code: 'custom',
      message: '排序列表中的作品不能重复',
      path: ['payload', 'items'],
    })
  }
})

export const featuredWorkOrderResponseSchema = apiSuccessSchema(
  z.array(workListItemDtoSchema),
)
export const publicSafeWorkPreviewResponseSchema = apiSuccessSchema(
  publicSafeWorkPreviewDtoSchema,
)
