import { suitLabels, suitTypeSchema } from '~~/shared/schemas/suit-type'
import type { SuitType } from '~~/shared/schemas/suit-type'

export const suitOptions = suitTypeSchema.options.map(value => ({ value, label: suitLabels[value] }))
export const workSuitOptions = [...suitOptions, { value: '', label: '不展示' }] as const
export const manualSuitOptions = [...suitOptions, { value: '', label: '未填写' }] as const
export type SuitFilter = SuitType | 'all' | ''
export const allSuits = { value: 'all', label: '全部类型' } as const
