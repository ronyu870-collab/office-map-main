import { assignmentOwners } from './assignmentOwners'
import { z } from 'zod'
import { submarketRank, type SystemConfig } from '@/src/lib/system-config'

export const snapshotSchema = z.object({
  people: z.array(z.object({ id: z.string(), name: z.string() })),
  projects: z.array(z.object({
    id: z.string(), name: z.string(), grade: z.string().nullable(), submarket: z.string().nullable(),
    owners: z.array(z.string()),
    owner_names: z.array(z.string()).optional(),
    review_version: z.string().regex(/^\d+$/).optional(),
  })),
  latestBatch: z.object({ batchId: z.uuid(), count: z.int().positive() }).nullish(),
})
export const categories = ['甲级（含超甲）', '乙级', '产业园'] as const
export type AssignmentKind = 'stock' | 'future'
export type Snapshot = z.infer<typeof snapshotSchema>
type Project = Snapshot['projects'][number]

export function category(grade: string | null) {
  const code = grade?.trim().toUpperCase()
  if (['A','P','GRADEA','甲级','超甲级','超甲','超甲级(PREMIUM)'].includes(code ?? '')) return categories[0]
  if (['B','B+','GRADEB','乙级'].includes(code ?? '')) return categories[1]
  if (['产业园','产业园区','BUSINESS PARK'].includes(code ?? '') || code?.includes('BP')) return categories[2]
  return '未分类'
}

export function assignmentModel(snapshot: Snapshot, orders: SystemConfig['submarket_order'], historicalNames?: Record<string,string>) {
  const people = new Map(snapshot.people.map(person => [person.id, person.name]))
  if (historicalNames) for (const row of snapshot.projects) for (const id of row.owners) {
    if (id && !people.has(id)) people.set(id,historicalNames[id] || id)
  }
  const projects = snapshot.projects.map(row => ({
    ...row, category: category(row.grade), owners: assignmentOwners(row.owners,historicalNames ? null : people),
  })).sort((a,b) => Number(!!a.owners.length) - Number(!!b.owners.length)
    || submarketRank(a.grade, a.submarket ?? '', orders) - submarketRank(b.grade, b.submarket ?? '', orders)
    || a.name.localeCompare(b.name, 'zh-CN'))
  function distribution(rows: typeof projects) {
    return categories.map(name => rows.filter(row => row.category === name).length)
  }
  const gaps = projects.filter(row => !row.owners.length)
  const loads = [...people].map(([id,name]) => {
    const person = {id,name}
    const assigned = projects.filter(row => row.owners.includes(person.id))
    return { ...person, total: assigned.length, distribution: distribution(assigned) }
  }).sort((a,b) => b.total - a.total)
  return { people, projects, gaps, distribution: distribution(gaps), loads }
}

export async function gapWorkbook(projects: Project[], scope: string) {
  const { createWorkbook, addSheet } = await import('@/src/lib/excel')
  const book = createWorkbook()
  addSheet(book, '未分配清单', [
    ['项目名称','大类','商圈','分配状态','范围','项目编号'],
    ...projects.filter(row => !row.owners.length).map(row => [
      row.name,category(row.grade),row.submarket,'未分配',scope,row.id,
    ]),
  ], { autoFilter: true, freezeColumns: 1 })
  return book
}
