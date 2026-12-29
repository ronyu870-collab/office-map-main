'use client'
import React, { useState, useMemo, useCallback, useRef } from 'react'
import { Button, Dialog, Input } from '@/src/components/ui'
import { useAdminEditProtection } from '../AdminEditProtection'
import { useGridRecovery, useGridRecordDraft, gridTask, gridInputCell } from './useGridRecovery'
import { DraftPicker, FormDraftPanel } from '@/src/components/drafts/FormDraftPanel'
import { ProtectedReasonDialog } from '@/src/components/drafts/ProtectedReasonDialog'
import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { businessKeyPart, formDraft } from '@/src/lib/drafts/registry'
import { copyRecord, gridRowKey, recordIsDirty, type GridRecord } from './recordModel'
import { UnlockConfirmModal } from './modals/UnlockConfirmModal'
import { RecordFields } from './RecordFields'
import { MobileRecordList } from './MobileRecordList'
import { AgGridReact, type CustomCellRendererProps } from 'ag-grid-react'
import { ModuleRegistry, AllCommunityModule, themeQuartz } from 'ag-grid-community'
import type { ColDef as AgColDef, GridApi, SelectionChangedEvent, GridReadyEvent, CellValueChangedEvent, EditableCallbackParams } from 'ag-grid-community'
import './theme/grid-theme.css'

// AG Grid v35 要求显式注册模块
ModuleRegistry.registerModules([AllCommunityModule])

// 自定义主题
const myTheme = themeQuartz.withParams({
  backgroundColor: 'var(--cd-color-surface)',
  foregroundColor: 'var(--cd-color-text-primary)',
  headerBackgroundColor: 'var(--cd-color-surface-alt)',
  headerTextColor: 'var(--cd-color-text-secondary)',
  borderColor: 'var(--cd-color-border)',
  rowHoverColor: 'var(--cd-color-surface-alt)',
  selectedRowBackgroundColor: 'var(--cd-color-brand-soft)',
  rangeSelectionBorderColor: 'var(--cd-color-brand)',
  fontSize: 13,
  rowHeight: 36,
  headerHeight: 40,
})

// 中文 locale
const AG_GRID_LOCALE_ZH = {
  // 筛选条件
  filterOoo: '筛选...',
  empty: '请选择',
  equals: '等于',
  notEqual: '不等于',
  lessThan: '小于',
  greaterThan: '大于',
  lessThanOrEqual: '小于等于',
  greaterThanOrEqual: '大于等于',
  inRange: '范围内',
  contains: '包含',
  notContains: '不包含',
  startsWith: '开头是',
  endsWith: '结尾是',
  blank: '为空',
  notBlank: '不为空',
  noRowsToShow: '暂无数据',
  // 布尔值
  true: '是',
  false: '否',
  // 排序
  sortAscending: '升序',
  sortDescending: '降序',
  // 列菜单
  columns: '列',
  filters: '筛选',
  // 分页
  page: '页',
  to: '至',
  of: '/',
  nextPage: '下一页',
  lastPage: '最后一页',
  firstPage: '第一页',
  previousPage: '上一页',
  loadingOoo: '加载中...',
  selectAll: '全选',
  searchOoo: '搜索...',
  // 其他
  blanks: '空白',
  enabled: '启用',
  pinColumn: '固定列',
  pinLeft: '固定到左侧',
  pinRight: '固定到右侧',
  noPin: '不固定',
  autosizeThiscolumn: '自动调整此列',
  autosizeAllColumns: '自动调整所有列',
  groupBy: '分组',
  ungroupBy: '取消分组',
  resetColumns: '重置列',
  expandAll: '展开全部',
  collapseAll: '收起全部',
  copy: '复制',
  ctrlC: 'Ctrl+C',
  paste: '粘贴',
  ctrlV: 'Ctrl+V',
  export: '导出',
  csvExport: '导出 CSV',
  excelExport: '导出 Excel',
  sum: '求和',
  min: '最小值',
  max: '最大值',
  none: '无',
  count: '计数',
  average: '平均值',
  avg: '平均',
}

import type { TableConfig, DictBundle, SpecialAction } from '../types'
import { buildAgColumnDefs, coreFields, percentFieldConfig, percentRecord, storageRecord, usesVacancyRatio } from './columnMapper'
import { useGridData } from './useGridData'
import { useGridCrud } from './useGridCrud'
import { useGridFilters } from './useGridFilters'
import { useGridStats } from './useGridStats'
import { useXlsxImport } from './useXlsxImport'
import { useWorkbookAccount } from '@/src/hooks/useDraftWorkbook'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { useExcelExport } from './useExcelExport'

// Renderers
import { BooleanRenderer } from './renderers/BooleanRenderer'
import { DisplayMapRenderer } from './renderers/DisplayMapRenderer'
import { MaskedRenderer } from './renderers/MaskedRenderer'
import { NumberRenderer } from './renderers/NumberRenderer'
import { JsonbRenderer } from './renderers/JsonbRenderer'
import { ForeignKeyRenderer } from './renderers/ForeignKeyRenderer'
import { ForeignKeyEditor } from './renderers/ForeignKeyEditor'
import { ActionCellRenderer } from './renderers/ActionCellRenderer'

// Modals
import { HistoryModal } from './modals/HistoryModal'
import { UploadGuideModal } from './modals/UploadGuideModal'
import { ImportPreviewModal } from './modals/ImportPreviewModal'
import { ImportErrorsModal } from './modals/ImportErrorsModal'
import { LockManagerModal } from './modals/LockManagerModal'
import { AddRowForm } from './modals/AddRowForm'
import { DataDiagnosticModal } from '../DataDiagnosticModal'

// Toolbar
import { TableToolbar } from './toolbar/TableToolbar'
import { StatsBar } from './toolbar/StatsBar'

// Keep frequent mobile actions visible without pushing the first record below a short screen.
function MobileToolbar(props: React.ComponentProps<typeof TableToolbar>) {
  const [expanded, setExpanded] = useState(false)
  const { config, filteredRows, totalRows } = props
  return <div className="space-y-2 pb-2">
    <div className="flex items-center gap-2">
      <Input aria-label="搜索记录" placeholder="搜索" value={props.search} className="min-w-0 flex-1"
        onChange={event => props.onSearchChange(event.target.value)} />
      <span role="status" className="text-sm tabular-nums text-[var(--cd-color-text-secondary)]">
        {filteredRows === totalRows ? totalRows : `${filteredRows} / ${totalRows}`} 条
      </span>
      {!config.hideAdd && <Button onClick={props.onAdd}>新增</Button>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button className="grid-action-btn" onClick={props.onExport}>导出</button>
      {config.statsMode && <button className="grid-action-btn aria-pressed:text-[var(--cd-color-brand)]" aria-pressed={props.statsEnabled}
        onClick={props.onToggleStats}>{props.statsEnabled ? '退出统计' : '统计模式'}</button>}
      <button className="grid-action-btn" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起操作' : '更多操作'}
      </button>
      {config.viewMode?.enabled && <select aria-label="数据视图" className="grid-record-input" value={props.viewMode}
        onChange={event => props.onViewModeChange(event.target.value)}>
        {config.viewMode.views.map(view => <option key={view.key} value={view.key}>{view.label}</option>)}
      </select>}
    </div>
    {expanded && <div className="flex flex-wrap items-center gap-2">
      {config.toolbarExtra?.map(item => <button className="grid-action-btn" key={item.key} onClick={item.handler}>{item.label}</button>)}
      <button className="grid-action-btn" onClick={props.onRefresh}>刷新</button>
      <button className="grid-action-btn" onClick={props.onOpenDiag}>说明</button>
      {props.onLockManager && <button className="grid-action-btn" onClick={props.onLockManager}>锁定管理</button>}
      {!config.hideTemplate && <button className="grid-action-btn" onClick={props.onDownloadTemplate}>模板</button>}
      {config.uploadMatchKeys && <button className="grid-action-btn" onClick={props.onOpenUploadGuide}>上传说明</button>}
      {!config.hideUpload && <button className="grid-action-btn" onClick={props.onTriggerUpload} disabled={props.uploading}>
        {props.uploading ? '导入中…' : '上传'}
      </button>}
      {!config.hideUpload && config.uploadMatchKeys && <p className="text-sm text-[var(--cd-color-text-secondary)]">
        {usesVacancyRatio(config) && '空置率按百分数填写，15 表示 15%。'}Excel 更新时留空保留原值，清空字段请单条编辑。
      </p>}
    </div>}
  </div>
}

function GridActions(props: CustomCellRendererProps) {
  const { data, context } = props
  if (!data || !context) return null
  const editable = context.config.cols.some((col: TableConfig['cols'][number]) => !col.readOnly && !col.sourceKey)
  const editing = context.editingId === context.rowKey(data)
  return <div className="flex h-full items-center justify-center">
    <button className="grid-action-btn" disabled={context.saving} onClick={() => context.openDetails(data)}>
      {editing ? '全部字段' : '详情'}
    </button>
    {editable && (!editing && data.is_locked && context.config.table === 'building_metrics'
      ? <>
          <button className="grid-action-btn grid-action-btn-primary" title="核对版本并保持锁定" disabled={context.saving}
            onClick={() => context.startEdit(data)}>编辑</button>
          <button className="grid-action-btn grid-action-btn-danger" disabled={context.saving}
            onClick={() => context.deleteRow(data.id, context.dicts.buildings?.[data.building_id], data)}>删除</button>
        </>
      : <ActionCellRenderer {...props} />)}
  </div>
}

function QuarterlyUploadGuide({ config, close }: { config: TableConfig; close: () => void }) {
  const fields = config.cols.filter(col => !col.hidden && !col.readOnly)
  return <Dialog open title="季度更新数据上传说明" size="md" onOpenChange={open => { if (!open) close() }}
    footer={<Button variant="secondary" onClick={close}>关闭</Button>}>
    <div className="space-y-4 text-sm leading-relaxed">
      <p>下载模板，保留表头，按项目名称、年份和季度匹配记录。请在项目名称列填写楼名，补齐必填项后上传 .xlsx 文件并核对预览。</p>
      <p>空置率以百分数填写，15 表示 15%。有匹配的记录只更新已填写的字段，留空保留原值。需要清空字段时请单条编辑。无匹配时新增记录。</p>
      <p>上传成功后自动锁定涉及的记录。单条编辑须确认，取消或保存后仍保持锁定。需要批量解锁时请使用「锁定管理」。</p>
      <h4 className="font-semibold">可填写的字段</h4>
      <dl className="divide-y divide-[var(--cd-color-border)]">
        {fields.map(col => <div key={col.key} className="flex justify-between gap-3 py-2">
          <dt>{col.label}</dt>
          <dd>{config.uploadMatchKeys?.includes(col.key) ? '必填匹配项' : col.type === 'number' ? '数字' : '文本'}</dd>
        </div>)}
      </dl>
    </div>
  </Dialog>
}

function ColumnPicker({ config, selected, onChange, close }: {
  config: TableConfig
  selected: ReadonlySet<string>
  onChange: (keys: Set<string>) => void
  close: () => void
}) {
  const [query, setQuery] = useState('')
  const fields = config.cols.filter(col => !col.hidden)
  const matching = fields.filter(col => (col.label + col.key).toLowerCase().includes(query.trim().toLowerCase()))
  return <Dialog open title="选择显示列" size="lg" onOpenChange={open => { if (!open) close() }}
    footer={<>
      <Button variant="secondary" onClick={() => onChange(new Set(coreFields(config)))}>恢复默认</Button>
      <Button variant="secondary" onClick={() => onChange(new Set(fields.map(col => col.key)))}>全部显示</Button>
      <Button onClick={close}>完成</Button>
    </>}>
    <div className="flex flex-wrap items-center gap-3">
      <Input aria-label="搜索显示列" placeholder="搜索字段" value={query} onChange={e => setQuery(e.target.value)} className="min-w-0 flex-1" />
      <span className="text-sm tabular-nums text-[var(--cd-color-text-secondary)]">显示 {selected.size} / {fields.length} 列</span>
    </div>
    <div className="mt-3 grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
      {matching.map(col => <label key={col.key} className="flex min-h-11 min-w-0 items-center gap-2 break-words text-sm">
        <input type="checkbox" className="size-4 shrink-0 accent-[var(--cd-color-brand)]"
          checked={selected.has(col.key)} disabled={!!col.pinned || (selected.size === 1 && selected.has(col.key))}
          onChange={e => {
            const next = new Set(selected)
            if (e.target.checked) next.add(col.key)
            else next.delete(col.key)
            onChange(next)
          }} />
        {col.label}{col.pinned && <span className="text-xs text-[var(--cd-color-text-secondary)]">固定</span>}
      </label>)}
      {!matching.length && <p role="status" className="text-sm">没有匹配的字段</p>}
    </div>
  </Dialog>
}

// AG Grid 组件注册
const FRAMEWORK_COMPONENTS = {
  BooleanRenderer,
  DisplayMapRenderer,
  MaskedRenderer,
  NumberRenderer,
  JsonbRenderer,
  ForeignKeyRenderer,
  ForeignKeyEditor,
  GridActions,
}

interface GridPanelProps {
  config: TableConfig
  dicts?: DictBundle
  onRefreshDicts?: () => Promise<void>
  active?: boolean
  onDraftChange?: (dirty: boolean) => void
}

const EMPTY_DICTS: DictBundle = {}

export function GridPanel(props: GridPanelProps) {
  const operator = useAdminOperator()
  const account = useWorkbookAccount(operator?.userId)
  return <ScopedGrid key={JSON.stringify([account, operator?.userId, props.config.table, props.config.filterField, props.config.filterValue])} {...props} />
}

function ScopedGrid({ config, dicts = EMPTY_DICTS, onRefreshDicts, active = true, onDraftChange }: GridPanelProps) {
  const gridRef = useRef<AgGridReact>(null)
  const gridApiRef = useRef<GridApi | null>(null)
  const [gridApi, setGridApi] = useState<GridApi | null>(null)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  const [uploadReady, setUploadReady] = useState(false)
  const [diagOpen, setDiagOpen] = useState(false)
  const [uploadGuideOpen, setUploadGuideOpen] = useState(false)
  const [historyModal, setHistoryModal] = useState<{ buildingId: string; year: number; quarter: number } | null>(null)
  const [lockModalOpen, setLockModalOpen] = useState(false)
  const [lockedEdit, setLockedEdit] = useState<{ row: GridRecord; recovered?: GridRecord; expanded?: boolean } | null>(null)
  const [deletion, setDeletion] = useState<{ row: GridRecord; name: string } | null>(null)
  const [showColumns, setShowColumns] = useState(false)
  const [visibleFields, setVisibleFields] = useState(() => new Set(coreFields(config)))
  const [gridFilters, setGridFilters] = useState<string[]>([])
  const [expandedEdit, setExpandedEdit] = useState(false)
  const [draftConflict, setDraftConflict] = useState(false)
  const [inlineDirty, setInlineDirty] = useState(false)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(true)

  // 组件卸载时清理
  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      gridApiRef.current = null
      clearTimeout(toastTimer.current)
    }
  }, [])

  // Demo 模式检测
  const [isDemo] = useState(() => {
    try { return !!sessionStorage.getItem('__impersonation_state') }
    catch { return false }
  })

  // Toast 工具
  const showToast = useCallback((msg: string, ok = true) => {
    clearTimeout(toastTimer.current)
    setToast({ msg, ok })
    toastTimer.current = setTimeout(() => setToast(null), ok ? 3000 : 6500)
  }, [])

  // ─── Hooks ───

  const { rows, setRows, loading, loadError, fetchRows, viewMode, setViewMode } = useGridData(config, dicts, showToast)

  const {
    search, setSearch,
    columnFilters, setColumnFilter, clearColumnFilter, clearAllFilters,
    showInactive, setShowInactive,
    filtered,
  } = useGridFilters(rows, config, dicts, active)

  const [modelKeys, setModelKeys] = useState<string[] | null>(null)
  const resultRows = useMemo(() => {
    if (!modelKeys) return filtered
    const byKey = new Map(filtered.map(row => [gridRowKey(config, row), row]))
    return modelKeys.map(key => byKey.get(key)).filter(row => row !== undefined)
  }, [filtered, modelKeys, config])

  const {
    editingId, editBuf, setEditBuf,
    adding, newRow, setNewRow,
    saving, savingRef, actionLoading, saveError, fieldErrors, refreshFailed, isDirty, editingOriginalRef,
    startEdit, cancelEdit: rawCancelEdit, saveEdit: rawSaveEdit,
    startAdd: beginAdd, cancelAdd, saveAdd,
    deleteRow, deleteError, setDeleteError, refreshAfterWrite, handleSpecialAction, forceSyncBuf, getDraft,
  } = useGridCrud(config, dicts, rows, fetchRows, showToast, onRefreshDicts)

  const {
    statsEnabled, toggleStats,
    selectedIds, setSelectedIds,
    selectAll, clearSelection, toggleRow,
    stats,
  } = useGridStats(config, resultRows)

  const ratio = useMemo(() => usesVacancyRatio(config), [config])
  const fieldConfig = useMemo(() => percentFieldConfig(config), [config])
  const importConfig = useMemo(() => !ratio ? config : ({
    ...config,
    cols: config.cols.map(col => col.key === 'vacancy_rate' ? { ...col, uploadUnit: 'vacancy-percent' as const } : col),
    uploadDescription: config.table === 'building_current_data'
      ? config.uploadDescription + ' 空置率按百分数填写，15 表示 15%。' : config.uploadDescription,
  }), [config, ratio])
  const {
    uploading, importErrors, setImportErrors, preview, confirmImport, cancelImport, transfer,
    fileInputRef,
    downloadTemplate, triggerUpload, handleFileSelect,
  } = useXlsxImport(importConfig, dicts, fetchRows, showToast, onRefreshDicts)

  const exportRows = useMemo(() => ratio ? resultRows.map(row => percentRecord(row, true)) : resultRows, [ratio, resultRows])
  const { exportToExcel } = useExcelExport(fieldConfig, dicts, exportRows, viewMode, showToast)

  // ─── AG Grid 列定义 ───

  const columnDefs = useMemo<AgColDef[]>(() => {
    return buildAgColumnDefs(config.cols, config, dicts, visibleFields).map(col => col.editable ? {
      ...col, editable: (params: EditableCallbackParams<GridRecord>) => !saving && !expandedEdit && editingId === params.node.id,
    } : col)
  }, [config, dicts, visibleFields, saving, expandedEdit, editingId])

  const [newId, setNewId] = useState('')
  const startAdd = useCallback((id?: string) => {
    setNewId(id ?? gridTask(config, 'gridNew', crypto.randomUUID()).draftId)
    beginAdd()
  }, [config, beginAdd])
  const { draft, prepare, cells, setCell, clearCell, reset: resetDraft, query, review, original, accept, recovered } = useGridRecordDraft({
    config, read: getDraft, editingId, adding, newId, enabled: active && !isDemo,
    apply: adding ? setNewRow : setEditBuf,
  })
  useDraftEntry(['quarterLock', 'rowUnlock', 'gridNew', 'gridImport', 'gridEdit', 'gridVoid'], target => {
    if (!active || isDemo || loading || loadError ||
        uploading || adding || editingId || saving || transfer?.taskId || preview) return false
    const table = businessKeyPart(config.table)
    const match = (form: 'gridNew' | 'gridImport') => target.draft_id.startsWith(gridTask(config, form).draftId + ':')
    if (target.form === 'quarterLock' && config.table === 'building_metrics') setLockModalOpen(true)
    else if (target.form === 'rowUnlock' && config.table === 'building_metrics') {
      const row = rows.find(item => item.is_locked && item.id != null && businessKeyPart(item.id) === target.parts[0])
      if (!row) return false
      setLockedEdit({ row, expanded: true })
    } else if (target.parts[0] !== table) return false
    else if (target.form === 'gridNew' && !config.hideAdd && match('gridNew')) startAdd(target.draft_id)
    else if (target.form === 'gridImport' && !config.hideUpload && match('gridImport')) transfer.selectTask(target.draft_id)
    else if (target.form === 'gridEdit') {
      const row = rows.find(item => !item._virtual && businessKeyPart(gridRowKey(config, item)) === target.parts[1])
      if (!row) return false
      if (row.is_locked) setLockedEdit({ row, expanded: true })
      else { startEdit(row); setExpandedEdit(true) }
    } else if (target.form === 'gridVoid' && config.table === 'lease_transactions') {
      const row = rows.find(item => item.id != null && businessKeyPart(item.id) === target.parts[1])
      if (!row) return false
      setDeleteError('')
      setDeletion({ row, name: String(row.company || row.id) })
    } else return false
    return true
  })
  const draftQuery = useRef(cells)
  React.useLayoutEffect(() => { draftQuery.current = cells }, [cells])
  const recoveryScope = JSON.stringify([config.table, config.filterField, config.filterValue, viewMode])
  const { recovery, clear: clearRecovery, flush: flushRecovery, storageError } = useGridRecovery(recoveryScope, getDraft, !!draft.cloud.identity || isDemo)
  React.useEffect(() => { flushRecovery() }, [editBuf, newRow, flushRecovery])
  // ─── Shared editing session; presentation may change without unmounting its values. ───
  const captureOnResize = useRef<() => void>(() => {})
  const [touch, setTouch] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [detail, setDetail] = useState<GridRecord | null>(null)
  const formOpen = Boolean(active && (detail || expandedEdit || (mobile && (adding || editingId))))
  const [pending, setPending] = useState<{ label: string; action: () => void } | null>(null)
  const pendingRef = useRef<typeof pending>(null)
  const { register, confirmDiscard } = useAdminEditProtection()
  const importPending = Boolean(preview?.entries.length)
  const closePreview = useCallback(async () => {
    if (uploading) return false
    if (importPending && !await confirmDiscard('通过校验的记录还没有导入，确定放弃本次预览？')) return false
    return cancelImport()
  }, [uploading, importPending, confirmDiscard, cancelImport])
  const guardKey = useRef(Symbol('grid-edit'))
  React.useEffect(() => {
    const pointer = window.matchMedia('(pointer: coarse)')
    const updatePointer = () => setTouch(pointer.matches)
    updatePointer(); pointer.addEventListener('change', updatePointer)
    const media = window.matchMedia('(max-width: 639px)')
    const update = () => { captureOnResize.current(); setMobile(media.matches) }
    update(); media.addEventListener('change', update)
    return () => { media.removeEventListener('change', update); pointer.removeEventListener('change', updatePointer) }
  }, [])
  const rowKey = useCallback((row: GridRecord) => gridRowKey(config, row), [config])
  const captureInput = useCallback(() => {
    if (!editingId || mobile || expandedEdit) return
    const api = gridApiRef.current
    api?.stopEditing(false)
    const row = api?.getRowNode(editingId)?.data
    if (row) forceSyncBuf(copyRecord(row))
  }, [editingId, mobile, expandedEdit, forceSyncBuf])
  React.useLayoutEffect(() => { captureOnResize.current = captureInput }, [captureInput])
  const restoreRow = useCallback(() => {
    if (!editingId) return
    const snapshot = copyRecord(editingOriginalRef.current)
    gridApiRef.current?.stopEditing(true)
    gridApiRef.current?.getRowNode(editingId)?.setData(copyRecord(snapshot))
    setRows(previous => previous.map(row => rowKey(row) === editingId ? copyRecord(snapshot) : row))
  }, [editingId, editingOriginalRef, rowKey, setRows])
  const discard = useCallback(() => {
    if (savingRef.current) return
    if (editingId || adding) clearRecovery()
    restoreRow(); rawCancelEdit(); cancelAdd(); resetDraft(); setDetail(null)
    setDraftConflict(false); setExpandedEdit(false); setInlineDirty(false)
  }, [restoreRow, rawCancelEdit, cancelAdd, savingRef, editingId, adding, clearRecovery, resetDraft])
  const requestAction = useCallback((label: string, action: () => void) => {
    if (uploading) { showToast('正在处理导入，请完成后再操作', false); return }
    if (savingRef.current || pendingRef.current) return
    captureInput()
    if ((editingId || adding) && isDirty()) {
      const next = { label, action }
      pendingRef.current = next; setPending(next)
    } else { discard(); action() }
  }, [captureInput, editingId, adding, isDirty, discard, savingRef, uploading, showToast])
  const closeConfirmation = useCallback(() => { pendingRef.current = null; setPending(null) }, [])
  const handleStartEdit = useCallback((row: GridRecord, expanded = false) => {
    if (editingId === rowKey(row)) return
    if (recovery && !editingId && !adding) {
      showToast('请先恢复或放弃本表的暂存内容，再开始新的编辑', false)
      setDetail(null)
      return
    }
    requestAction('切换编辑记录', () => {
      if (row.is_locked) {
        setLockedEdit({ row, expanded })
      } else {
        startEdit(row)
        // A table keyed by its editable foreign key must retain the original grid identity.
        setExpandedEdit(expanded || row.id == null)
      }
    })
  }, [editingId, rowKey, requestAction, startEdit, recovery, adding, showToast])
  React.useEffect(() => {
    if (!editingId || mobile || expandedEdit || !active || saving) return
    const frame = window.requestAnimationFrame(() => {
      const node = gridApiRef.current?.getRowNode(editingId)
      const editable = config.cols.find(col => visibleFields.has(col.key) && draftQuery.current[col.key]?.foreign) ?? config.cols.find(col => visibleFields.has(col.key) && !col.readOnly && !col.sourceKey && col.type !== 'jsonb')
      if (node?.rowIndex != null && editable) gridApiRef.current?.startEditingCell({ rowIndex: node.rowIndex, colKey: editable.key })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [editingId, mobile, expandedEdit, active, config.cols, saving, recovered, visibleFields])
  const handleCancelEdit = useCallback(() => requestAction('关闭编辑', () => {}), [requestAction])
  const handleSaveEdit = useCallback(async () => {
    captureInput()
    if (draft.offered || draft.busy || review) { showToast('请先核对草稿和当前记录', false); return false }
    if (Object.values(cells).some(cell => cell.foreign && cell.text.trim())) { showToast('外键搜索尚未选定，请选择一项或清空搜索词', false); return false }
    const beforeWrite = draft.cloud.identity ? prepare : undefined
    const saved = adding ? await saveAdd(beforeWrite) : await rawSaveEdit(beforeWrite)
    if (saved) { clearRecovery(); resetDraft(); setDetail(null); setExpandedEdit(false); setInlineDirty(false) }
    return saved
  }, [captureInput, adding, saveAdd, rawSaveEdit, clearRecovery, draft.offered, draft.busy, draft.cloud.identity,
    showToast, cells, review, prepare, resetDraft])
  const navigationCancelRef = useRef<(() => void) | null>(null)
  const navigationRef = useRef<() => Promise<boolean>>(async () => true)
  React.useLayoutEffect(() => { navigationRef.current = () => new Promise(resolve => {
    if (uploading) { showToast('正在处理导入，请完成后再离开', false); resolve(false); return }
    if (importPending) { resolve(closePreview()); return }
    if (savingRef.current || pendingRef.current) { resolve(false); return }
    captureInput()
    if (!(editingId || adding) || !isDirty()) { discard(); resolve(true); return }
    const next = { label: '离开当前工作区', action: () => resolve(true) }
    // Cancel must resolve the navigation promise as well as dismiss the child dialog.
    const cancel = () => resolve(false)
    navigationCancelRef.current = cancel
    pendingRef.current = next; setPending(next)
  }) }, [captureInput, editingId, adding, isDirty, discard, savingRef, uploading, showToast, importPending, closePreview])
  const dirty = uploading || importPending || Boolean((editingId || adding) && (inlineDirty || isDirty()))
  React.useEffect(() => {
    if (!dirty && !saving) return
    return register(guardKey.current, () => navigationRef.current())
  }, [register, dirty, saving])
  React.useEffect(() => () => { navigationCancelRef.current?.() }, [])
  React.useEffect(() => {
    onDraftChange?.(dirty)
  }, [dirty, onDraftChange])
  const unloadRef = useRef<() => boolean>(() => false)
  React.useLayoutEffect(() => { unloadRef.current = () => {
    if (uploading || importPending) return true
    captureInput()
    return savingRef.current || Boolean((editingId || adding) && isDirty())
  } }, [captureInput, savingRef, editingId, adding, isDirty, uploading, importPending])
  React.useLayoutEffect(() => () => { captureOnResize.current(); flushRecovery() }, [flushRecovery])
  React.useEffect(() => {
    const stash = () => { captureOnResize.current(); flushRecovery() }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (unloadRef.current()) { flushRecovery(); event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('pagehide', stash)
    return () => { stash(); window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('pagehide', stash) }
  }, [flushRecovery])
  const fieldsRef = useRef<HTMLFieldSetElement>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!active || !saveError || pending || saving) return
    const frame = requestAnimationFrame(() => {
      if (editingId && !formOpen && Object.keys(fieldErrors).length) {
        setExpandedEdit(true)
        return
      }
      const container = (formOpen ? fieldsRef : workspaceRef).current
      container?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [active, saveError, pending, fieldErrors, formOpen, editingId, saving])

  const refresh = useCallback(() => requestAction('刷新记录', () => {
    setToast(null)
    if (refreshFailed) void refreshAfterWrite(true)
    else void fetchRows(true)
  }), [requestAction, fetchRows, refreshFailed, refreshAfterWrite])
  const Toolbar = mobile ? MobileToolbar : TableToolbar
  const toolbarConfig = useMemo(() => {
    const count = config.cols.filter(col => !col.hidden).length
    if (mobile || count <= 8) return config
    return { ...config, toolbarExtra: [...(config.toolbarExtra ?? []), {
      key: 'grid-visible-fields', label: `显示列 ${visibleFields.size}/${count}`,
      handler: () => requestAction('调整显示列', () => setShowColumns(true)),
    }] }
  }, [config, mobile, requestAction, visibleFields])

  // ─── AG Grid context ───

  const gridContext = useMemo(() => ({
    dicts,
    config,
    isDemo,
    draftQuery: (field: string) => draftQuery.current[field]?.text ?? '',
    saveQuery: query,
    startEdit: handleStartEdit,
    openDetails: (row: GridRecord) => {
      if (editingId && rowKey(row) === editingId) {
        captureInput()
        setExpandedEdit(true)
      } else requestAction('查看记录', () => setDetail(row))
    },
    deleteRow: (_id: GridRecord['id'], name: string | undefined, row: GridRecord) => {
      requestAction('删除记录', () => {
        setDeleteError('')
        setDeletion({ row, name: isDemo ? '受保护记录' : name || config.label })
      })
    },
    handleSpecialAction: (action: SpecialAction, row: GridRecord) => requestAction(action.label, () => { void handleSpecialAction(action, row) }),
    rowKey,
    fetchHistory: (row: GridRecord) => {
      if (row.building_id && row.record_year && row.record_quarter) {
        setHistoryModal({
          buildingId: row.building_id,
          year: row.record_year,
          quarter: row.record_quarter,
        })
      }
    },
    editingId,
    saving,
    actionLoading,
    saveEdit: handleSaveEdit,
    cancelEdit: handleCancelEdit,
    requestUnlock: handleStartEdit,
  }), [dicts, config, isDemo, query, handleStartEdit, captureInput, setDeleteError, handleSpecialAction, editingId, saving, actionLoading, handleSaveEdit, handleCancelEdit, rowKey, requestAction])

  // ─── AG Grid 事件 ───

  const onGridReady = useCallback((params: GridReadyEvent<GridRecord>) => {
    if (!mountedRef.current) return
    gridApiRef.current = params.api
    setGridApi(params.api)
  }, [])

  const onSelectionChanged = useCallback((event: SelectionChangedEvent) => {
    if (!mountedRef.current || !gridApi || !statsEnabled || event.source === 'api') return
    try {
      const selected = gridApi.getSelectedRows()
      setSelectedIds(new Set<string>(selected.map(rowKey)))
    } catch {
      // 忽略组件卸载后的调用
    }
  }, [gridApi, statsEnabled, setSelectedIds, rowKey])

  // 单元格值变更 → 同步到 editBuf
  const onCellValueChanged = useCallback((params: CellValueChangedEvent<GridRecord>) => {
    const { data, colDef: { field } } = params
    if (!mountedRef.current || !field || !editingId || !data || rowKey(data) !== editingId) return
    clearCell(field)
    setEditBuf((prev: GridRecord) => ({ ...prev, [field]: data[field] }))
  }, [editingId, setEditBuf, rowKey, clearCell])

  // ─── 统计模式 ───

  React.useEffect(() => {
    if (!mountedRef.current || !gridApi || !statsEnabled) return
    try {
      gridApi.forEachNode(node => {
        if (!node.data) return
        const checked = selectedIds.has(rowKey(node.data))
        if (node.isSelected() !== checked) node.setSelected(checked)
      })
    } catch {
      // 忽略组件卸载后的调用
    }
  }, [gridApi, selectedIds, statsEnabled, rowKey, resultRows])

  const gridRows = useMemo(() => editingId && !expandedEdit
    ? filtered.map(row => editingId === rowKey(row) ? { ...row, ...editBuf } : row)
    : filtered, [filtered, editingId, expandedEdit, rowKey, editBuf])
  const syncModelRows = useCallback(() => {
    const next: string[] = []
    gridApiRef.current?.forEachNodeAfterFilterAndSort(node => { if (node.id) next.push(node.id) })
    if (mountedRef.current) setModelKeys(previous => previous?.length === next.length && previous.every((key, index) => key === next[index]) ? previous : next)
  }, [])
  React.useEffect(() => { gridApiRef.current?.refreshCells({ force: true }) }, [editingId, saving])

  const recordHeader = (editingId || adding) && <>
    <FormDraftPanel draft={draft} />
    {review && <div role="alert" className="p-2 text-sm">
      原记录已更新，已将草稿改动带入最新记录，请核对后保存。
      <details><summary>查看当前记录</summary><RecordFields config={config} dicts={dicts}
        values={original ?? {}} isDemo={isDemo} /></details>
      <Button size="sm" variant="secondary" onClick={accept}>已核对当前记录</Button>
    </div>}
    {Object.values(cells).filter(item => item.foreign).map(item =>
      <p key={item.key} className="text-sm break-all">待选择的关联项　{item.text}
        <Button size="sm" variant="ghost" onClick={() => clearCell(item.key)}>清空搜索词</Button>
      </p>)}
  </>
  const trackInlineChanges = useCallback(() => {
    if (!editingId || mobile || expandedEdit) return
    // Read after AG Grid has handled the input. Capture would see the previous keystroke.
    queueMicrotask(() => {
      const api = gridApiRef.current
      const node = api?.getRowNode(editingId)
      if (!api || !node || !mountedRef.current) return
      const draft = api.getEditRowValues(node)
      if (!draft) { setInlineDirty(false); return }
      const percentEditor = ratio && api.getEditingCells().some(cell => cell.colId === 'vacancy_rate' && cell.newValue !== undefined)
      setInlineDirty(recordIsDirty(config, editingOriginalRef.current, storageRecord(draft, node.data, percentEditor)))
    })
  }, [editingId, mobile, expandedEdit, config, editingOriginalRef, ratio])
  const resetFilters = () => requestAction('清除筛选', () => {
    clearAllFilters()
    gridApiRef.current?.setFilterModel(null)
    setGridFilters([])
  })
  const lease = config.table === 'lease_transactions'
  const editorValues = adding ? newRow : editBuf
  const changeValues = (values: GridRecord) => (adding ? setNewRow : setEditBuf)(storageRecord(values, editorValues, ratio))

  // ─── 渲染 ───

  const importStatus = transfer?.taskId && <FormDraftPanel draft={transfer.draft}>
    {transfer.book.notice && <span role="status">{transfer.book.notice}</span>}
    {transfer.book.pending && (transfer.book.failed
      ? <Button size="sm" variant="secondary" onClick={transfer.book.retry}>重试上传原件</Button>
      : !transfer.book.notice && <span role="status">正在同步原件…</span>)}
    {!!transfer.completed.length && <span>已完成 {transfer.completed.length} 行，续传将跳过这些记录。
      {config.table === 'building_metrics' && '续传不会自动锁定季度。'}</span>}
    {transfer.source && (transfer.review || !preview) &&
      <Button disabled={uploading} size="sm" onClick={transfer.recheck}>用原件重新核对</Button>}
    {transfer.review && !!importErrors.length && <p role="alert">{importErrors.slice(0, 3).join('、')}</p>}
    {!preview && <Button disabled={uploading} size="sm" variant="ghost" onClick={cancelImport}>关闭任务</Button>}
  </FormDraftPanel>
  return (
    <div ref={workspaceRef} className="admin-grid-workspace flex h-full min-h-0 w-full flex-col relative">
      <div className="grid-workspace-body flex min-h-0 flex-1 flex-col" inert={pending || formOpen || deletion || lockedEdit || showColumns ? true : undefined}>
      {/* Toast */}
      {toast && (
        <div role="status" className={`fixed top-4 right-4 z-[var(--cd-z-toast)] max-w-[calc(100vw-2rem)] px-4 py-2 rounded-md text-sm font-medium shadow-lg ${
          toast.ok ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
        }`}>
          {toast.msg}
        </div>
      )}

      {/* 导入错误弹窗 */}
      {active && preview && <ImportPreviewModal preview={preview} config={importConfig} dicts={dicts}
        uploading={uploading} cancelImport={() => { void closePreview() }} confirmImport={confirmImport}
        blocked={transfer?.review || transfer?.book.blocked || transfer?.draft.offered || transfer?.draft.busy}>{importStatus}</ImportPreviewModal>}
      {!preview && importErrors.length > 0 && (
        <ImportErrorsModal errors={importErrors} onClose={() => setImportErrors([])} />
      )}

      {/* 工具栏 */}
      <Toolbar
        config={toolbarConfig}
        search={search}
        onSearchChange={value => requestAction('应用搜索条件', () => setSearch(value))}
        totalRows={rows.length}
        filteredRows={resultRows.length}
        showInactive={showInactive}
        onToggleInactive={() => requestAction('切换项目范围', () => setShowInactive(!showInactive))}
        statsEnabled={statsEnabled}
        onToggleStats={toggleStats}
        viewMode={viewMode}
        onViewModeChange={value => requestAction('切换数据视图', () => setViewMode(value))}
        onRefresh={refresh}
        onExport={exportToExcel}
        onDownloadTemplate={downloadTemplate}
        onTriggerUpload={() => {
          captureInput()
          if ((editingId || adding) && isDirty()) requestAction('导入记录', () => setUploadReady(true))
          else requestAction('导入记录', () => { setUploadReady(false); triggerUpload() })
        }}
        onAdd={() => {
          if (recovery && !editingId && !adding) showToast('请先恢复或放弃本表的暂存内容，再新增记录', false)
          else requestAction('新增记录', startAdd)
        }}
        onOpenDiag={() => setDiagOpen(true)}
        onOpenUploadGuide={() => setUploadGuideOpen(true)}
        uploading={uploading}
        onLockManager={config.table === 'building_metrics' ? () => requestAction('管理锁定', () => setLockModalOpen(true)) : undefined}
      />


      {!preview && importStatus}
      <div className="flex flex-wrap gap-2">
      {!isDemo && !editingId && !adding && !config.hideUpload && transfer && !transfer.taskId &&
        <DraftPicker prefix={transfer.prefix} label="继续上传预检" disabled={loading || uploading}
          onSelect={id => requestAction('恢复上传预检', () => transfer.selectTask(id))} />}
      {!isDemo && !editingId && !adding && !config.hideAdd &&
        <DraftPicker prefix={gridTask(config, 'gridNew')} label="继续新增记录" disabled={loading || uploading}
          onSelect={id => requestAction('恢复新增记录', () => startAdd(id))} />}
      </div>
      {!mobile && !expandedEdit && editingId && recordHeader}
      {uploadReady && <p role="status" className="mb-2 p-2 text-sm">编辑内容已处理，请点击“上传”选择文件。</p>}
      {recovery && !editingId && !adding && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded border border-[var(--cd-color-border)] p-3 text-sm">
          <span>此数据表有未保存的暂存内容。</span>
          <Button variant="secondary" className="min-h-11" disabled={loading || !!loadError} onClick={() => {
            if (recovery.kind === 'add') { startAdd(); setNewRow(recovery.values); return }
            const current = rows.find(row => rowKey(row) === rowKey(recovery.original))
            if (!current || current.updated_at !== recovery.original.updated_at ||
              current.is_locked !== recovery.original.is_locked || recordIsDirty(config, recovery.original, current)) {
              setDetail(recovery.values)
              setDraftConflict(true)
            } else if (current.is_locked) {
              setLockedEdit({ row: current, recovered: recovery.values, expanded: true })
            } else {
              startEdit(current)
              setEditBuf(recovery.values)
              setExpandedEdit(true)
            }
          }}>恢复暂存</Button>
          <Button variant="secondary" className="min-h-11" onClick={clearRecovery}>放弃暂存</Button>
        </div>
      )}
      {storageError && (editingId || adding) && <p role="alert" className="p-2 text-sm text-[var(--cd-color-danger)]">暂存不可用，请保存后再离开当前页面。</p>}
      {(loadError || refreshFailed) && <div role="alert" className="mb-2 rounded border border-[var(--cd-color-border)] p-3 text-sm">
        {refreshFailed ? '已保存，列表刷新失败。' : `读取失败：${loadError}。保留上次已读取的记录。`}
        <Button variant="secondary" disabled={loading} onClick={refresh} className="ml-2 min-h-11">重试刷新</Button>
      </div>}
      {saveError && !formOpen && !pending && <p role="alert" className="p-2 text-sm text-[var(--cd-color-danger)]">{saveError}</p>}
      {!mobile && !config.hideUpload && (config.uploadMatchKeys || ratio) && (
        <p className="mb-2 text-xs leading-5 text-[var(--cd-color-text-secondary)]">
          {ratio && '空置率按百分数填写，15 表示 15%。'}Excel 更新时留空保留原值，清空字段请单条编辑。
        </p>
      )}
      {(gridFilters.length > 0 || Object.keys(columnFilters).length > 0 || search) && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          {gridFilters.map(key => <button type="button" key={key} className="grid-action-btn"
            onClick={() => requestAction('移除列筛选', () => {
              const api = gridApiRef.current
              if (!api) return
              const next = { ...api.getFilterModel() }
              delete next[key]
              api.setFilterModel(next)
            })}>移除{config.cols.find(col => col.key === key)?.label ?? key}列筛选</button>)}
          {Object.entries(columnFilters).map(([key, value]) => <button key={key} type="button" className="grid-action-btn"
            onClick={() => requestAction('移除字段筛选', () => clearColumnFilter(key))}>
            移除{config.cols.find(col => col.key === key)?.label ?? key}筛选（{value}）
          </button>)}
          <button className="grid-action-btn text-[var(--cd-color-brand)]" type="button" onClick={resetFilters}>清除全部筛选</button>
        </div>
      )}
      {mobile && <details className="mb-2">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm text-[var(--cd-color-brand)]">筛选与排序{Object.keys(columnFilters).length ? `（${Object.keys(columnFilters).length}）` : ''}</summary>
        <div className="grid gap-3 pb-3">
          {config.showInactiveFilter && <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={showInactive} className="size-5 accent-[var(--cd-color-brand)]"
              onChange={() => requestAction('切换项目范围', () => setShowInactive(!showInactive))} />显示未启用楼宇
          </label>}
          <label className="grid gap-1 text-sm">排序
            <select className="grid-record-input min-w-0" defaultValue="" onChange={event => {
              const [colId, sort] = event.target.value.split(':')
              gridApiRef.current?.applyColumnState({ defaultState: { sort: null }, state: colId ? [{ colId, sort: sort as 'asc' | 'desc' }] : [] })
            }}>
              <option value="">原始顺序</option>
              {config.cols.filter(col => !col.hidden && !['textarea', 'jsonb'].includes(col.type)).flatMap(col => [
                <option key={`${col.key}:asc`} value={`${col.key}:asc`}>{col.label} 升序</option>,
                <option key={`${col.key}:desc`} value={`${col.key}:desc`}>{col.label} 降序</option>
              ])}
            </select>
          </label>
          {fieldConfig.cols.filter(col => !col.hidden).map(col => {
            const props = {
              'aria-label': `筛选${col.label}`, className: 'grid-record-input mt-1', value: columnFilters[col.key] ?? '',
              onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
                const value = event.target.value
                requestAction('应用字段筛选', () => setColumnFilter(col.key, value))
              },
            }
            return <label key={col.key} className="min-w-0 text-sm">{col.label}
              {col.displayMap || col.type === 'boolean' ? <select {...props}>
                <option value="">全部</option>
                {Object.entries(col.displayMap ?? { true: '是', false: '否' }).map(([value, label]) =>
                  <option key={value} value={value}>{label}</option>)}
              </select> : <input {...props} inputMode={col.type === 'number' ? 'decimal' : undefined} />}
            </label>
          })}
          <Button variant="secondary" onClick={resetFilters}>清除筛选</Button>
        </div>
      </details>}
      {/* 统计结果栏 */}
      {statsEnabled && config.statsMode && (
        <StatsBar
          stats={stats ?? []}
          selectedCount={selectedIds.size}
          totalCount={resultRows.length}
          onSelectAll={selectAll}
          onClear={clearSelection}
        />
      )}

      {/* 新增行表单 */}
      {adding && !mobile && (
        <div className="grid-add-form">
        <AddRowForm
          config={fieldConfig}
          errors={fieldErrors}
          newRow={percentRecord(newRow, ratio)} cells={cells} onQuery={query}
          onChange={changeValues}
          onSave={() => { void handleSaveEdit() }}
          onCancel={handleCancelEdit}
          saving={saving}
          dicts={dicts}
        >{recordHeader}</AddRowForm>
        </div>
      )}

      {mobile && <MobileRecordList rows={resultRows} config={ratio ? config : fieldConfig} dicts={dicts} context={gridContext}
        onOpen={row => requestAction('查看记录', () => setDetail(row))} selected={selectedIds} onToggle={toggleRow}
        statsEnabled={statsEnabled} loading={loading} loadError={loadError} />}
      {/* Keep a single grid alive across presentation changes, preserving desktop sort/filter state. */}
      <div onInputCapture={event => {
        if (!editingId || mobile || expandedEdit || saving || !draft.cloud.identity) return
        const item = gridInputCell(event.target, config, editingId)
        if (item) setCell(item)
      }} onInput={trackInlineChanges} onChange={trackInlineChanges} style={{ display: mobile ? 'none' : undefined }} className="flex-1 min-h-0 grid-panel-container">
        <div className="w-full h-full">
          <AgGridReact
            ref={gridRef}
            theme={myTheme}
            // AG Grid 35.3 can leave the initial ledger blank when it skips off-screen layout.
            suppressContentVisibilityAuto={config.table === 'project_ledger'}
            loading={loading}
            rowHeight={touch ? 48 : undefined}
            headerHeight={touch ? 48 : undefined}
            localeText={AG_GRID_LOCALE_ZH}
            rowData={gridRows}
            columnDefs={columnDefs}
            components={FRAMEWORK_COMPONENTS}
            context={gridContext}
            onGridReady={onGridReady}
            onSelectionChanged={onSelectionChanged}
            onCellValueChanged={onCellValueChanged}
            onModelUpdated={syncModelRows}
            onCellEditingStopped={event => {
              const field = event.colDef.field
              if (field && !draftQuery.current[field]?.foreign) clearCell(field)
            }}
            onRowEditingStopped={() => setInlineDirty(false)}
            onCellDoubleClicked={params => { if (params.colDef.editable && params.data) handleStartEdit(params.data) }}
            onFilterChanged={event => setGridFilters(Object.keys(event.api.getFilterModel()))}
            onFilterOpened={() => { if (editingId) requestAction('使用列筛选', () => {}) }}
            rowSelection={statsEnabled ? { mode: 'multiRow', enableClickSelection: false, selectAll: 'filtered' } : undefined}
            selectionColumnDef={{ pinned: 'left', width: 50, minWidth: 50, maxWidth: 50 }}
            animateRows={true}
            editType="fullRow"
            singleClickEdit={false}
            stopEditingWhenCellsLoseFocus={true}
            // user_roles 以 user_id 为主键；必须使用稳定行 ID，不能在渲染时生成随机值。
            // 否则 AG Grid 无法维护用户管理表的行状态，可能导致页面空白或卡死。
            getRowId={params => rowKey(params.data)}
            overlayLoadingTemplate='<span class="ag-overlay-loading-center">加载中...</span>'
            overlayNoRowsTemplate={loadError ? '<span class="ag-overlay-no-rows-center">读取失败，请重试</span>' : '<span class="ag-overlay-no-rows-center">暂无数据</span>'}
            defaultColDef={{
              resizable: true,
              sortable: true,
              filter: true,
              floatingFilter: false,
              minWidth: 100,
              flex: 0,
            }}
            suppressCellFocus={false}
            enableCellTextSelection={true}
            ensureDomOrder={true}
            tooltipShowDelay={300}
            tooltipHideDelay={100}
            suppressColumnVirtualisation={false}
            suppressRowVirtualisation={false}
            rowBuffer={10}
            debounceVerticalScrollbar={false}
            alwaysShowVerticalScroll={false}
            suppressHorizontalScroll={false}
          />
        </div>
      </div>

      {/* 隐藏的文件上传 input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls"
        onChange={handleFileSelect}
        className="hidden"
      />

      </div>
      {showColumns && active && <ColumnPicker config={fieldConfig} selected={visibleFields} onChange={setVisibleFields} close={() => setShowColumns(false)} />}
      <Dialog open={formOpen}
        onOpenChange={open => { if (!open) handleCancelEdit() }}
        title={draftConflict ? '核对暂存内容' : adding ? '新增记录' : editingId ? '编辑记录' : '完整详情'}
        size="lg" presentation={mobile ? 'fullscreen' : 'dialog'} inactive={Boolean(pending)} dismissible={!saving}
        footer={<>
          <Button variant="secondary" onClick={handleCancelEdit} disabled={saving} className="min-h-11">{detail ? '关闭' : '取消'}</Button>
          {detail && !draftConflict && config.cols.some(col => !col.readOnly && !col.sourceKey) && (
            <Button onClick={() => handleStartEdit(detail, true)}>编辑全部字段</Button>
          )}
          {!detail && <Button onClick={() => { void handleSaveEdit() }} disabled={saving} className="min-h-11">{saving ? '保存中…' : '保存'}</Button>}
        </>}>
        <p className="mb-4 text-sm font-medium">{config.label}</p>
        {!detail && recordHeader}
        {draftConflict && <p role="alert" className="mb-4 text-sm text-[var(--cd-color-danger)]">
          原记录已变化或不存在。以下是未保存的暂存值，关闭后仍会保留，请核对后再编辑最新记录。
        </p>}
        {!detail && editBuf.is_locked && <p className="mb-4 text-sm text-[var(--cd-color-text-secondary)]">该记录保持锁定，保存时将核对原版本。</p>}
        {saveError && !pending && <p role="alert" className="mb-3 text-sm text-[var(--cd-color-danger)]">{saveError}</p>}
        <fieldset ref={fieldsRef} disabled={saving} className="min-w-0">
          <RecordFields cells={cells} onQuery={query} config={detail && ratio ? config : fieldConfig} values={detail ?? percentRecord(editorValues, ratio)}
            onChange={detail ? undefined : changeValues} adding={adding} dicts={dicts}
            errors={fieldErrors} disabled={saving} isDemo={isDemo} />
        </fieldset>
      </Dialog>
      <Dialog open={Boolean(pending)} onOpenChange={open => { if (!open) { navigationCancelRef.current?.(); navigationCancelRef.current = null; closeConfirmation() } }} title="未保存的修改" layer="child" dismissible={!saving} footer={<>
        <Button variant="secondary" disabled={saving} className="min-h-11" onClick={() => { navigationCancelRef.current?.(); navigationCancelRef.current = null; closeConfirmation() }}>继续编辑</Button>
        <Button variant="danger" disabled={saving} className="min-h-11" onClick={() => { const action = pendingRef.current?.action; navigationCancelRef.current = null; closeConfirmation(); discard(); action?.() }}>{draft.cloud.identity ? '保留草稿并继续' : '放弃修改并继续'}</Button>
        <Button disabled={saving} className="min-h-11" onClick={async () => { if (await handleSaveEdit()) { const action = pendingRef.current?.action; navigationCancelRef.current = null; closeConfirmation(); action?.() } }}>保存并继续</Button>
      </>}><p className="text-sm">{config.label}有未保存内容。{pending?.label}前，请选择如何处理。</p>{saveError && <p role="alert" className="mt-3 text-sm text-[var(--cd-color-danger)]">{saveError}</p>}</Dialog>
      {active && lockedEdit && (
        <UnlockConfirmModal key={rowKey(lockedEdit.row)} isDemo={isDemo}
          row={{ ...lockedEdit.row, _displayName: dicts.buildings?.[lockedEdit.row.building_id ?? ''] ?? config.label }}
          onCancel={() => setLockedEdit(null)}
          onConfirm={reason => {
            startEdit(lockedEdit.row, true, reason)
            if (lockedEdit.recovered) setEditBuf(lockedEdit.recovered)
            setExpandedEdit(!!lockedEdit.expanded)
            setLockedEdit(null)
          }}
        />
      )}
      {active && deletion && lease && (
        <ProtectedReasonDialog key={rowKey(deletion.row)} form={formDraft('gridVoid', config.table, rowKey(deletion.row))}
          title="作废成交记录" onClose={() => setDeletion(null)}
          onConfirm={async (reason, operationId) => {
            if (!await deleteRow(deletion.row.id, deletion.row, reason, operationId))
              throw new Error('作废未确认，请刷新后核对最新记录。')
          }}>
          <p className="break-words">{config.label} · {deletion.name}
            {deletion.row.record_year && deletion.row.record_quarter ? ' · ' + deletion.row.record_year + 'Q' + deletion.row.record_quarter : ''}
          </p>
          <p>此成交作废后将移出统计。</p>
        </ProtectedReasonDialog>
      )}
      {active && deletion && !lease && (
        <Dialog open title="删除记录" size="sm" dismissible={!saving}
          onOpenChange={open => { if (!open && !saving) setDeletion(null) }}
          footer={<>
            <Button variant="secondary" disabled={saving} onClick={() => setDeletion(null)}>取消</Button>
            <Button variant="danger" disabled={saving} onClick={async () => {
              if (await deleteRow(deletion.row.id, deletion.row)) setDeletion(null)
            }}>{saving ? '正在处理…' : '确认删除'}</Button>
          </>}>
          <div className="space-y-3 text-sm">
            <p className="break-words">{config.label} · {deletion.name}
              {deletion.row.record_year && deletion.row.record_quarter ? ` · ${deletion.row.record_year}Q${deletion.row.record_quarter}` : ''}
            </p>
            <p>{deletion.row.is_locked ? '此记录当前已锁定。' : ''}删除后无法撤销。</p>
            {deleteError && <p role="alert" className="text-[var(--cd-color-danger)]">{deleteError}</p>}
          </div>
        </Dialog>
      )}

      {/* 锁定管理弹窗 */}
      {lockModalOpen && (
        <LockManagerModal
          onClose={() => setLockModalOpen(false)}
          onSuccess={() => fetchRows()}
        />
      )}

      {/* 历史记录弹窗 */}
      {historyModal && (
        <HistoryModal
          buildingId={historyModal.buildingId}
          year={historyModal.year}
          quarter={historyModal.quarter}
          dicts={dicts}
          onClose={() => setHistoryModal(null)}
        />
      )}

      {/* 数据库说明弹窗 */}
      {diagOpen && (
        <DataDiagnosticModal config={config} rows={rows} visibleFields={visibleFields} dicts={dicts} onClose={() => setDiagOpen(false)} />
      )}

      {/* 上传说明弹窗 */}
      {active && uploadGuideOpen && config.uploadMatchKeys && (config.table === 'building_metrics'
        ? <QuarterlyUploadGuide config={fieldConfig} close={() => setUploadGuideOpen(false)} />
        : <UploadGuideModal config={importConfig} onClose={() => setUploadGuideOpen(false)} />)}
    </div>
  )
}
