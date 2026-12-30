import { z } from 'zod'

export const suitTypeSchema = z.enum(['fullsuit', 'partial'])
export type SuitType = z.infer<typeof suitTypeSchema>
export const suitLabels = { fullsuit: '全装', partial: '半装' } as const
export function suitLabel(value: SuitType | null | undefined, fallback = '未填写') {
  return value ? suitLabels[value] : fallback
}
