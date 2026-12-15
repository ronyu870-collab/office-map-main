import { assignmentOwners } from './assignmentOwners'
import { draftEntries, type AdminDraftEntry } from './submissionReliability'
import type { BaselineBuilding } from '@/src/lib/buildings/baselineSort'

export const statuses = {
  submitted: { label: '已交', color: 'bg-emerald-50 text-emerald-800' },
  draft: { label: '有草稿未提交', color: 'bg-orange-50 text-orange-800' },
  untouched: { label: '完全未动', color: 'bg-red-50 text-red-800' },
}
export type Status = keyof typeof statuses
export type DraftRow = { user_id: string; record_year: number; record_quarter: number; draft_data: unknown }
type Assignment = { id: string; user_id: string }
type Submission = Assignment & { owner_user_id?: string | null }
export function overviewRows(projects: BaselineBuilding[], assignments: Assignment[], submissions: Submission[],
  drafts: DraftRow[], kind: AdminDraftEntry['kind'], year: number, quarter: number, eligible: ReadonlySet<string> | null) {
  const owners = new Map<string,Set<string>>()
  const submitted = new Map<string,Set<string>>()
  function add(map: typeof owners, id: string, user: string) {
    if (!map.has(id)) map.set(id,new Set())
    map.get(id)!.add(user)
  }
  for (const a of assignments) if (a.user_id) add(owners,a.id,a.user_id)
  for (const [id,ids] of owners) owners.set(id,new Set(assignmentOwners([...ids],eligible)))
  for (const s of submissions) add(submitted,s.id,s.owner_user_id ?? s.user_id)
  const entries = new Map<string,AdminDraftEntry[]>()
  for (const draft of drafts) {
    if ((eligible && !eligible.has(draft.user_id)) || draft.record_year !== year || draft.record_quarter !== quarter) continue
    for (const entry of draftEntries(draft.draft_data)) {
      if (entry.kind !== kind || (owners.has(entry.id) && !owners.get(entry.id)?.has(draft.user_id))) continue
      if (!entries.has(entry.id)) entries.set(entry.id,[])
      entries.get(entry.id)!.push(entry)
    }
  }
  return projects.map(project => {
    const ids = [...owners.get(project.id) ?? []]
    const done = submitted.get(project.id)
    const details = entries.get(project.id) ?? []
    const status: Status = done ? 'submitted' : details.length ? 'draft' : 'untouched'
    return { ...project, owners: ids, done, status, details }
  })
}

export function ownerProgress(rows: ReturnType<typeof overviewRows>) {
  const byOwner = new Map<string,{total:number;completed:number}>()
  for (const row of rows) for (const id of row.owners) {
    const state = byOwner.get(id) ?? { total: 0, completed: 0 }
    state.total++
    if (row.done?.has(id)) state.completed++
    byOwner.set(id,state)
  }
  return [...byOwner].map(([id,state]) => ({id,...state,rate:Math.round(100*state.completed/state.total)}))
}
