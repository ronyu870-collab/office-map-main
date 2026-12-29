'use client'
import { useState, useRef, useCallback, useLayoutEffect, useMemo } from 'react'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { confirmWorkbookExit, isWorkbookSource, useDraftWorkbook, workbookSource, type WorkbookSource } from '@/src/hooks/useDraftWorkbook'
import type { DraftFile } from '@/src/lib/drafts/types'
import { leaseRevisionPatch } from './recordModel'
import { gridTask } from './useGridRecovery'
import { supabase } from '@/src/services/supabaseClient'
import { logAction } from '@/src/utils/audit'
import { getSession } from '@/src/services/Auth'
import { isDraftObject } from '@/src/lib/drafts/form'
import { useSystemConfig } from '@/src/lib/system-config/client'
import { deriveVacancyPercentFromArea, vacancyRatioToPercent, validateQuarterlyMetricUnits } from '@/src/lib/quarterly/unitConversion'
import type { ColDef, TableConfig, DictBundle } from '../types'
import { parseUploadCellValue } from '../uploadValueParser'
import { leasePeriod, leaseSubmitter } from '../tableConfigs'
import {
  XLSX_SHEET_ROW_LIMIT,
  validateXlsxRowBudget,
  validateXlsxUploadFile,
} from './xlsxSecurity'


type MatchRow = Record<string, unknown>
type Entry = { line: number; row: MatchRow; existing?: MatchRow }
type Review = { line: number; reason: string; matches: MatchRow[] }
type QuarterImpact = { year: number; quarter: number; existing: number; inserted: number }
type Preview = {
  entries: Entry[]; inserted: number; updated: number; invalid: number; errors: string[]
  reviews: Review[]; quarters: QuarterImpact[]
}
type UploadDraft = {
  table: string; source: WorkbookSource; completed: number[]; errors: string[]
  preview: Preview | null; columns: string[]
}

const validLine = (line: number) => Number.isSafeInteger(line) && line > 0
const stringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string')

function readablePreview(preview: Preview) {
  return Array.isArray(preview.entries) && preview.entries.every(entry => entry && validLine(entry.line) &&
    isDraftObject(entry.row) && (!entry.existing || isDraftObject(entry.existing))) &&
    [preview.inserted, preview.updated, preview.invalid].every(count => Number.isSafeInteger(count) && count >= 0) &&
    stringList(preview.errors) &&
    Array.isArray(preview.reviews) && preview.reviews.every(item => item && validLine(item.line) &&
      typeof item.reason === 'string' && Array.isArray(item.matches) && item.matches.every(isDraftObject)) &&
    Array.isArray(preview.quarters) && preview.quarters.every(item => item &&
      [item.year, item.quarter, item.existing, item.inserted].every(Number.isSafeInteger))
}

function unfinished(preview: Preview, completed: number[]): Preview {
  if (!completed.length) return preview
  const done = new Set(completed)
  const entries = preview.entries.filter(row => !done.has(row.line))
  const updated = entries.filter(row => row.existing).length
  return { ...preview, entries, quarters: [], inserted: entries.length - updated, updated }
}

const uploadLabel = (col: ColDef) => col.uploadUnit === 'vacancy-percent' ? '空置率（%）' : col.label
const periodFields = new Set(['transaction_date', 'transaction_year', 'transaction_quarter'])
const metricQuarter = (row: MatchRow) => `${row.record_year}Q${row.record_quarter}`
type Period = ReturnType<typeof leasePeriod>

// Index one company, building and area. A precise day never matches another
// day. If either side has only a quarter, every deal in that quarter competes.
function indexLeasePeriods(rows: MatchRow[]) {
  const periods = new Map<MatchRow, Period>()
  const invalid = new Map<MatchRow, string>()
  const groups = new Map<string, MatchRow[]>()
  function add(key: string, row: MatchRow) {
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  for (const row of rows) {
    try {
      const period = leasePeriod(row)
      periods.set(row, period)
      const quarter = period.transaction_year + period.transaction_quarter
      add(quarter, row)
      add(period.transaction_date ?? 'undated:' + quarter, row)
    } catch (err) {
      invalid.set(row, err instanceof Error ? err.message : '成交期间无效')
    }
  }
  // Duplicate rows in a large workbook must share their candidate list.
  const combined = new Map<string, MatchRow[]>()
  function candidates(period: Period) {
    const quarter = period.transaction_year + period.transaction_quarter
    if (!period.transaction_date) return groups.get(quarter) ?? []
    const exact = groups.get(period.transaction_date) ?? []
    const undated = groups.get('undated:' + quarter)
    if (!undated) return exact
    if (!exact.length) return undated
    const cached = combined.get(period.transaction_date)
    if (cached) return cached
    const matches = exact.concat(undated)
    combined.set(period.transaction_date, matches)
    return matches
  }
  return { periods, invalid, candidates }
}

function matchLeaseGroup(input: Entry[], existing: MatchRow[], entries: Entry[], reviews: Review[]) {
  const file = indexLeasePeriods(input.map(item => item.row))
  const stored = indexLeasePeriods(existing)
  for (const { line, row } of input) {
    const period = file.periods.get(row)
    if (!period || stored.invalid.size) {
      const reason = file.invalid.get(row) ?? '相关旧成交的期间不完整或有冲突'
      reviews.push({ line, reason, matches: existing })
      continue
    }
    const matches = stored.candidates(period)
    const prior = matches[0]
    const oldPeriod = prior && stored.periods.get(prior)
    let reason = ''
    if (matches.length > 1) reason = `匹配到 ${matches.length} 条旧成交，无法唯一定位`
    else if (file.candidates(period).length > 1 || (oldPeriod && file.candidates(oldPeriod).length > 1)) {
      reason = '表内匹配字段重复或多行指向同一条旧成交'
    } else if (prior && (!prior.id || !prior.updated_at)) {
      reason = '旧成交缺少版本信息，请刷新核对'
    }
    if (reason) reviews.push({ line, reason, matches })
    else entries.push({ line, row: { ...row, ...period }, existing: prior })
  }
}

function quarterImpacts(entries: Entry[], existing: Map<string, number>) {
  const affected = new Map<string, QuarterImpact>()
  for (const { row, existing: prior } of entries) {
    const key = metricQuarter(row)
    const impact = affected.get(key) ?? {
      year: Number(row.record_year), quarter: Number(row.record_quarter),
      existing: existing.get(key) ?? 0, inserted: 0,
    }
    if (!prior) impact.inserted++
    affected.set(key, impact)
  }
  return [...affected.values()].sort((a, b) => a.year - b.year || a.quarter - b.quarter)
}

/**
 * XLSX 导入 hook — 模板下载 + 智能匹配 upsert
 */
export function useXlsxImport(
  config: TableConfig,
  dicts: DictBundle,
  fetchRows: () => Promise<void | boolean>,
  showToast: (msg: string, ok?: boolean) => void,
  onRefreshDicts?: () => Promise<void>,
) {
  const [uploading, setUploading] = useState(false)
  const [importErrors, setImportErrors] = useState<string[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const saving = useRef(false)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [committing, setCommitting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const { vacancy_area_mismatch_pp: tolerance } = useSystemConfig().anomaly_thresholds
  const writableCols = config.cols.filter(c => !c.readOnly)
  const isLease = config.table === 'lease_transactions'
  const isMetric = config.table === 'building_metrics'
  const prefix = gridTask(config, 'gridImport')
  const [taskId, setTaskId] = useState('')
  const [source, setSource] = useState<WorkbookSource | null>(null)
  const [original, setOriginal] = useState<File | null>(null)
  const [completed, setCompleted] = useState<number[]>([])
  const [review, setReview] = useState(false)
  // Large workbooks are replayed from the private original. Serialize at most
  // once per preview, never once per receipt or status animation.
  const compact = useMemo(() => preview && preview.entries.length + preview.reviews.length <= 1500 &&
    preview.reviews.reduce((total, item) => total + item.matches.length, 0) <= 1500 &&
    new TextEncoder().encode(JSON.stringify(preview)).length < 750_000 ? preview : null, [preview])
  const stateFor = (lines: number[], errors: string[]): UploadDraft | undefined => source ? {
    table: config.table, source, completed: lines, errors: errors.slice(0, 100),
    preview: compact, columns: writableCols.filter(c => !c.hidden).map(c => c.key),
  } : undefined
  const draft = useFormDraft<UploadDraft>({
    form: { ...prefix, draftId: taskId },
    enabled: !config.hideUpload && taskId.startsWith(prefix.draftId + ':'),
    value: committing ? undefined : stateFor(completed, importErrors),
    dirty: !!source,
    onRecover: data => {
      const lines = data.completed ?? []
      if (config.table !== data.table || !isWorkbookSource(data.source) || !Array.isArray(lines) ||
        !lines.every(validLine) || new Set(lines).size !== lines.length) throw new Error('预检记录与当前表不符。')
      // A damaged optional preview must neither crash the dialog nor grant
      // permission to write. Rebuild it from the verified original below.
      const checked = data.preview && readablePreview(data.preview) ? unfinished(data.preview, lines) : null
      setSource(data.source)
      setOriginal(null)
      setCompleted(lines)
      setPreview(checked)
      setImportErrors(stringList(data.errors) ? data.errors : [])
      // Stored rows are for display only. The uploader must recheck the
      // original against current foreign keys, permissions and match rows.
      setReview(true)
    },
  })
  const onUploaded = useCallback((attachment: DraftFile) =>
    setSource(prev => prev ? { ...prev, attachment } : null), [])
  const pageActor = useAdminOperator()?.userId
  const book = useDraftWorkbook(draft.cloud, source, original, onUploaded, pageActor)
  function selectTask(id: string) {
    setTaskId(id)
    setSource(null)
    setPreview(null)
    setOriginal(null)
    setReview(false)
    setCompleted([])
    setImportErrors([])
  }

  async function recheck() {
    if (uploading || saving.current || !source) return
    setUploading(true)
    try {
      const input = original ?? await book.load()
      book.assertAllowed()
      readFile(input, completed)
    } catch {
      setUploading(false)
      showToast('尚未读取到原件，请在最初上传的设备继续同步。', false)
    }
  }


  // ── XLSX 模板下载 ──
  const downloadTemplate = useCallback(async () => {
    const visibleWritable = writableCols.filter(c => !c.hidden)
    const header = visibleWritable.map(uploadLabel)

    const instructions = visibleWritable.map(col => {
      if (isLease && periodFields.has(col.key)) {
        if (col.key === 'transaction_date') return '格式：YYYY-MM-DD；未填日期须填写成交年份和季度'
        return col.key === 'transaction_year' ? '填写四位年份；已填成交日期时自动推算' : '填写 Q1 至 Q4；已填成交日期时自动推算'
      }
      const parts: string[] = []
      const isRequired = config.uploadMatchKeys?.includes(col.key) || col.required
      if (isRequired) {
        parts.push('【必填】')
      }
      if (col.foreignKey && dicts[col.foreignKey]) {
        parts.push('填写名称，系统自动匹配')
      } else if (col.displayMap) {
        parts.push(`填写：${Object.values(col.displayMap).join('/')}`)
      } else if (col.type === 'boolean') {
        parts.push(isRequired ? '填写：是 或 否' : '填写：是 或 否；更新时留空保留原值')
      } else if (col.uploadUnit === 'vacancy-percent') {
        parts.push('填写百分数，15 表示 15%，0.5 表示 0.5%')
      } else if (col.type === 'number') {
        parts.push(isRequired ? '填写数字' : '填写数字；更新时留空保留原值')
      } else if (col.type === 'date') {
        parts.push(isRequired ? '格式：YYYY-MM-DD' : '格式：YYYY-MM-DD；更新时留空保留原值')
      } else if (col.type === 'jsonb') {
        parts.push('填写JSON格式')
      } else if (col.type === 'textarea') {
        parts.push(isRequired ? '文本' : '文本；更新时留空保留原值')
      } else {
        parts.push(isRequired ? '文本' : '文本；更新时留空保留原值')
      }
      return parts.join('；')
    })

    const excel = await import('@/src/lib/excel').catch(() => null)
    if (!excel) { showToast('Excel 工具加载失败，请重试', false); return }
    const wb = excel.createWorkbook()
    excel.addSheet(wb, '上传数据', [header, instructions], { freezeRows: 2, freezeColumns: 1 })
    excel.addSheet(wb, '填写说明', [['项目', '填写要求'], ['数据位置', '请从上传数据的第 3 行开始填写'],
      ['更新记录', '留空保留原值，确认导入前可逐行核对错误'],
      ...(isLease ? [['匹配方式', config.uploadDescription ?? '']] : []), ...header.map((label, i) => [label, instructions[i]])])
    const filename = `${config.label}_上传模板.xlsx`
    await excel.downloadWorkbook(wb, filename)
    logAction(undefined, 'EXPORT_TEMPLATE', {
      export_type: 'upload_template',
      table: config.table,
      table_label: config.label,
      file_name: filename,
      target_name: filename,
    })
  }, [config, dicts, isLease, writableCols, showToast])

  const triggerUpload = useCallback(() => {
    setImportErrors([])
    fileInputRef.current?.click()
  }, [])

  // ── XLSX 文件读取 ──
  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || uploading || saving.current) return

    const fileError = validateXlsxUploadFile(file)
    e.target.value = ''
    if (fileError) {
      showToast(fileError, false)
      return
    }

    try {
      const metadata = workbookSource(file)
      selectTask(gridTask(config, 'gridImport', crypto.randomUUID()).draftId)
      setSource(metadata)
      setOriginal(file)
      readFile(file, [])
    } catch (cause) {
      showToast(cause instanceof Error && cause.message.includes('文件名') ? cause.message : '无法保存文件，请检查文件名和大小。', false)
    }
  }

  function readFile(file: File, done: number[]) {
    setUploading(true)
    setImportErrors([])
    const reader = new FileReader()
    reader.onerror = () => { setUploading(false); showToast('文件读取失败，请重新选择', false) }
    reader.onload = async (ev) => {
      try {
        const XLSX = await import('xlsx')
        const data = new Uint8Array(ev.target?.result as ArrayBuffer)
        const workbook = XLSX.read(data, {
          type: 'array',
          cellFormula: false,
          cellDates: true,
          cellHTML: false,
          cellStyles: false,
          cellNF: true,
          bookVBA: false,
          sheetRows: XLSX_SHEET_ROW_LIMIT,
        })
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '', UTC: true }) as unknown[][]
        const budgetError = validateXlsxRowBudget(rows)
        if (budgetError) {
          showToast(budgetError, false)
          return
        }
        // Excel stores a formatted 15% as 0.15. Use the cell format, never its magnitude.
        const percentColumn = writableCols.filter(c => !c.hidden).findIndex(c => c.uploadUnit === 'vacancy-percent')
        if (percentColumn >= 0 && firstSheet['!ref']) {
          const start = XLSX.utils.decode_range(firstSheet['!ref']).s
          rows.forEach((row, index) => {
            const cell = firstSheet[XLSX.utils.encode_cell({ r: start.r + index, c: start.c + percentColumn })]
            if (typeof cell?.v === 'number' && /%/.test(String(cell.z ?? '').replace(/"[^"]*"|\\./g, ''))) {
              row[percentColumn] = cell.v * 100
            }
          })
        }
        if (mounted.current) await processWorkbook(rows, firstSheet['!ref'] ? XLSX.utils.decode_range(firstSheet['!ref']).s.r : 0, done)
      } catch {
        showToast('无法完成预检，请核对文件格式或稍后重试。', false)
      } finally { setUploading(false) }
    }
    reader.readAsArrayBuffer(file)
  }

  // ── 单元格转字符串 ──
  function cellToString(cell: unknown): string {
    if (cell === null || cell === undefined) return ''
    if (typeof cell === 'number') return String(cell)
    if (typeof cell === 'boolean') return cell ? '是' : '否'
    // Paired with sheet_to_json's UTC option, so the workbook's calendar day
    // survives time zones and daylight saving transitions.
    if (cell instanceof Date) return Number.isFinite(cell.valueOf()) ? cell.toISOString().slice(0, 10) : '日期无效'
    return String(cell).trim()
  }

  // ── 数据解析与导入 ──
  async function processWorkbook(rows: unknown[][], offset: number, done: number[]) {
    // 过滤全空行
    const nonEmptyRows = rows
      .map((cells, index) => ({ cells, line: index + offset + 1 }))
      .filter(({ cells }) => cells.some(c => cellToString(c) !== ''))
    if (nonEmptyRows.length < 2) { showToast('XLSX 文件为空或只有表头', false); return }

    const visibleWritable = writableCols.filter(c => !c.hidden)
    const headerRow = nonEmptyRows[0].cells.map(c => cellToString(c))
    const expectedLabels = visibleWritable.map(uploadLabel)

    if (headerRow.length !== expectedLabels.length || !headerRow.every((h, i) => h === expectedLabels[i])) {
      showToast('表头不匹配，请先点击「下载上传模板」获取标准模板', false); return
    }

    // 跳过说明行
    let dataStartIdx = 1
    if (nonEmptyRows.length > 1) {
      const secondRow = nonEmptyRows[1].cells.map(c => String(c ?? '')).join('')
      if (secondRow.includes('【必填】') || nonEmptyRows[1].cells.every(cell => /^(填写|文本|格式：)/.test(cellToString(cell)))) {
        dataStartIdx = 2
      }
    }

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const errors: string[] = []
    const parsed: Entry[] = []
    if (nonEmptyRows.length === dataStartIdx) { showToast('请在说明行下方填写数据', false); return }

    // 构建外键反向字典（检测同名冲突）
    const reverseDicts: Record<string, Record<string, string>> = {}
    const allColsForDict = [...writableCols]
    if (config.uploadMatchKeys) {
      for (const mk of config.uploadMatchKeys) {
        if (!writableCols.some(c => c.key === mk)) {
          const col = config.cols.find(c => c.key === mk)
          if (col) allColsForDict.push(col)
        }
      }
    }
    for (const col of allColsForDict) {
      if (col.foreignKey && dicts[col.foreignKey] && !reverseDicts[col.key]) {
        reverseDicts[col.key] = Object.create(null)
        const activeIds = col.foreignKey === 'buildings' ? dicts.active_building_ids ?? {} : {}
        const candidates = new Map<string, string[]>()
        for (const [id, name] of Object.entries(dicts[col.foreignKey])) {
          if (!candidates.has(name)) candidates.set(name, [])
          candidates.get(name)!.push(id)
        }
        for (const [name, ids] of candidates) {
          const active = ids.filter(id => activeIds[id])
          const matches = active.length ? active : ids
          reverseDicts[col.key][name] = matches.length === 1 ? matches[0] : ''
        }
      }
    }

    for (let i = dataStartIdx; i < nonEmptyRows.length; i++) {
      const { cells, line: rowNum } = nonEmptyRows[i]
      const before = errors.length
      const rowData: MatchRow = {}

      visibleWritable.forEach((col, idx) => {
        const raw = cellToString(cells[idx])
        if (isLease && periodFields.has(col.key)) {
          // Validate the period as a unit, retaining candidates for manual review.
          if (raw) rowData[col.key] = raw
          return
        }
        const parsedCell = parseUploadCellValue(col, raw)

        if (parsedCell.kind === 'skip') {
          if (col.required || config.uploadMatchKeys?.includes(col.key)) errors.push(`第 ${rowNum} 行 - ${col.label}不能为空`)
          return
        }
        if (parsedCell.kind === 'error') {
          errors.push(`第 ${rowNum} 行 - ${col.label}：${parsedCell.message}`)
          return
        }

        if (col.foreignKey && !reverseDicts[col.key]) {
          errors.push(`第 ${rowNum} 行 - ${col.label}名录未加载`)
        } else if (col.foreignKey && reverseDicts[col.key]) {
          const foreignValue = String(parsedCell.value)
          if (uuidRegex.test(foreignValue) && Object.hasOwn(dicts[col.foreignKey], foreignValue)) {
            rowData[col.key] = foreignValue
          } else {
            let resolvedId = reverseDicts[col.key][foreignValue]
            if (resolvedId === undefined && col.foreignKey === 'buildings' && dicts['building_former_names']) {
              resolvedId = Object.hasOwn(dicts.building_former_names, foreignValue) ? dicts.building_former_names[foreignValue] : ''
            }
            if (!resolvedId) {
              errors.push(`第 ${rowNum} 行 - ${col.label}：无法唯一匹配名为 "${foreignValue}" 的记录`)
            } else {
              rowData[col.key] = resolvedId
            }
          }
        } else {
          rowData[col.key] = parsedCell.value
        }
      })

      if (isLease && typeof rowData.area_sqm === 'number' && rowData.area_sqm <= 0) {
        errors.push(`第 ${rowNum} 行 - 成交面积必须大于 0`)
      }
      if (errors.length === before) parsed.push({ line: rowNum, row: rowData })
    }

    const matchKeys = config.uploadMatchKeys ?? []
    const source = isLease ? 'lease_transactions_active_v1' : config.table
    const primaryKey = source === 'building_current_data' ? 'building_id' : 'id'
    const entries: Entry[] = []
    const reviews: Review[] = []
    const existingByQuarter = new Map<string, number>()
    if (matchKeys.length && parsed.length) {
      const fields = new Set([primaryKey, ...matchKeys])
      if (config.table === 'building_metrics') {
        for (const field of ['total_area', 'vacant_area', 'vacancy_rate']) fields.add(field)
      }
      if (isLease) {
        for (const field of [...periodFields, 'updated_at', 'floor', 'floor_info', 'face_rent', 'effective_rent']) fields.add(field)
      }

      // Group by stable identity first, then resolve the date / quarter within that group.
      const groupKeys = isLease ? matchKeys.filter(key => !periodFields.has(key)) : matchKeys
      const matchKey = (row: MatchRow) => JSON.stringify(groupKeys.map(key =>
        isLease && key === 'area_sqm' ? String(Number(row[key])) :
        config.cols.find(col => col.key === key)?.foreignKey ? String(row[key]) : String(row[key] ?? '').trim()))
      const byKey = new Map<string, MatchRow[]>()
      const incoming = new Map<string, Entry[]>()
      for (const item of parsed) {
        const key = matchKey(item.row)
        if (!incoming.has(key)) { incoming.set(key, []); byKey.set(key, []) }
        incoming.get(key)!.push(item)
      }

      // PostgREST can cap even an explicit limit. Advance by the last unique
      // primary key until an empty page, retaining only requested matches.
      let cursor: string | number | undefined
      for (;;) {
        if (!mounted.current) return
        const query = supabase.from(source).select([...fields].join(',')).order(primaryKey).limit(1000)
        if (config.filterField && config.filterValue != null) query.eq(config.filterField, config.filterValue)
        if (cursor !== undefined) query.gt(primaryKey, cursor)
        const { data, error } = await query.overrideTypes<MatchRow[], { merge: false }>()
        if (error || !data) {
          setUploading(false)
          showToast('无法核对现有记录，导入已停止', false)
          return
        }
        if (data.length === 0) break
        const next = data[data.length - 1][primaryKey]
        if ((typeof next !== 'string' && typeof next !== 'number') || next === cursor) {
          setUploading(false)
          showToast('无法确认现有记录已完整读取，导入已停止', false)
          return
        }
        for (const row of data) {
          byKey.get(matchKey(row))?.push(row)
          if (isMetric) {
            const key = metricQuarter(row)
            existingByQuarter.set(key, (existingByQuarter.get(key) ?? 0) + 1)
          }
        }
        cursor = next
      }
      for (const [key, group] of incoming) {
        const matches = byKey.get(key)!
        if (isLease) {
          matchLeaseGroup(group, matches, entries, reviews)
          continue
        }
        if (group.length > 1 || matches.length > 1) {
          for (const { line } of group) errors.push(`第 ${line} 行 - 匹配字段重复，无法确定唯一记录`)
          continue
        }
        const [{ line, row }] = group
        if (isMetric) {
          if (!/^[1-9]\d{3}$/.test(String(row.record_year))) {
            errors.push(`第 ${line} 行 - 年份须为四位整数`)
            continue
          }
          const { total_area, vacant_area, vacancy_rate } = { ...matches[0], ...row }
          try {
            if (total_area != null && vacant_area != null) {
              if (typeof total_area !== 'number' || typeof vacant_area !== 'number'
                || (vacancy_rate != null && typeof vacancy_rate !== 'number')) throw new Error('INVALID_METRIC')
              if (vacancy_rate == null) deriveVacancyPercentFromArea(vacant_area, total_area)
              else validateQuarterlyMetricUnits({ total_area, vacant_area, vacancy_rate: vacancyRatioToPercent(vacancy_rate) }, tolerance)
            }
            if (![1, 2, 3, 4].includes(Number(row.record_quarter))) throw new Error('QUARTER')
          } catch (error) {
            errors.push(`第 ${line} 行 - ${error instanceof Error && error.message === 'VACANCY_AREA_MISMATCH'
              ? '空置率与空置面积占总面积的比例不一致，请核对百分数单位（15 表示 15%）'
              : '请核对季度、空置率、总面积和空置面积的取值范围'}`)
            continue
          }
        }
        entries.push({ row, line, existing: matches[0] })
      }
    } else entries.push(...parsed)
    entries.sort((a, b) => a.line - b.line)
    reviews.sort((a, b) => a.line - b.line)
    const updated = entries.filter(entry => entry.existing).length
    const quarters = isMetric ? quarterImpacts(entries, existingByQuarter) : []
    setPreview(unfinished({ entries, inserted: entries.length - updated, updated, errors, reviews, quarters,
      invalid: nonEmptyRows.length - dataStartIdx - entries.length }, done))
    setReview(false)
    setImportErrors(allProblems(errors, reviews))
  }

  function allProblems(errors: string[], reviews: Review[]) {
    return [...errors, ...reviews.map(({ line, reason }) => `第 ${line} 行 - ${reason}，需人工复核`)]
  }

  async function confirmImport() {
    if (!preview?.entries.length || saving.current || uploading || review || book.blocked || draft.offered || draft.busy || config.hideUpload) return
    saving.current = true
    setCommitting(true)
    setUploading(true)
    const done = [...completed]
    const parsed = preview.entries
    let insertedCount = 0
    let updatedCount = 0
    const matchErrors: string[] = []
    // Keep receipts synchronously in memory. A stalled disk must not queue
    // thousands of promises or prevent the next authorized business write.
    let recording = false
    const record = (line: number) => {
      done.push(line)
      if (recording || !draft.cloud.identity || !book.current()) return
      const checkpoint = stateFor([...done], matchErrors)
      if (checkpoint) {
        recording = true
        void draft.capture(checkpoint).catch(() => {}).finally(() => { recording = false })
      }
    }
    try {
      let leaseActor: Awaited<ReturnType<typeof getSession>> = null
      if (isLease && preview.inserted > 0) {
        leaseActor = await getSession().catch(() => null)
        if (!book.current()) return
        if (!leaseActor?.user?.id) {
          showToast('无法确认当前提交者，未导入任何记录，请重新登录。', false)
          return
        }
      }
      setImportErrors([])
      if (draft.cloud.identity) await draft.prepare(stateFor([...done], importErrors))
      for (const { row: imported, line: rowNum, existing } of parsed) {
        book.assertAllowed()
        const row = { ...imported }
        if (existing) {
          if (isLease) {
            const { data, error } = await supabase.rpc('revise_lease_transaction_v1', {
              p_source_id: existing.id, p_expected_updated_at: existing.updated_at,
              p_patch: leaseRevisionPatch(row), p_request_id: crypto.randomUUID(),
            })
            if (error || !data?.id) matchErrors.push(`第 ${rowNum} 行修改失败，请核对最新成交`)
            else { updatedCount++; record(rowNum) }
            continue
          }
          let updateQuery = supabase.from(config.table).update(row, { count: 'exact' })
          const primary = config.table === 'building_current_data' ? 'building_id' : 'id'
          updateQuery = updateQuery.eq(primary, existing[primary])
          for (const mk of config.uploadMatchKeys!) {
            updateQuery = updateQuery.eq(mk, existing[mk])
          }
          const { error, count } = await updateQuery
          if (error) matchErrors.push(`第 ${rowNum} 行更新失败，请核对当前记录`)
          else if (count !== 1) matchErrors.push(`第 ${rowNum} 行未能确认更新了唯一记录，请刷新后重试`)
          else { updatedCount++; record(rowNum) }
        } else {
          // 新增行：自动注入 filterField/filterValue（如 project_type）
          if (config.filterField && config.filterValue != null && !(config.filterField in row)) {
            row[config.filterField] = config.filterValue
          }
          const payload = isLease ? { ...row, ...leaseSubmitter(leaseActor) } : row
          const { error, count } = await supabase.from(config.table).insert(payload, { count: 'exact' })
          if (error) matchErrors.push(`第 ${rowNum} 行新增失败，请核对字段和重复记录`)
          else if (count !== 1) matchErrors.push(`第 ${rowNum} 行未能确认新增了唯一记录，请刷新后重试`)
          else { insertedCount++; record(rowNum) }
        }
      }

      if (!book.current()) return
      if (matchErrors.length) {
        setCompleted(done)
        setPreview(unfinished(preview, done))
        setReview(true)
      } else {
        // A late backup rejection cannot turn confirmed rows into a failed
        // import. Leave an unverified recovery copy untouched.
        if (draft.cloud.identity) {
          try {
            const revision = await draft.prepare(stateFor([...done], []))
            if (book.current()) await draft.complete(revision)
          } catch { /* Exact business receipts above remain authoritative. */ }
        }
        if (!book.current()) return
      }
      setImportErrors([...allProblems(preview.errors, preview.reviews), ...matchErrors])
      const parts: string[] = []
      if (insertedCount > 0) parts.push(`新增 ${insertedCount} 条`)
      if (updatedCount > 0) parts.push(`更新 ${updatedCount} 条`)
      if (parts.length > 0) {
        const incomplete = matchErrors.length > 0 || preview.invalid > 0 || completed.length > 0
        if (incomplete) parts.push(isMetric ? '部分行未导入，本批次未自动锁季' : '部分行未导入')
        // logAction uses the captured audit context. Do not await a separate
        // auth refresh between the business write and its quarter lock.
        try {
          logAction(leaseActor?.user?.email ?? leaseActor?.user?.id, 'ADMIN_DATA_OPERATION', {
            operation: 'BULK_UPSERT', table: config.table, table_label: config.label,
            count: insertedCount + updatedCount, inserted: insertedCount, updated: updatedCount,
          })
        } catch { /* Best-effort observation. */ }

        let lockFailed = false
        // Use the exact set of quarters that was presented for confirmation.
        if (isMetric && !incomplete && insertedCount + updatedCount === parsed.length) {
          let locked = 0
          const failed: string[] = []
          for (const { year, quarter } of preview.quarters) {
            if (!book.current()) return
            try {
              const { data, error } = await supabase.rpc('lock_quarter', { p_year: year, p_quarter: quarter })
              const count = data?.[0]?.locked_count
              // Every submitted quarter has at least one confirmed write. A
              // missing, zero or inconsistent count needs a manual status check.
              if (error || !/^[1-9]\d*$/.test(String(count)) || !Number.isSafeInteger(Number(count))) {
                failed.push(`${year}Q${quarter}`)
              } else {
                locked += Number(count)
              }
            } catch {
              failed.push(`${year}Q${quarter}`)
            }
          }
          if (locked > 0) parts.push(`已锁定 ${locked} 行`)
          if (failed.length) {
            lockFailed = true
            parts.push(`${failed.join('、')} 锁定未确认，请核对季度状态`)
          }
        }

        if (!book.current()) return
        let refreshed = true
        try {
          refreshed = await fetchRows() !== false
          if (book.current() && config.table === 'buildings') await onRefreshDicts?.()
        } catch { refreshed = false }
        if (!book.current()) return
        if (!refreshed) parts.push('列表刷新失败，请重新刷新，勿重复导入')
        showToast(parts.join('，'), !incomplete && !lockFailed && refreshed)
      } else if (matchErrors.length === 0) {
        showToast('无数据变更', false)
      } else {
        showToast(`没有确认写入的记录，请核对 ${matchErrors.length} 条错误`, false)
      }
      if (book.current() && !matchErrors.length) {
        selectTask('')
        setImportErrors(allProblems(preview.errors, preview.reviews))
      }
    } catch {
      if (!book.current()) return
      if (done.length < parsed.length + completed.length || !done.length) {
        setCompleted(done)
        setPreview(unfinished(preview, done))
        setReview(true)
      } else {
        setCompleted(done)
        setPreview(null)
      }
      setImportErrors([...allProblems(preview.errors, preview.reviews), ...matchErrors])
      showToast('导入中断，请刷新核对已完成的记录后再试。', false)
    } finally {
      saving.current = false
      setCommitting(false)
      setUploading(false)
    }
  }

  async function cancelImport() {
    if (uploading || saving.current) return false
    try {
      await book.waitLocal(draft.waitLocal)
    } catch {
      if (!book.current()) return false
      if (!confirmWorkbookExit()) {
        showToast('本机未能保存预检内容，请保留窗口重试。', false)
        return false
      }
    }
    if (!book.current()) return false
    selectTask('')
    return true
  }

  return {
    uploading, importErrors, setImportErrors, preview, confirmImport, cancelImport,
    transfer: { draft, prefix, taskId, selectTask, book, source, review, recheck, completed },
    fileInputRef,
    downloadTemplate, triggerUpload, handleFileSelect,
  }
}
