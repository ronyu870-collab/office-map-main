'use client'
import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { supabase } from '@/src/services/supabaseClient'
import { businessError } from '@/src/components/ui/businessError'
import type { GridRecord } from './recordModel'
import { getGridReadPlan } from './gridReadPlan'
import type { TableConfig, DictBundle } from '../types'

type Source = { config: TableConfig; viewMode: string }

function assertGridRows(rows: unknown): asserts rows is GridRecord[] {
  if (!Array.isArray(rows) || rows.some(row => row === null || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error('数据格式异常，请重新读取')
  }
}

async function readGridRows({ config, viewMode }: Source, dicts: DictBundle, signal: AbortSignal, forceRefresh: boolean) {
  if (config.customFetch) {
    if (forceRefresh) {
      try { sessionStorage.removeItem('__project_ledger_cache_v4') } catch {}
    }
    const data = await config.customFetch(dicts)
    signal.throwIfAborted()
    assertGridRows(data)
    return data
  }
  const tableName = config.viewMode?.views.find(v => v.key === viewMode)?.table ?? config.table
  const PAGE = 1000
  let allData: GridRecord[] = []
  const readPlan = tableName === config.table ? getGridReadPlan(tableName) : null
  const selectFields = readPlan?.columns ?? '*'
  for (let offset = 0; ; offset += PAGE) {
    signal.throwIfAborted()
    const query = supabase.from(tableName === 'lease_transactions' ? 'lease_transactions_active_v1' : tableName).select(selectFields).range(offset, offset + PAGE - 1)
    if (tableName === 'buildings') query.is('merged_into_id', null)
    if (config.filterField && config.filterValue != null) query.eq(config.filterField, config.filterValue)
    if (Array.isArray(config.orderBy)) {
      for (const order of config.orderBy) query.order(order.col, { ascending: order.asc ?? false })
    } else if (config.orderBy) query.order(config.orderBy, { ascending: false })
    const sortFields = Array.isArray(config.orderBy)
      ? config.orderBy.map(order => order.col)
      : config.orderBy ? [config.orderBy] : []
    if (readPlan?.tieBreaker && !sortFields.includes(readPlan.tieBreaker)) {
      query.order(readPlan.tieBreaker, { ascending: true })
    }
    query.abortSignal?.(signal)
    const { data, error } = await query
    signal.throwIfAborted()
    if (error) throw error
    assertGridRows(data)
    allData = allData.concat(data)
    if (data.length < PAGE) break
  }
  if (tableName === 'building_metrics' || tableName === 'building_current_data') {
    try { sessionStorage.removeItem('__project_ledger_cache_v4') } catch {}
  }
  return allData
}

/** Publish only complete reads. A new source or retry cancels any previous request. */
export function useGridData(
  config: TableConfig,
  dicts: DictBundle,
  showToast: (msg: string, ok?: boolean) => void,
) {
  const [rows, rawSetRows] = useState<GridRecord[]>([])
  const rowsRef = useRef<GridRecord[]>([])
  const setRows = useCallback((next: React.SetStateAction<GridRecord[]>) => {
    rowsRef.current = typeof next === 'function' ? next(rowsRef.current) : next
    rawSetRows(rowsRef.current)
  }, [])
  const getLatestRows = useCallback(() => rowsRef.current, [])
  const [viewMode, setViewMode] = useState(config.viewMode?.views[0]?.key ?? '')
  const latestDicts = useRef(dicts)
  useLayoutEffect(() => { latestDicts.current = dicts }, [dicts])
  const source = useMemo(() => ({ config, viewMode }), [config, viewMode])
  const [result, setResult] = useState<{ source: Source; error: string } | null>(null)
  const loading = result?.source !== source
  const loadError = result?.source === source ? result.error : ''
  const active = useRef<AbortController | null>(null)
  const cancel = useCallback(() => active.current?.abort(), [])
  const load = useCallback((forceRefresh: boolean) => {
    cancel()
    const request = new AbortController()
    active.current = request
    return readGridRows(source, latestDicts.current, request.signal, forceRefresh).then(data => {
      if (request.signal.aborted) return false
      setRows(data)
      setResult({ source, error: '' })
      return true
    }, error => {
      if (request.signal.aborted) return false
      const message = businessError(error, '列表暂时无法读取，请稍后重试')
      setResult({ source, error: message })
      showToast(`读取失败：${message}`, false)
      return false
    })
  }, [cancel, source, showToast, setRows])

  const fetchRows = useCallback((forceRefresh = false) => {
    setResult(null)
    return load(forceRefresh)
  }, [load])

  useEffect(() => {
    void load(false)
    return cancel
  }, [load, cancel])

  return { rows, setRows, getLatestRows, loading, loadError, fetchRows, viewMode, setViewMode }
}
