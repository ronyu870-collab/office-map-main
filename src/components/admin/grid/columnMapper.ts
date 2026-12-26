/**
 * ColDef → AG Grid ColDef 转换层
 * 将项目自有的列定义转换为 AG Grid 可识别的列配置
 */
import type { ColDef as AgColDef } from 'ag-grid-community'
import type { ColDef, TableConfig, DictBundle } from '../types'
import { tagNames, type GridRecord } from './recordModel'

// Core columns are a view preference. Hidden schema fields, imports and full records stay separate.
const CORE_FIELDS: Record<string, string[]> = {
  building_brochure_data: ['building_id', 'district', 'submarket', 'grade', 'completion_date', 'gfa_office', 'standard_floor_area', 'property_management'],
  project_ledger: ['name', 'source_type', 'data_period', 'submarket', 'grade', 'net_effective_rent', 'vacant_area', 'vacancy_rate'],
  building_metrics: ['building_id', 'record_year', 'record_quarter', 'total_area', 'is_locked', 'net_effective_rent', 'vacant_area', 'vacancy_rate'],
  quarterly_submissions: ['building_id', 'user_name', 'record_year', 'record_quarter', 'total_area', 'net_effective_rent', 'vacant_area', 'vacancy_rate'],
}

export function coreFields(config: TableConfig) {
  const available = config.cols.filter(col => !col.hidden)
  const preferred = CORE_FIELDS[config.table]
  const core = available.filter(col => col.pinned || preferred?.includes(col.key))
  return (preferred && core.length >= 6 ? core : available).map(col => col.key)
}

// Keep ratios in the edit buffer, recovery and write payload. Submissions already store percentage points.
export function usesVacancyRatio(config: TableConfig) {
  return config.cols.some(col => col.key === 'vacancy_rate' && col.suffix === '%')
}

export function vacancyForDisplay(value: unknown, ratio: boolean) {
  if (value == null || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return ratio ? Number((number * 100).toPrecision(15)) : number
}

export function vacancyForStorage(value: unknown, ratio: boolean) {
  if (value == null || value === '') return null
  return ratio ? Number(value) / 100 : Number(value)
}

export function percentFieldConfig(config: TableConfig): TableConfig {
  if (!config.cols.some(col => col.key === 'vacancy_rate')) return config
  return { ...config, cols: config.cols.map(col => col.key === 'vacancy_rate'
    ? { ...col, label: '空置率（%）', suffix: undefined }
    : col) }
}

export function percentRecord(row: GridRecord, ratio: boolean): GridRecord {
  if (!ratio || row.vacancy_rate == null || row.vacancy_rate === '') return row
  return { ...row, vacancy_rate: vacancyForDisplay(row.vacancy_rate, ratio) }
}

export function storageRecord(row: GridRecord, previous: GridRecord, ratio: boolean): GridRecord {
  if (!ratio || !('vacancy_rate' in row)) return row
  // Changing an unrelated field must not round an existing high-precision database value.
  const previousPercent = vacancyForDisplay(previous.vacancy_rate, ratio)
  return { ...row, vacancy_rate: previousPercent === row.vacancy_rate
    ? previous.vacancy_rate : vacancyForStorage(row.vacancy_rate, ratio) }
}

// Tailwind w-XX → px 查找表
const WIDTH_MAP: Record<string, number> = {
  'w-8': 32, 'w-10': 40, 'w-12': 48, 'w-14': 56, 'w-16': 64,
  'w-20': 80, 'w-24': 96, 'w-28': 112, 'w-32': 128, 'w-36': 144,
  'w-40': 160, 'w-44': 176, 'w-48': 192, 'w-52': 208, 'w-56': 224,
  'w-60': 240, 'w-64': 256, 'w-72': 288, 'w-80': 320, 'w-96': 384,
}

export function parseWidth(w?: string | number): number | undefined {
  if (!w) return undefined
  if (typeof w === 'number') return w
  return WIDTH_MAP[w] ?? undefined
}

/**
 * 根据列类型和标签长度决定默认宽度
 */
function defaultWidth(col: ColDef): number {
  // 布尔列
  if (col.type === 'boolean') return 80
  // 日期列
  if (col.type === 'date') return 120
  // JSONB列
  if (col.type === 'jsonb') return 200
  // 长文本列
  if (col.type === 'textarea') return 200
  // 根据标签长度估算（中文字符更宽）
  const labelLen = col.label.length
  const minWidth = 120
  // 中文字符约16px，英文约10px，取平均14px，加上padding和排序图标
  const charWidth = 15
  return Math.max(minWidth, Math.min(350, labelLen * charWidth + 50))
}

/**
 * 构建 AG Grid 的操作列定义（pinned right）
 */
export function buildActionColDef(config: TableConfig): AgColDef {
  const hasHistory = !!config.supportsHistory
  const hasSpecial = !!(config.specialActions && config.specialActions.length > 0)
  const editable = config.cols.some(col => !col.readOnly && !col.sourceKey)
  const w = editable ? 202 + (hasHistory ? 64 : 0) + (hasSpecial ? config.specialActions!.length * 92 : 0) : 84

  return {
    colId: '__actions',
    headerName: '操作',
    field: '__actions',
    pinned: 'right',
    width: w,
    minWidth: w,
    sortable: false,
    filter: false,
    editable: false,
    resizable: false,
    cellRenderer: 'GridActions',
    headerClass: 'text-center',
  }
}

/**
 * 构建统计模式的 checkbox 列定义（pinned left）
 */
export function buildCheckboxColDef(): AgColDef {
  return {
    colId: '__checkbox',
    headerName: '',
    field: '__checkbox',
    pinned: 'left',
    width: 50,
    minWidth: 50,
    maxWidth: 50,
    sortable: false,
    filter: false,
    editable: false,
    resizable: false,
    headerCheckboxSelection: true,
    checkboxSelection: true,
  }
}

/**
 * 将项目 ColDef 转换为 AG Grid ColDef[]
 * @param cols 项目列定义
 * @param config 表配置（用于操作列）
 * @param dicts 字典包（用于 FK 列的 editorParams）
 * @param visibleFields 当前显示的字段，仅影响数据表，不影响导出和编辑。
 * @returns AG Grid 列定义数组（含操作列）
 */
export function buildAgColumnDefs(
  cols: ColDef[],
  config: TableConfig,
  dicts: DictBundle,
  visibleFields: ReadonlySet<string> = new Set(coreFields(config)),
): AgColDef[] {
  const agCols: AgColDef[] = []

  // 统计模式时添加 checkbox 列
  // AG Grid v35 owns the selection column through rowSelection/selectionColumnDef.

  for (const col of cols) {
    if (col.hidden) continue

    const agCol: AgColDef = {
      field: col.key,
      headerName: col.label,
      headerTooltip: col.label, // 鼠标悬停显示完整表头
      width: parseWidth(col.width) ?? defaultWidth(col),
      minWidth: Math.max(100, Math.min(180, col.label.length * 14 + 52)),
      sortable: col.type !== 'textarea' && col.type !== 'jsonb',
      editable: !col.readOnly,
      hide: !col.pinned && !visibleFields.has(col.key),
      pinned: col.pinned,
      lockPinned: !!col.pinned,
    }

    // sourceKey: 虚拟列，用 valueGetter 从源字段取值，强制不可编辑
    if (col.sourceKey) {
      agCol.editable = false
      agCol.valueGetter = params => {
        const row = params.data
        return row ? row[col.sourceKey!] : undefined
      }
    }

    // 外键列
    if (col.foreignKey) {
      agCol.cellRenderer = 'ForeignKeyRenderer'
      agCol.cellRendererParams = { foreignKey: col.foreignKey, masked: col.masked }
      if (!col.readOnly) {
        agCol.cellEditor = 'ForeignKeyEditor'
        agCol.cellEditorParams = {
          foreignKey: col.foreignKey,
          options: dicts[col.foreignKey] ?? {},
        }
      }
      // The displayed building name (including virtual columns) is the filter and sort value.
      agCol.filter = 'agTextColumnFilter'
      const lookup = (value: unknown) => dicts[col.foreignKey!]?.[String(value)] ?? String(value ?? '')
      agCol.filterValueGetter = ({ data }) => lookup(data?.[col.sourceKey ?? col.key])
      agCol.comparator = (left, right) => lookup(left).localeCompare(lookup(right), 'zh-CN')
    }
    // displayMap 列
    else if (col.displayMap) {
      agCol.cellRenderer = 'DisplayMapRenderer'
      agCol.cellRendererParams = { displayMap: col.displayMap }
      agCol.filter = 'agTextColumnFilter'
      agCol.filterValueGetter = ({ data }) => {
        const value = data?.[col.sourceKey ?? col.key]
        return col.displayMap![String(value)] ?? value
      }
    }
    // 脱敏列（非 FK 场景）
    else if (col.masked) {
      agCol.cellRenderer = 'MaskedRenderer'
      agCol.cellRendererParams = { masked: true }
    }
    // 布尔列
    else if (col.type === 'boolean') {
      agCol.cellRenderer = 'BooleanRenderer'
      agCol.filter = 'agTextColumnFilter'
    }
    else if (col.type === 'tags') {
      agCol.valueGetter = params => tagNames(params.data?.[col.key]).join('\n')
      agCol.valueParser = params => tagNames(params.newValue)
      agCol.cellEditor = 'agLargeTextCellEditor'
      // The grid edits full rows; popup editors are incompatible with that mode.
      agCol.cellEditorPopup = false
      agCol.cellEditorParams = { rows: 5, cols: 40, maxLength: 10000 }
      agCol.filter = 'agTextColumnFilter'
    }
    // JSONB 列
    else if (col.type === 'jsonb') {
      agCol.cellRenderer = 'JsonbRenderer'
      agCol.editable = false
      agCol.sortable = false
    }
    // 数字列
    else if (col.type === 'number') {
      agCol.cellRenderer = 'NumberRenderer'
      agCol.cellRendererParams = {
        decimals: col.decimals,
        suffix: col.suffix,
        noThousandSeparator: col.noThousandSeparator,
      }
      agCol.filter = 'agNumberColumnFilter'
      agCol.cellClass = 'ag-right-aligned-cell tabular-nums'
      agCol.headerClass = 'ag-right-aligned-header'
      if (col.key === 'vacancy_rate') {
        const ratio = col.suffix === '%'
        agCol.headerName = agCol.headerTooltip = '空置率（%）'
        agCol.minWidth = 130
        agCol.cellDataType = 'number'
        agCol.cellEditor = 'agNumberCellEditor'
        agCol.cellEditorParams = { min: 0, max: 100, step: 'any' }
        agCol.valueGetter = ({ data }) => vacancyForDisplay(data?.[col.key], ratio)
        agCol.valueSetter = ({ data, newValue }) => {
          if (!data || vacancyForDisplay(data[col.key], ratio) === newValue) return false
          data[col.key] = vacancyForStorage(newValue, ratio)
          return true
        }
        agCol.cellRenderer = undefined
        agCol.cellRendererParams = undefined
        agCol.valueFormatter = ({ value }) => value == null ? '—' : Number(value).toFixed(col.decimals ?? 1) + '%'
      }
    }
    // 日期列
    else if (col.type === 'date') {
      agCol.filter = 'agDateColumnFilter'
    }
    // 文本列（默认）
    else {
      agCol.filter = 'agTextColumnFilter'
    }

    // 精确筛选
    if (col.exactFilter) {
      agCol.filterParams = {
        ...(agCol.filterParams ?? {}),
        filterOptions: ['equals', 'notEqual'],
        maxNumConditions: 1,
      }
    }

    // textarea / jsonb 不可排序
    if (col.type === 'textarea' || col.type === 'jsonb') {
      agCol.sortable = false
    }

    // required: 用于新增表单校验，AG Grid 本身不处理
    // 通过 colDef 的 tooltip 或 headerTooltip 标记
    if (col.required) {
      agCol.headerTooltip = `${col.label}（必填）`
    }

    agCols.push(agCol)
  }

  // Read-only ledgers still need a detail entry for non-core fields.
  agCols.push(buildActionColDef(config))

  return agCols
}
