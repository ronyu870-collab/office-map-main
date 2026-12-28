import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { TableConfig } from '../../types'
const db = vi.hoisted(() => ({ read: vi.fn(), selects: [] as string[], orders: [] as string[] }))
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { from: () => {
  const query: any = { select: (columns: string) => { db.selects.push(columns); return query }, range: () => query, order: (column: string) => { db.orders.push(column); return query }, eq: () => query, then: (resolve: any, reject: any) => db.read().then(resolve, reject) }; return query
} } }))
import { useState } from 'react'
import { useGridCrud } from '../useGridCrud'
import { useGridData } from '../useGridData'
import { getGridReadPlan } from '../gridReadPlan'
const config: TableConfig = { table: 'synthetic', label: '合成数据', cols: [] }
const dicts = {}; const toast = vi.fn()
describe('complete grid reads', () => {
  it('keeps the last complete result on partial-page failure and reports refresh failure', async () => {
    db.read.mockResolvedValueOnce({ data: [{ id: 'known' }], error: null })
    const { result } = renderHook(() => useGridData(config, dicts, toast))
    await waitFor(() => expect(result.current.loading).toBe(false))
    db.read.mockResolvedValueOnce({ data: Array.from({ length: 1000 }, (_, id) => ({ id })), error: null }).mockResolvedValueOnce({ data: null, error: { message: '第二页失败' } })
    await act(async () => { expect(await result.current.fetchRows()).toBe(false) })
    expect(result.current.rows).toEqual([{ id: 'known' }])
    expect(result.current.loadError).toBe('第二页失败')
  })
  it('uses audited projections and deterministic secondary ordering on their original tables', async () => {
    db.read.mockReset().mockResolvedValue({ data: [{ id: 'known' }], error: null });
    db.selects.length = 0; db.orders.length = 0;
    const projected: TableConfig = {
      ...config, table: 'building_metrics', orderBy: 'record_year',
    };
    const hook = renderHook(() => useGridData(projected, dicts, toast));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(db.selects).toEqual([getGridReadPlan('building_metrics')?.columns]);
    expect(db.orders).toEqual(['record_year', 'id']);
    hook.unmount();
  });
  it('does not project source-table columns onto a distinct view', async () => {
    db.read.mockReset().mockResolvedValue({ data: [{ id: 'known' }], error: null });
    db.selects.length = 0;
    const viewed: TableConfig = {
      ...config, table: 'building_metrics', viewMode: { enabled: true, views: [{ key: 'latest', label: 'Latest', table: 'synthetic_view' }] },
    };
    const hook = renderHook(() => useGridData(viewed, dicts, toast));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(db.selects).toEqual(['*']);
    hook.unmount();
  });
  it('rejects stale responses after switching data context', async () => {
    let first!: (value: unknown) => void
    db.read.mockReset().mockImplementationOnce(() => new Promise(resolve => { first = resolve })).mockResolvedValueOnce({ data: [{ id: 'new' }], error: null })
    const second = { ...config, table: 'second' }
    const hook = renderHook(({ current }) => useGridData(current, dicts, toast), { initialProps: { current: config } })
    hook.rerender({ current: second })
    await waitFor(() => expect(hook.result.current.rows).toEqual([{ id: 'new' }]))
    await act(async () => { first({ data: [{ id: 'old' }], error: null }) })
    expect(hook.result.current.rows).toEqual([{ id: 'new' }])
  })
})

it('refreshes only buildings after a write while updating shared names', async () => {
  const buildings = { ...config, table: 'buildings', customFetch: vi.fn(async () => []) }
  const metrics = { ...config, table: 'building_metrics', customFetch: vi.fn(async () => []) }
  const { result } = renderHook(() => {
    const [names, update] = useState({ buildings: { a: '旧名' } })
    const main = useGridData(buildings, names, toast)
    const other = useGridData(metrics, names, toast)
    const crud = useGridCrud(buildings, names, main.rows, main.fetchRows, toast,
      async () => update({ buildings: { a: '新名' } }))
    return { crud, names, loading: main.loading || other.loading }
  })
  await waitFor(() => expect(result.current.loading).toBe(false))
  await act(async () => { await result.current.crud.refreshAfterWrite() })
  expect(result.current.names.buildings.a).toBe('新名')
  expect(buildings.customFetch).toHaveBeenCalledTimes(2)
  expect(metrics.customFetch).toHaveBeenCalledTimes(1)
})
