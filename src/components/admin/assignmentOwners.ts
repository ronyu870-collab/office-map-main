import { readEditPeriod } from '@/src/app/update/quarterlyEditLinks'
import type { AssignmentKind } from './projectAssignments'

export type AssignmentPeriod = { year: number; quarter: number }

export function closedPeriod(selected: AssignmentPeriod, active?: AssignmentPeriod) {
  return Boolean(active && (selected.year < active.year
    || (selected.year === active.year && selected.quarter < active.quarter)))
}

// The authenticated assignment snapshot excludes departed, banned, deleted and
// viewer accounts. Only closed periods retain the original unfiltered IDs.
export function assignmentOwners(ids: string[], eligible: Pick<ReadonlySet<string>,'has'> | null) {
  return [...new Set(ids.filter(id => id && (!eligible || eligible.has(id))))]
}

export function handoverHref(ownerId: string, kind: AssignmentKind, { year, quarter }: AssignmentPeriod) {
  return '/admin?' + new URLSearchParams({
    section: 'submissions', tab: 'assign', ownerId, kind,
    returnYear: String(year), returnQuarter: String(quarter),
  })
}

export function readHandover(search: string) {
  const query = new URLSearchParams(search)
  if (!query.has('ownerId') && !query.has('kind')) return null
  const owner = query.get('ownerId')?.trim() ?? ''
  const kind = query.get('kind')
  const period = readEditPeriod(query, true)
  if (!owner || !period || (kind !== 'stock' && kind !== 'future')
    || query.get('returnYear') !== String(period.year) || query.get('returnQuarter') !== String(period.quarter)
    || ['ownerId', 'kind', 'returnYear', 'returnQuarter'].some(key => query.getAll(key).length !== 1)) {
    return { error: '交接链接缺少有效的负责人、项目类型或季度，请从用户详情重新进入。' } as const
  }
  return { owner, kind, period } as const
}
