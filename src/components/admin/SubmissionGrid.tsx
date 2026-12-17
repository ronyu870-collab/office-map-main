'use client'
import React, { useMemo, useCallback, useRef } from 'react'
import { AgGridReact } from 'ag-grid-react'
import { ModuleRegistry, AllCommunityModule, themeQuartz } from 'ag-grid-community'
import type { ColDef as AgColDef, GridApi } from 'ag-grid-community'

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
  rowHeight: 40,
  headerHeight: 44,
  cellHorizontalPadding: 8,
})

// 进度条渲染器
function ProgressRenderer(params: any) {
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
function DateRenderer(params: any) {
  if (!params.value) return <span className="text-zinc-400">-</span>
  return <span className="text-zinc-600">{new Date(params.value).toLocaleString('zh-CN', { hour12: false })}</span>
}

// 状态标签渲染器
function BadgeRenderer(params: any) {
  const { value, colorMap } = params.colDef.cellRendererParams || {}
  if (!params.value) return <span className="text-zinc-400">-</span>
  const cls = colorMap?.[params.value] || 'bg-zinc-100 text-zinc-600'
  return <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full ${cls}`}>{params.value}</span>
}

interface SubmissionGridProps {
  columns: AgColDef[]
  data: any[]
  loading?: boolean
  emptyMessage?: string
  className?: string
  enableSelection?: boolean
  onSelectionChanged?: (selected: any[]) => void
}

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

  const onGridReady = useCallback((params: any) => setGridApi(params.api), [])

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
      <AgGridReact
        ref={gridRef}
        theme={submissionTheme}
        // AG Grid 35.3 defaults `.ag-root-wrapper.ag-layout-normal` to `content-visibility: auto`,
        // which can leave tab-switched grids painted as an empty bordered box with no header or rows.
        suppressContentVisibilityAuto={true}
        containerStyle={GRID_CONTAINER_STYLE}
        loading={loading}
        rowData={data}
        columnDefs={columns}
        defaultColDef={defaultColDef}
        onGridReady={onGridReady}
        animateRows={true}
        tooltipShowMode="whenTruncated"
        rowSelection={rowSelection}
        onSelectionChanged={onSelectionChanged ? () => {
          if (gridApi) onSelectionChanged(gridApi.getSelectedRows())
        } : undefined}
        getRowId={(params: any) => String(params.data?.id ?? `_${Math.random().toString(36).slice(2, 9)}`)}
        overlayLoadingTemplate='<span style="color: #64748b; font-size: 13px;">正在加载记录…</span>'
        overlayNoRowsTemplate={`<span style="color: #9ca3af; font-size: 14px;">${emptyMessage}</span>`}
      />
    </div>
  )
}

export { ProgressRenderer, DateRenderer, BadgeRenderer }
