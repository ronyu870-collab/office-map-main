'use client'
import { useState, useMemo, useCallback } from 'react'
import { useWorkspaceSearch, writeWorkspaceLocation } from '@/src/components/ui/useWorkspaceSearch'
import type { TableConfig, DictBundle, ColDef } from '../types'
import type { GridRecord } from './recordModel'
import { vacancyForDisplay } from './columnMapper'

function getLookupValue(col: ColDef, row: GridRecord) {
  const raw = row[col.sourceKey ?? col.key]
  return col.key === 'vacancy_rate' ? vacancyForDisplay(raw, col.suffix === '%') : raw
}

/**
 * 搜索筛选 hook — 全局搜索 + 列筛选 + showInactive
 */
export function useGridFilters(
  rows: GridRecord[],
  config: TableConfig,
  dicts: DictBundle,
  active = true,
) {
  // A repair name belongs to its history entry. Keep ordinary per-table searches
  // local so returning from a repair does not leave its name on an unrelated view.
  const query = useWorkspaceSearch()
  const params = new URLSearchParams(query)
  const [localSearch, setLocalSearch] = useState('')
  const repairing = active && params.get('repair') === config.table
  const search = repairing ? params.get('name') ?? '' : localSearch

  const setSearch = useCallback((value: string) => {
    if (!repairing) { setLocalSearch(value); return }
    const url = new URL(window.location.href)
    if (value.trim()) url.searchParams.set('name', value)
    else {
      setLocalSearch('')
      url.searchParams.delete('name')
      url.searchParams.delete('repair')
      url.searchParams.set('table', config.filterValue ? `${config.table}.${config.filterValue}` : config.table)
    }
    writeWorkspaceLocation(url.pathname + url.search + url.hash, true)
  }, [repairing, config.table, config.filterValue, setLocalSearch])

  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({})
  const [showInactive, setShowInactive] = useState(false)

  const setColumnFilter = useCallback((colKey: string, value: string) => {
    setColumnFilters(prev => {
      const next = { ...prev }
      if (value) next[colKey] = value
      else delete next[colKey]
      return next
    })
  }, [])

  const clearColumnFilter = useCallback((colKey: string) => {
    setColumnFilters(prev => {
      const next = { ...prev }
      delete next[colKey]
      return next
    })
  }, [])

  const clearAllFilters = useCallback(() => {
    setSearch('')
    setColumnFilters({})
  }, [setSearch])

  const filtered = useMemo(() => {
    let result = rows

    // 启用楼宇筛选
    if (config.showInactiveFilter && !showInactive && dicts.active_building_ids) {
      const buildingCol = config.cols.find(c => c.foreignKey === 'buildings')
      if (buildingCol) {
        result = result.filter(r => {
          const bid = r[buildingCol.sourceKey ?? buildingCol.key]
          return bid && dicts.active_building_ids![String(bid)]
        })
      }
    }

    // 全局搜索
    if (search.trim()) {
      const kw = search.trim().toLowerCase()
      result = result.filter(r =>
        config.cols.some(c => {
          const lookupVal = getLookupValue(c, r)
          const raw = String(lookupVal ?? '').toLowerCase()
          if (c.key === 'vacancy_rate' && lookupVal != null) {
            return raw.includes(kw) || (raw + '%').includes(kw) || (Number(lookupVal).toFixed(c.decimals ?? 1) + '%').includes(kw)
          }
          if (c.displayMap) {
            const label = (c.displayMap[String(lookupVal)] ?? '').toLowerCase()
            return raw.includes(kw) || label.includes(kw)
          }
          if (c.foreignKey && dicts[c.foreignKey]) {
            const name = (dicts[c.foreignKey][String(lookupVal)] ?? '').toLowerCase()
            return raw.includes(kw) || name.includes(kw)
          }
          return raw.includes(kw)
        })
      )
    }

    // 列筛选
    for (const [colKey, filterValue] of Object.entries(columnFilters)) {
      if (!filterValue.trim()) continue
      const kw = filterValue.trim().toLowerCase()
      const col = config.cols.find(c => c.key === colKey)
      const exact = col?.exactFilter
      result = result.filter(r => {
        const lookupVal = col ? getLookupValue(col, r) : r[colKey]
        if (col?.key === 'vacancy_rate') {
          const percent = kw.replace(/[%％]$/, '').trim()
          return lookupVal != null && !!percent && (Number(lookupVal) === Number(percent) ||
            Number(Number(lookupVal).toFixed(col.decimals ?? 1)) === Number(percent))
        }
        if (col?.displayMap) {
          const label = (col.displayMap[String(lookupVal)] ?? '').toLowerCase()
          return exact
            ? label === kw || String(lookupVal ?? '').toLowerCase() === kw
            : label.includes(kw) || String(lookupVal ?? '').toLowerCase().includes(kw)
        }
        if (col?.foreignKey && dicts[col.foreignKey]) {
          const name = (dicts[col.foreignKey][String(lookupVal)] ?? String(lookupVal ?? '')).toLowerCase()
          return exact ? name === kw : name.includes(kw)
        }
        return exact
          ? String(lookupVal ?? '').toLowerCase() === kw
          : String(lookupVal ?? '').toLowerCase().includes(kw)
      })
    }

    return result
  }, [rows, search, columnFilters, config.cols, config.showInactiveFilter, showInactive, dicts])


  return {
    search, setSearch,
    columnFilters, setColumnFilter, clearColumnFilter, clearAllFilters,
    showInactive, setShowInactive,
    filtered,
  }
}
