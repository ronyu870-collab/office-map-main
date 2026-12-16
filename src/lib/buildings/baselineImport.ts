import { baselineComparator, baselineGrade, type BaselineBuilding, type SortGroup } from './baselineSort'

const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase()

export async function readBaseline(input: File | string) {
  if (input instanceof File && (input.size > 5_000_000 || !/\.(csv|xlsx)$/i.test(input.name))) {
    throw new Error('请选择 5 MB 以内的 XLSX 或 CSV 文件')
  }
  const xlsx = await import('xlsx')
  const binary = typeof input !== 'string' && /\.xlsx$/i.test(input.name)
  const source = typeof input === 'string' ? input : binary ? await input.arrayBuffer() : await input.text()
  const workbook = xlsx.read(source, { type: binary ? 'array' : 'string', raw: true, sheetRows: 10002 })
  return workbook.SheetNames.map(name => {
    const sheet = workbook.Sheets[name]
    const extent = xlsx.utils.decode_range(sheet['!fullref'] || sheet['!ref'] || 'A1')
    if (extent.e.r > 10000 || extent.e.c > 100) throw new Error('请将每张表控制在 1 万行、100 列以内')
    return xlsx.utils.sheet_to_json<string[]>(sheet, { header: 1, defval: '', blankrows: false, raw: false })
  })
}

export function matchBaseline(sheets: string[][][], buildings: BaselineBuilding[], compare = baselineComparator()) {
  const groups = new Map<string, SortGroup & { expectedOrderedIds: string[] }>()
  const unmatched: string[] = []
  const matched: BaselineBuilding[] = []
  const used = new Set<string>()
  const directory = new Map<string, BaselineBuilding[]>()
  for (const b of buildings) {
    const key = normalize(b.name)
    directory.set(key, [...directory.get(key) ?? [], b])
  }
  for (const rows of sheets) {
    if (!rows.length) continue
    const headers = rows[0].map(normalize)
    const nameAt = headers.findIndex(h => ['楼宇','项目','楼名','名称','楼宇名称','项目名称','写字楼名称','name','name_cn'].includes(h))
    const marketAt = headers.findIndex(h => ['商圈','子市场','submarket'].includes(h))
    const gradeAt = headers.findIndex(h => ['大类','等级','楼宇等级','grade'].includes(h))
    for (const row of rows.slice(nameAt < 0 ? 0 : 1)) {
      const name = row[nameAt >= 0 ? nameAt : /^\d+$/.test(row[0]) && row.length > 1 ? 1 : 0]?.trim() ?? ''
      const market = row[marketAt]?.trim(), grade = row[gradeAt]?.trim()
      const candidates = (directory.get(normalize(name)) ?? []).filter(b =>
        (!market || market === b.submarket?.trim()) && (!grade || baselineGrade(grade) === baselineGrade(b.grade)))
      const b = candidates[0]
      const category = baselineGrade(b?.grade)
      if (!b || !category || candidates.length !== 1 || used.has(b.id)) {
        const reason = candidates.length > 1 ? '重名，请补充大类或商圈' : b && used.has(b.id) ? '重复' : '未匹配'
        unmatched.push((name || row.join(' ')) + ' · ' + reason)
        continue
      }
      used.add(b.id)
      matched.push(b)
      const submarket = b.submarket?.trim() ?? ''
      const key = JSON.stringify([category, submarket])
      const group = groups.get(key) ?? { grade_group: category, submarket, ordered_building_ids: [] as string[], expectedOrderedIds: [] as string[] }
      group.ordered_building_ids.push(b.id)
      groups.set(key, group)
    }
  }
  // Snapshot every member, including rows omitted from the imported list.
  for (const b of [...buildings].sort(compare)) {
    const key = JSON.stringify([baselineGrade(b.grade), b.submarket?.trim() ?? ''])
    groups.get(key)?.expectedOrderedIds.push(b.id)
  }
  return { matched, unmatched, groups: [...groups.values()] }
}
