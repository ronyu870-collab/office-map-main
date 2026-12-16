'use client'
import { useState, useRef, useCallback } from 'react'
import { supabase } from '@/src/services/supabaseClient'
import { logAction } from '@/src/utils/audit'
import { getSession } from '@/src/services/Auth'
import { useSystemConfig } from '@/src/lib/system-config/client'
import { deriveVacancyPercentFromArea, vacancyRatioToPercent, validateQuarterlyMetricUnits } from '@/src/lib/quarterly/unitConversion'
import type { ColDef, TableConfig, DictBundle } from '../types'
import { parseUploadCellValue } from '../uploadValueParser'
import {
  XLSX_SHEET_ROW_LIMIT,
  validateXlsxRowBudget,
  validateXlsxUploadFile,
} from './xlsxSecurity'


type MatchRow = Record<string, unknown>
type Entry = { line: number; row: MatchRow; existing?: MatchRow }
type Preview = { entries: Entry[]; inserted: number; updated: number; invalid: number; errors: string[] }
const uploadLabel = (col: ColDef) => col.uploadUnit === 'vacancy-percent' ? '空置率（%）' : col.label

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
  const fileInputRef = useRef<HTMLInputElement>(null)

  const { vacancy_area_mismatch_pp: tolerance } = useSystemConfig().anomaly_thresholds
  const writableCols = config.cols.filter(c => !c.readOnly)

  // ── XLSX 模板下载 ──
  const downloadTemplate = useCallback(async () => {
    const visibleWritable = writableCols.filter(c => !c.hidden)
    const header = visibleWritable.map(uploadLabel)

    const instructions = visibleWritable.map(col => {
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
      ['更新记录', '留空保留原值，确认导入前可逐行核对错误'], ...header.map((label, i) => [label, instructions[i]])])
    const filename = `${config.label}_上传模板.xlsx`
    await excel.downloadWorkbook(wb, filename)
    logAction(undefined, 'EXPORT_TEMPLATE', {
      export_type: 'upload_template',
      table: config.table,
      table_label: config.label,
      file_name: filename,
      target_name: filename,
    })
  }, [config, dicts, writableCols, showToast])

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

    setUploading(true)
    setImportErrors([])
    setPreview(null)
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
        const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' }) as unknown[][]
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
        await processWorkbook(rows, firstSheet['!ref'] ? XLSX.utils.decode_range(firstSheet['!ref']).s.r : 0)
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
    if (cell instanceof Date) return [cell.getFullYear(), String(cell.getMonth() + 1).padStart(2, '0'),
      String(cell.getDate()).padStart(2, '0')].join('-')
    return String(cell).trim()
  }

  // ── 数据解析与导入 ──
  async function processWorkbook(rows: unknown[][], offset: number) {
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

      if (errors.length === before) parsed.push({ line: rowNum, row: rowData })
    }

    const matchKeys = config.uploadMatchKeys ?? []
    const source = config.table === 'lease_transactions' ? 'lease_transactions_active_v1' : config.table
    const primaryKey = source === 'building_current_data' ? 'building_id' : 'id'
    const entries: Entry[] = []
    if (matchKeys.length && parsed.length) {
      const fields = new Set([primaryKey, ...matchKeys])
      if (config.table === 'building_metrics') {
        for (const field of ['total_area', 'vacant_area', 'vacancy_rate']) fields.add(field)
      }
      if (config.table === 'lease_transactions') fields.add('updated_at')

      const matchKey = (row: MatchRow) => JSON.stringify(matchKeys.map(key =>
        config.cols.find(col => col.key === key)?.foreignKey ? String(row[key]) : String(row[key] ?? '').trim()))
      const byKey = new Map<string, MatchRow[]>()
      const frequencies = new Map<string, number>()
      for (const { row } of parsed) {
        const key = matchKey(row)
        byKey.set(key, [])
        frequencies.set(key, (frequencies.get(key) ?? 0) + 1)
      }

      // PostgREST can cap even an explicit limit. Advance by the last unique
      // primary key until an empty page, retaining only requested matches.
      let cursor: string | number | undefined
      for (;;) {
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
        for (const row of data) byKey.get(matchKey(row))?.push(row)
        cursor = next
      }
      for (const { row, line } of parsed) {
        const key = matchKey(row)
        const matches = byKey.get(key)!
        if (frequencies.get(key)! > 1 || matches.length > 1) {
          errors.push(`第 ${line} 行 - 匹配字段重复，无法确定唯一记录`)
          continue
        }
        if (config.table === 'building_metrics') {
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
    const updated = entries.filter(entry => entry.existing).length
    setPreview({ entries, inserted: entries.length - updated, updated, errors,
      invalid: nonEmptyRows.length - dataStartIdx - entries.length })
    setImportErrors(errors)
  }

  async function confirmImport() {
    if (!preview?.entries.length || saving.current) return
    saving.current = true
    setUploading(true)
    setPreview(null)
    setImportErrors([])
    const parsed = preview.entries
    const isMetric = config.table === 'building_metrics'
    let insertedCount = 0
    let updatedCount = 0
    const matchErrors: string[] = []
    try {
      for (const { row, line: rowNum, existing } of parsed) {
        if (existing) {
          if (config.table === 'lease_transactions') {
            const { error } = await supabase.rpc('revise_lease_transaction_v1', {
              p_source_id: existing.id, p_expected_updated_at: existing.updated_at,
              p_patch: row, p_request_id: crypto.randomUUID(),
            })
            if (error) matchErrors.push(`第 ${rowNum} 行修改失败，请核对最新成交`)
            else updatedCount++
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
          else updatedCount++
        } else {
          // 新增行：自动注入 filterField/filterValue（如 project_type）
          if (config.filterField && config.filterValue != null && !(config.filterField in row)) {
            row[config.filterField] = config.filterValue
          }
          const { error, count } = await supabase.from(config.table).insert(row, { count: 'exact' })
          if (error) matchErrors.push(`第 ${rowNum} 行新增失败，请核对字段和重复记录`)
          else if (count !== 1) matchErrors.push(`第 ${rowNum} 行未能确认新增了唯一记录，请刷新后重试`)
          else insertedCount++
        }
      }

      if (matchErrors.length > 0) setImportErrors(matchErrors)
      const parts: string[] = []
      if (insertedCount > 0) parts.push(`新增 ${insertedCount} 条`)
      if (updatedCount > 0) parts.push(`更新 ${updatedCount} 条`)
      if (parts.length > 0) {
        const incomplete = matchErrors.length > 0 || preview.invalid > 0
        if (incomplete) parts.push(isMetric ? '部分行未导入，本批次未自动锁季' : '部分行未导入')
        showToast(parts.join('，'), !incomplete)
        const session = await getSession()
        const userId = session?.user?.email ?? session?.user?.id ?? 'admin'
        logAction(userId, 'ADMIN_DATA_OPERATION', {
          operation: 'BULK_UPSERT', table: config.table, table_label: config.label,
          count: parsed.length, inserted: insertedCount, updated: updatedCount,
        })

        // A partial import must not lock any quarter, including successful rows' quarters.
        if (isMetric && !incomplete && insertedCount + updatedCount === parsed.length) {
          const quarters = new Set<string>()
          for (const { row } of parsed) {
            if (row.record_year && row.record_quarter) {
              quarters.add(`${row.record_year}-${row.record_quarter}`)
            }
          }
          let lockedQ = 0
          const lockErrors: string[] = []
          for (const key of quarters) {
            const [y, q] = key.split('-').map(Number)
            const { data, error } = await supabase.rpc('lock_quarter', { p_year: y, p_quarter: q })
            if (error) {
              lockErrors.push(`${y}Q${q}: ${error.message}`)
            } else {
              const count = data?.[0]?.locked_count ?? 0
              lockedQ += count
            }
          }
          if (lockedQ > 0) parts.push(`已锁定 ${lockedQ} 行`)
          if (lockErrors.length > 0) {
            console.error('lock_quarter 失败:', lockErrors.join(', '))
            parts.push(`${lockErrors.length} 个季度锁定失败`)
          }
        }

        await fetchRows()
        if (config.table === 'buildings') await onRefreshDicts?.()
      } else if (matchErrors.length === 0) {
        showToast('无数据变更', false)
      }
    } catch {
      showToast('导入中断，请刷新核对已完成的记录后再试。', false)
    } finally {
      saving.current = false
      setUploading(false)
    }
  }

  function cancelImport() {
    setPreview(null)
    setImportErrors([])
  }

  return {
    uploading, importErrors, setImportErrors, preview, confirmImport, cancelImport,
    fileInputRef,
    downloadTemplate, triggerUpload, handleFileSelect,
  }
}
