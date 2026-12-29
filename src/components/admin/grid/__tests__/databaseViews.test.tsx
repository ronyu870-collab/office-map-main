import { formHarness } from '@/src/lib/drafts/__tests__/formHarness';
import { formDraft } from '@/src/lib/drafts/registry';
import { rememberDraft } from '@/src/lib/drafts/resume';
import React from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AdminOperatorContext } from '@/src/app/admin/adminOperatorEmail'
import type { TableConfig } from '../../types'

const state = vi.hoisted(() => ({ discover: vi.fn(async () => []), fail: false, signals: [] as AbortSignal[] }))
vi.mock('@/src/services/supabaseClient', () => ({
  supabase: { from() {
    const query = {
      select: () => query, eq: () => query, range: () => query,
      abortSignal: (signal: AbortSignal) => { state.signals.push(signal); return query },
      then: (resolve: (response: unknown) => void) => resolve({ data: [], error: null }),
      limit: async () => state.fail ? { error: 'failed', data: null } : { error: null, data: [] },
    }
    return query
  } },
}))
vi.mock('../../schemaDiscovery', () => ({ discoverAutoTables: state.discover }))
vi.mock('../GridPanel', () => ({
  GridPanel: ({ config, active }: { config: TableConfig; active: boolean }) =>
    active ? <p data-testid="current">{config.table}.{config.filterValue}</p> : null,
}))

import { DatabaseManagerEntry } from '../../DatabaseManagerEntry'
import { CORE_TABLE_CONFIGS, SUBMISSIONS_CONFIG } from '../../tableConfigs'
import { computeDiagnostics } from '../../DataDiagnosticModal'
import { buildAgColumnDefs, coreFields, percentRecord, storageRecord, usesVacancyRatio } from '../columnMapper'
import { useGridData } from '../useGridData'
import { useGridStats } from '../useGridStats'
import { useGridFilters } from '../useGridFilters'

const metrics = CORE_TABLE_CONFIGS.find(item => item.table === 'building_metrics')!
const data = [
  { id: '1', building_id: 'a', total_area: 100, vacant_area: 15, vacancy_rate: 0.15 },
  { id: '2', building_id: 'b', total_area: 50, vacant_area: 0, vacancy_rate: 0 },
]
const dicts = {
  buildings: { a: '东座', b: '西座' },
  building_grades: { a: '甲级', b: '乙级' },
  building_submarkets: { a: '金融街' },
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  sessionStorage.clear()
  state.discover.mockClear()
  state.fail = false
  state.signals.length = 0
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); history.replaceState({}, '', '/') })

it('keeps the four project views addressable independently, removes stale repair filters and follows history', async () => {
  history.replaceState({ colliersTrail: 'origin', adminPosition: 4 }, '', '/admin?section=database&tab=tables&repair=buildings&name=东座')
  render(<DatabaseManagerEntry />)
  expect(await screen.findByTestId('current')).toHaveTextContent('buildings.stock')
  const future = screen.getByRole('link', { name: '未来新增供应' })
  expect(future).toHaveAttribute('href', '?section=database&tab=tables&table=buildings.future')
  fireEvent.click(future)
  expect(screen.getByTestId('current')).toHaveTextContent('buildings.future')
  expect(history.state).toMatchObject({ colliersTrail: 'origin', adminPosition: 5 })
  expect(location.search).not.toContain('name=')
  act(() => {
    history.replaceState({}, '', '/admin?section=database&tab=tables&table=buildings.reference')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  expect(screen.getByTestId('current')).toHaveTextContent('buildings.reference')
  expect(screen.getByRole('link', { name: '历史参考实体' })).toHaveAttribute('aria-current', 'page')
})

it('does not expose a failed dictionary as an empty grid and allows an in-place retry', async () => {
  state.fail = true
  render(<DatabaseManagerEntry />)
  expect(await screen.findByRole('alert')).toHaveTextContent('无法读取楼宇或人员名称')
  expect(screen.queryByTestId('current')).toBeNull()
  state.fail = false
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }))
  await waitFor(() => expect(screen.getByTestId('current')).toBeVisible())
})

it('only reuses the building and staff cache within the same operator session', async () => {
  const workspace = (sessionId: string) => <AdminOperatorContext.Provider value={{ userId: 'agent', email: 'example@test.invalid', sessionId }}>
    <DatabaseManagerEntry />
  </AdminOperatorContext.Provider>
  const first = render(workspace('session-a'))
  expect(await screen.findByTestId('current')).toBeVisible()
  first.unmount()
  state.fail = true
  const cached = render(workspace('session-a'))
  expect(screen.getByTestId('current')).toBeVisible()
  cached.unmount()
  render(workspace('session-b'))
  expect(await screen.findByRole('alert')).toHaveTextContent('无法读取楼宇或人员名称')
  expect(screen.queryByTestId('current')).toBeNull()
})

it('aborts the older table request on retry and the active request on unmount', async () => {
  const config: TableConfig = { table: 'test_list', label: '测试', cols: [] }
  const report = vi.fn()
  const hook = renderHook(() => useGridData(config, dicts, report))
  await waitFor(() => expect(hook.result.current.loading).toBe(false))
  const initial = state.signals.at(-1)!
  expect(initial.aborted).toBe(false)
  await act(async () => { expect(await hook.result.current.fetchRows()).toBe(true) })
  expect(initial.aborted).toBe(true)
  const latest = state.signals.at(-1)!
  expect(latest.aborted).toBe(false)
  hook.unmount()
  expect(latest.aborted).toBe(true)
  expect(report).not.toHaveBeenCalled()
})

it('tracks the repair link on back navigation and clears its name without losing the current table', () => {
  history.replaceState({}, '', '/admin?section=database&tab=tables&repair=building_metrics&name=东座')
  const { result } = renderHook(() => useGridFilters(data, metrics, dicts))
  expect(result.current.search).toBe('东座')
  act(() => {
    history.replaceState({}, '', '/admin?section=database&tab=tables&repair=building_metrics&name=西座')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  expect(result.current.search).toBe('西座')
  act(() => {
    history.replaceState({ colliersTrail: 'origin', adminPosition: 5 }, '', '/admin?section=database&tab=tables&table=building_metrics')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  expect(result.current.search).toBe('')
  act(() => {
    history.replaceState({ colliersTrail: 'origin', adminPosition: 4 }, '', '/admin?section=database&tab=tables&repair=building_metrics&name=东座')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  expect(result.current.search).toBe('东座')
  act(() => result.current.setSearch('西座'))
  expect(new URLSearchParams(location.search).get('name')).toBe('西座')
  act(() => result.current.clearAllFilters())
  expect(history.state).toMatchObject({ colliersTrail: 'origin', adminPosition: 4 })
  expect(location.search).toBe('?section=database&tab=tables&table=building_metrics')
  act(() => result.current.setSearch('东座'))
  expect(location.search).not.toContain('name=')
})

it('focuses wide tables on 6–8 fields with a pinned identity, preserves every selectable field and keeps actions visible', () => {
  const brochure = CORE_TABLE_CONFIGS.find(item => item.table === 'building_brochure_data')!
  expect(brochure.cols.length).toBeGreaterThan(50)
  for (const config of [brochure, metrics, SUBMISSIONS_CONFIG, CORE_TABLE_CONFIGS[0]]) {
    const fields = coreFields(config)
    expect(fields.length).toBeGreaterThanOrEqual(6)
    expect(fields.length).toBeLessThanOrEqual(8)
    const columns = buildAgColumnDefs(config.cols, config, dicts)
    expect(columns.find(col => col.pinned === 'left')).toMatchObject({ lockPinned: true, hide: false })
    expect(columns.filter(col => !col.hide)).toHaveLength(fields.length + 1)
    expect(columns.at(-1)).toMatchObject({ pinned: 'right', colId: '__actions' })
    const all = buildAgColumnDefs(config.cols, config, dicts, new Set(config.cols.map(col => col.key)))
    expect(all.filter(col => !col.hide)).toHaveLength(config.cols.filter(col => !col.hidden).length + 1)
    expect(all.find(col => col.field === 'id')).toBeUndefined()
  }
})

it('uses building names in desktop column filters and looks up virtual fields for quality diagnostics', () => {
  const ag = buildAgColumnDefs(metrics.cols, metrics, dicts)
  for (const [field, expected] of [['building_id', '东座'], ['_grade', '甲级'], ['_submarket', '金融街']]) {
    const getter = ag.find(col => col.field === field)?.filterValueGetter
    expect(typeof getter === 'function' && getter({ data: data[0] } as never)).toBe(expected)
  }
  const diagnostics = computeDiagnostics(metrics, data, dicts)
  expect(diagnostics.find(d => d.col.key === '_grade')).toMatchObject({ nullCount: 0, uniqueCount: 2 })
  expect(diagnostics.find(d => d.col.key === '_submarket')).toMatchObject({ nullCount: 1, nullPct: 0.5 })
  expect(diagnostics.find(d => d.col.key === 'vacancy_rate')).toMatchObject({ min: 0, max: 15, median: 7.5 })
  expect(computeDiagnostics(metrics, data).some(d => d.col.sourceKey)).toBe(false)
})

it('keeps percentages consistent across grid editing, form editing and filters without converting submissions twice', () => {
  for (const [cfg, stored, changed] of [[metrics, 0.15, 0.005], [SUBMISSIONS_CONFIG, 15, 0.5]] as const) {
    const vacancy = buildAgColumnDefs(cfg.cols, cfg, dicts).find(col => col.field === 'vacancy_rate')!
    const row = { vacancy_rate: stored }
    const ratio = usesVacancyRatio(cfg)
    expect(percentRecord(row, ratio).vacancy_rate).toBe(15)
    expect(typeof vacancy.valueGetter === 'function' && vacancy.valueGetter({ data: row } as never)).toBe(15)
    expect(typeof vacancy.valueSetter === 'function' && vacancy.valueSetter({ data: row, newValue: 0.5 } as never)).toBe(true)
    expect(row.vacancy_rate).toBe(changed)
    expect(storageRecord({ vacancy_rate: '' }, row, true).vacancy_rate).toBeNull()
  }
  const original = { vacancy_rate: 0.12345678901234567 }
  expect(storageRecord(percentRecord(original, true), original, true)).toEqual(original)
  const { result } = renderHook(() => useGridFilters(data, metrics, dicts))
  act(() => result.current.setColumnFilter('vacancy_rate', '15%'))
  expect(result.current.filtered).toEqual([data[0]])
  act(() => { result.current.clearAllFilters(); result.current.setSearch('0.0%') })
  expect(result.current.filtered).toEqual([data[1]])
})

it('counts and totals the visible selection and does not revive filtered-out selections', () => {
  const { result, rerender } = renderHook(rows => useGridStats(metrics, rows), { initialProps: data })
  act(() => result.current.toggleStats())
  act(() => result.current.selectAll())
  rerender([data[1]])
  expect([...result.current.selectedIds]).toEqual(['2'])
  expect(result.current.stats).toContainEqual({ label: '总面积', value: '50' })
  rerender(data)
  expect([...result.current.selectedIds]).toEqual(['2'])
})

it('defers metadata reads until opening the menu', async () => {
  history.replaceState({}, '', '/admin?section=database&tab=tables&table=buildings')
  render(<DatabaseManagerEntry />)
  const menu = await screen.findByRole('button', { name: '更多表' })
  expect(state.discover).not.toHaveBeenCalled()
  vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 100, 40))
  fireEvent.click(menu)
  await screen.findByText('暂无可用数据表')
  expect(state.discover).toHaveBeenCalledTimes(1)
})

it('discovers an unconfigured table from a direct link', async () => {
  history.replaceState({}, '', '/admin?section=database&tab=tables&table=extra_table')
  render(<DatabaseManagerEntry />)
  await waitFor(() => expect(state.discover).toHaveBeenCalledTimes(1))
})

it('从草稿中心切换表格时，延后至目标表挂载再消费恢复请求', async () => {
  const ws = formHarness()
  try {
    const item = ws.seed(formDraft('gridEdit', 'building_metrics', 'row-id'), { values: {} })
    history.replaceState({}, '', '/admin?section=database&tab=tables#my-draft')
    expect(rememberDraft(item)).toBe(true)
    render(<DatabaseManagerEntry />)
    await waitFor(() => expect(screen.getByTestId('current')).toHaveTextContent('building_metrics.'))
    expect(location.hash).toBe('#my-draft')
    expect(state.discover).not.toHaveBeenCalled()
    expect(ws.actions).toHaveLength(0)
  } finally { ws.restore() }
})
