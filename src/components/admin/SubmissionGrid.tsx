'use client'
import React, { useMemo, useCallback, useRef } from 'react'
import { AgGridReact } from 'ag-grid-react'
import { ModuleRegistry, AllCommunityModule, themeQuartz } from 'ag-grid-community'
import { Button, Dialog } from '@/src/components/ui'
import { formatBeijingTime } from '@/src/lib/time/beijingTime'
import type { ColDef as AgColDef, GridApi, GridReadyEvent, ICellRendererParams } from 'ag-grid-community'

ModuleRegistry.registerModules([AllCommunityModule])

const GRID_CONTAINER_STYLE: React.CSSProperties = {
  flex: '1 1 auto',
  width: '100%',
  height: '100%',
  minHeight: '420px',
}

const submissionTheme = themeQuartz.withParams({
  backgroundColor: 'var(--submission-reading-surface, var(--cd-color-surface))',
  foregroundColor: 'var(--cd-color-text-primary)',
  headerBackgroundColor: 'var(--cd-color-surface-alt)',
  headerTextColor: 'var(--cd-color-text-secondary)',
  borderColor: 'var(--cd-color-border)',
  rowHoverColor: 'var(--cd-color-surface-alt)',
  fontSize: 13,
  rowHeight: 46,
  headerHeight: 44,
  cellHorizontalPadding: 8,
})

// 进度条渲染器
function ProgressRenderer(params: { value?: unknown }) {
  const value = Number(params.value) || 0
  const color = value >= 100 ? '#10b981' : value > 0 ? '#f59e0b' : '#e5e7eb'
  return (
    <div className="flex items-center gap-2 h-full w-full pr-4">
      <div className="flex-1 h-2 bg-zinc-100 rounded-full overflow-hidden max-w-[80px]">
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, value)}%`, backgroundColor: color }} />
      </div>
      <span className={`text-xs font-semibold ${value >= 100 ? 'text-emerald-600' : value > 0 ? 'text-amber-600' : 'text-zinc-400'}`}>
        {value}%
      </span>
    </div>
  )
}

// 日期渲染器
function DateRenderer(params: { value?: string | number | Date }) {
  if (!params.value) return <span className="text-zinc-400">-</span>
  return <span className="text-zinc-600">{formatBeijingTime(params.value)}</span>
}

// 状态标签渲染器
function BadgeRenderer(params: ICellRendererParams) {
  const { colorMap } = params.colDef?.cellRendererParams || {}
  if (!params.value) return <span className="text-zinc-400">-</span>
  const cls = colorMap?.[params.value] || 'bg-zinc-100 text-zinc-600'
  return <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${cls}`}>{params.value}</span>
}

interface SubmissionGridProps {
  columns: AgColDef[]
  data: object[]
  loading?: boolean
  emptyMessage?: string
  className?: string
  enableSelection?: boolean
  onSelectionChanged?: (selected: object[]) => void
}

type Detail = { id: string; project: string; values: { field: string; label: string; text: string }[] }

const coreFields = ['owner_user_name', 'actual_operator_name', 'created_at', 'submission_source', 'net_effective_rent']

export function SubmissionGrid({
  columns,
  data,
  loading = false,
  emptyMessage = '暂无数据',
  className = '',
  enableSelection = false,
  onSelectionChanged,
}: SubmissionGridProps) {
  const gridRef = useRef<AgGridReact>(null)
  const [gridApi, setGridApi] = React.useState<GridApi | null>(null)

  const [picker, setPicker] = React.useState(false)
  const [selection, setSelection] = React.useState<ReadonlySet<string>>()
  const [detail, setDetail] = React.useState<Detail>()
  const project = columns.find(c => c.field === 'building_id' || c.field === 'future_supply_id')?.field
  const fields = columns.filter(c => c.field && c.field !== project && c.field !== 'index')
  const core = useMemo(() => new Set([...coreFields, project === 'building_id' ? 'vacancy_rate' : 'vacant_area']), [project])
  const visible = selection ?? core

  const columnDefs = useMemo<AgColDef[]>(() => {
    if (!project) return columns
    function showDetails(params: ICellRendererParams) {
      const values = columns.flatMap(({ field, headerName }) => {
        if (!field || field === project || field === 'index') return []
        const value = params.api.getCellValue({ rowNode: params.node, colKey: field, useFormatter: true })
        const text = field === 'created_at' ? formatBeijingTime(value) : value == null || value === '' ? '—' : String(value)
        return [{ field, label: headerName || field, text }]
      })
      setDetail({ id: String(params.data.id), project: params.valueFormatted || params.value || '项目', values })
    }

    return columns.map(column => {
      if (!column.field) return column
      if (column.field !== project) return { ...column, hide: !visible.has(column.field) }
      return {
        ...column, pinned: 'left', lockPinned: true, lockPosition: 'left', width: 208, minWidth: 156,
        cellRenderer: (p: ICellRendererParams) => (
          <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left"
            aria-label={'查看填报详情 · ' + (p.valueFormatted || p.value)} onClick={() => showDetails(p)}>
            <span className="truncate font-medium">{p.valueFormatted || p.value}</span>
            <span className="shrink-0 text-xs font-medium text-[var(--cd-color-brand)]">详情</span>
          </button>
        ),
      }
    })
  }, [columns, project, visible])
  const fallbackIds = useRef(new WeakMap<object, string>())
  const sequence = useRef(0)
  const rowId = useCallback(({ data }: { data: object }) => {
    if ('id' in data && data.id != null) return String(data.id)
    const ids = fallbackIds.current
    if (!ids.has(data)) ids.set(data, 'local-' + ++sequence.current)
    return ids.get(data)!
  }, [])

  const onGridReady = useCallback((params: GridReadyEvent) => setGridApi(params.api), [])

  const defaultColDef = useMemo(() => ({
    resizable: true,
    sortable: true,
    filter: false,
    minWidth: 46,
    tooltipValueGetter: (params: { valueFormatted?: string | null; value?: unknown }) => params.valueFormatted ?? params.value,
  }), [])

  const rowSelection = useMemo(() => {
    if (!enableSelection) return undefined
    return { mode: 'multiRow' as const, enableClickSelection: false }
  }, [enableSelection])

  return (
    <div className={`flex h-full min-h-[420px] w-full flex-1 flex-col tabular-nums ${className}`}>
      {project && <>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-slate-200 px-2 py-1.5 text-xs text-slate-600">
          <span>点项目名称查看全部填报字段</span>
          <Button size="sm" variant="secondary" onClick={() => setPicker(true)}>
            显示列 · {fields.filter(c => visible.has(c.field!)).length + 2}/{fields.length + 2}
          </Button>
        </div>
        <Dialog open={picker} title="选择显示列" description="项目名称固定在左侧，操作列始终显示。"
          onOpenChange={setPicker}
          footer={<>
            <Button variant="secondary" onClick={() => setSelection(undefined)}>恢复核心列</Button>
            <Button onClick={() => setPicker(false)}>完成</Button>
          </>}>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {fields.map(column => <label key={column.field} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={visible.has(column.field!)} onChange={event => {
                const next = new Set(visible)
                if (event.target.checked) next.add(column.field!)
                else next.delete(column.field!)
                setSelection(next)
              }} />
              {column.headerName}
            </label>)}
          </div>
        </Dialog>
        {detail && data.some(row => 'id' in row && String(row.id) === detail.id) &&
          <Dialog open title={detail.project + ' · 填报详情'} onOpenChange={open => { if (!open) setDetail(undefined) }}>
            <dl className="divide-y divide-slate-200 text-sm tabular-nums">
              {detail.values.map(item => <div key={item.field} className="flex flex-wrap justify-between gap-x-4 py-2">
                <dt className="text-slate-600">{item.label}</dt>
                <dd className="ml-auto min-w-0 break-words text-right">{item.text}</dd>
              </div>)}
            </dl>
          </Dialog>}
      </>}
      <AgGridReact
        ref={gridRef}
        theme={submissionTheme}
        // AG Grid 35.3 defaults `.ag-root-wrapper.ag-layout-normal` to `content-visibility: auto`,
        // which can leave tab-switched grids painted as an empty bordered box with no header or rows.
        suppressContentVisibilityAuto={true}
        containerStyle={GRID_CONTAINER_STYLE}
        loading={loading}
        rowData={data}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        onGridReady={onGridReady}
        animateRows={true}
        tooltipShowMode="whenTruncated"
        rowSelection={rowSelection}
        onSelectionChanged={onSelectionChanged ? () => {
          if (gridApi) onSelectionChanged(gridApi.getSelectedRows())
        } : undefined}
        getRowId={rowId}
        overlayLoadingTemplate='<span style="color: #64748b; font-size: 13px;">正在加载记录…</span>'
        overlayNoRowsTemplate={`<span style="color: #9ca3af; font-size: 14px;">${emptyMessage}</span>`}
      />
    </div>
  )
}

export { ProgressRenderer, DateRenderer, BadgeRenderer }
