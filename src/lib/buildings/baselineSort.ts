import { SUBMARKET_ORDER, submarketRank } from '@/src/lib/system-config/defaults'

export const gradeLabels = { A: '甲级（含超甲）', B: '乙级', BP: '产业园' } as const
export type GradeGroup = keyof typeof gradeLabels
export const gradeGroups = Object.keys(gradeLabels) as GradeGroup[]
export interface BaselineBuilding {
  id: string
  name: string
  grade: string | null
  submarket: string | null
  sort_order?: number | null
}
export type SortGroup = { grade_group: GradeGroup; submarket: string; ordered_building_ids: string[] }

export function baselineGrade(raw?: string | null): GradeGroup | null {
  const grade = raw?.trim().toUpperCase() ?? ''
  if (['P','A','GRADEA','甲级','甲级（含超甲）','超甲级','超甲','超甲级(PREMIUM)'].includes(grade)) return 'A'
  if (['B','GRADEB','乙级'].includes(grade)) return 'B'
  if (['BP','产业园','产业园区'].includes(grade)) return 'BP'
  return null
}

export function baselineComparator(orders = SUBMARKET_ORDER) {
  const rank = (grade: GradeGroup | null) => grade ? gradeGroups.indexOf(grade) : gradeGroups.length
  const position = (n?: number | null) => n && n > 0 ? n : Number.MAX_SAFE_INTEGER
  return (a: BaselineBuilding, b: BaselineBuilding) => {
    const ga = baselineGrade(a.grade), gb = baselineGrade(b.grade)
    const ma = a.submarket?.trim() ?? '', mb = b.submarket?.trim() ?? ''
    return rank(ga) - rank(gb)
      || submarketRank(ga, ma, orders) - submarketRank(gb, mb, orders)
      || ma.localeCompare(mb, 'zh-CN')
      || position(a.sort_order) - position(b.sort_order)
      || a.name.localeCompare(b.name, 'zh-CN') || a.id.localeCompare(b.id)
  }
}
