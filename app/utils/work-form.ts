import type { SuitType } from '~~/shared/schemas/suit-type'
import type {
  AdoptionStatus,
  ManagedWorkDto,
  WorkFields,
  WorkPurpose,
} from '../../shared/types/contracts'
import { PUBLIC_FEATURED_LIMIT } from '~~/shared/constants/featured'
import { ADOPTION_CATALOG_MEDIA_HINT } from '~~/shared/schemas/work'
import { parseCnyYuanInput, toCnyYuanInput } from './price'

export { PUBLIC_FEATURED_LIMIT }

export interface WorkBasicsForm {
  artist: string
  adoptionStatus: AdoptionStatus | ''
  showInHomeAdoptions?: boolean
  showInAdoptions?: boolean
  characterName: string
  featured: boolean
  priceYuan: string
  purpose: WorkPurpose
  slug: string
  suitType: SuitType | ''
  species: string
}

export interface WorkFormErrors {
  showInAdoptions?: string
  artist?: string
  adoptionStatus?: string
  characterName?: string
  price?: string
  slug?: string
  species?: string
}

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function emptyWorkForm(): WorkBasicsForm {
  return {
    artist: '',
    adoptionStatus: '',
    characterName: '',
    featured: false,
    priceYuan: '',
    purpose: 'commission',
    slug: '',
    suitType: '',
    species: '',
  }
}

export function hasAdoptionArtwork(work: ManagedWorkDto | null) {
  return work?.purpose === 'adoption'
    && (work.designSheet?.status === 'READY' || work.adoptionCover?.status === 'READY')
}

export function workFormFromDto(dto: ManagedWorkDto): WorkBasicsForm {
  const adoption = dto.purpose === 'adoption' ? dto : null
  return {
    artist: adoption?.artist ?? '',
    adoptionStatus: adoption?.adoptionStatus ?? '',
    ...(adoption && (hasAdoptionArtwork(adoption) || !adoption.showInHomeAdoptions)
      ? { showInHomeAdoptions: adoption.showInHomeAdoptions } : {}),
    ...(adoption && hasAdoptionArtwork(adoption) ? { showInAdoptions: adoption.showInAdoptions } : {}),
    characterName: dto.characterName,
    featured: dto.featured,
    priceYuan: adoption?.priceCnyMinor != null
      ? toCnyYuanInput(adoption.priceCnyMinor)
      : '',
    purpose: dto.purpose,
    slug: dto.slug,
    suitType: dto.suitType ?? '',
    species: dto.species,
  }
}

export function validateWorkForm(form: WorkBasicsForm, artworkReady = false): WorkFormErrors {
  const errors: WorkFormErrors = {}
  if (form.characterName.trim() === '') {
    errors.characterName = '角色名为必填项'
  }
  if (form.species.trim() === '') {
    errors.species = '物种为必填项'
  }
  if (!SLUG_PATTERN.test(form.slug.trim())) {
    errors.slug = '只能使用小写字母、数字与连字符，且不能以连字符开头或结尾'
  }
  if (form.purpose === 'adoption') {
    if (form.showInAdoptions && !artworkReady) {
      errors.showInAdoptions = ADOPTION_CATALOG_MEDIA_HINT
    }
    if (form.artist.trim().length > 100) {
      errors.artist = '画师署名最多100个字符'
    }
    if (form.adoptionStatus === '') {
      errors.adoptionStatus = '请由负责人确认真实领养状态'
    }
    const price = parseCnyYuanInput(form.priceYuan)
    if (price.error) {
      errors.price = price.error
    }
  }
  return errors
}

export function hasWorkFormError(errors: WorkFormErrors) {
  return Object.values(errors).some(Boolean)
}

export function toWorkFieldsPayload(form: WorkBasicsForm): WorkFields {
  const base = {
    slug: form.slug.trim(),
    characterName: form.characterName.trim(),
    suitType: form.suitType || null,
    species: form.species.trim(),
    featured: form.featured,
  }
  if (form.purpose === 'adoption') {
    if (form.adoptionStatus === '') {
      throw new Error('Adoption status must be confirmed before saving.')
    }
    return {
      ...base,
      purpose: 'adoption',
      adoptionStatus: form.adoptionStatus,
      ...(form.showInHomeAdoptions !== undefined ? { showInHomeAdoptions: form.showInHomeAdoptions } : {}),
      ...(form.showInAdoptions !== undefined ? { showInAdoptions: form.showInAdoptions } : {}),
      artist: form.artist.trim() || null,
      priceCnyMinor: parseCnyYuanInput(form.priceYuan).minorUnits ?? null,
    }
  }
  return { ...base, purpose: form.purpose }
}

export function workFormSnapshot(form: WorkBasicsForm) {
  const base = {
    characterName: form.characterName.trim(),
    featured: form.featured,
    purpose: form.purpose,
    slug: form.slug.trim(),
    suitType: form.suitType || null,
    species: form.species.trim(),
  }
  if (form.purpose !== 'adoption') {
    return JSON.stringify(base)
  }
  const price = parseCnyYuanInput(form.priceYuan)
  return JSON.stringify({
    ...base,
    adoptionStatus: form.adoptionStatus,
    showInHomeAdoptions: form.showInHomeAdoptions ?? true,
    showInAdoptions: form.showInAdoptions,
    artist: form.artist.trim() || null,
    priceCnyMinor: price.error ? form.priceYuan.trim() : price.minorUnits ?? null,
  })
}
