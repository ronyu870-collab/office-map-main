'use client'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getSession } from '@/src/services/Auth'
import { usesVacancyRatio, vacancyForStorage } from './columnMapper'
import { recordIsDirty, writableColumns, type GridRecord } from './recordModel'
import { useFormDraft } from '@/src/hooks/useFormDraft'
import { formDraft } from '@/src/lib/drafts/registry'
import { activeEntries, isDraftObject } from '@/src/lib/drafts/form'
import { forbiddenDraftField } from '@/src/lib/drafts/security'
import type { TableConfig } from '../types'

export type RecordDraft = { kind: 'edit' | 'add'; dirty?: boolean; original: GridRecord; values: GridRecord }
export const GRID_DRAFT_PREFIX = '__admin_record_draft_v1:'

/** Keep reading pre-upgrade recoveries. Authenticated editors write only to the durable outbox. */
export function useGridRecovery(scope: string, readDraft: () => RecordDraft | null, modern = false) {
  const [recovery, setRecovery] = useState<{ scope: string; draft: RecordDraft } | null>(null)
  const [storageError, setStorageError] = useState(false)
  const storageKey = useRef<string | null>(null)
  const readRef = useRef(readDraft)
  const cloud = useRef(modern)
  useLayoutEffect(() => { cloud.current = modern }, [modern])
  useLayoutEffect(() => { readRef.current = readDraft }, [readDraft])
  const flush = useCallback(() => {
    const key = storageKey.current
    if (!key || cloud.current) return
    const draft = readRef.current()
    if (!draft) return
    try {
      if (draft.dirty === false) { sessionStorage.removeItem(key); setRecovery(null) }
      else sessionStorage.setItem(key, JSON.stringify(draft))
      setStorageError(false)
    }
    catch { setStorageError(true) }
  }, [])
  const clear = useCallback(() => {
    try { if (storageKey.current) sessionStorage.removeItem(storageKey.current) }
    catch { setStorageError(true) }
    setRecovery(null)
  }, [])
  useEffect(() => {
    let cancelled = false
    storageKey.current = null
    void getSession().then(session => {
      if (cancelled || !session?.user?.id) return
      const key = `${GRID_DRAFT_PREFIX}${session.user.id}:${scope}`
      storageKey.current = key
      try {
        const parsed = JSON.parse(sessionStorage.getItem(key) ?? 'null')
        if (parsed && ['add', 'edit'].includes(parsed.kind) && isDraftObject(parsed.values) &&
          isDraftObject(parsed.original) && (parsed.dirty === undefined || typeof parsed.dirty === 'boolean'))
          setRecovery({ scope, draft: parsed })
      } catch { setStorageError(true) }
      flush()
    }).catch(() => { if (!cancelled) setStorageError(true) })
    return () => { flush(); cancelled = true; storageKey.current = null }
  }, [scope, flush])
  return { recovery: recovery?.scope === scope ? recovery.draft : null, clear, flush, storageError }
}

export type GridCellDraft = { key: string; text: string; foreign: boolean; percent?: boolean }
export type GridCells = Record<string, GridCellDraft>
type WorkingRecord = RecordDraft & { cells?: GridCells; cell?: GridCellDraft | null; review?: boolean }

/** Full-row editing mounts many live inputs. The AG Grid editing list is not
 * ordered by focus, and the toolbar/filter can also dispatch input events. */
export function gridInputCell(input: EventTarget, config: TableConfig, editingId: string): GridCellDraft | null {
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) ||
    ['password', 'checkbox', 'radio', 'file'].includes(input.type)) return null
  const cell = input.closest('.ag-cell[col-id]')
  if (!cell || cell.closest('.ag-row[row-id]')?.getAttribute('row-id') !== editingId) return null
  const field = cell.getAttribute('col-id')
  const col = config.cols.find(candidate => candidate.key === field)
  return col && !col.foreignKey && !col.readOnly && !col.sourceKey && !forbiddenDraftField(col.key)
    ? { key: col.key, text: input.value, foreign: false,
      ...(col.key === 'vacancy_rate' && usesVacancyRatio(config) ? { percent: true } : {}) } : null
}
export function gridTask(config: TableConfig, kind: 'gridImport' | 'gridNew', id?: string) {
  return formDraft(kind, config.table, ...(config.filterField ? [config.filterField + '=' + config.filterValue] : []),
    ...(id ? [id] : []))
}

function protect(config: TableConfig, draft: RecordDraft, cells: GridCells): WorkingRecord {
  // Keep the editing surface only. Other joined columns and sensitive fields
  // never go into either the draft or the unfinished cell's text property.
  const keys = writableColumns(config).map(col => col.key).filter(key => !forbiddenDraftField(key))
  const subset = (row: GridRecord, names: string[]) =>
    Object.fromEntries(names.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]))
  return {
    kind: draft.kind,
    original: subset(draft.original, [...keys, 'updated_at', 'revision']),
    values: subset(draft.values, keys),
    cells: Object.fromEntries(Object.entries(cells).filter(([key, item]) => key === item.key && keys.includes(key))),
  }
}

export function useGridRecordDraft({
  config, read, editingId, adding, newId, enabled, apply,
}: {
  config: TableConfig; read: () => RecordDraft | null; editingId: string | null;
  adding: boolean; newId: string; enabled: boolean; apply: (record: GridRecord) => void
}) {
  const [cells, setCells] = useState<GridCells>({})
  const setCell = useCallback((item: GridCellDraft) => {
    setCells(previous => ({ ...previous, [item.key]: item }))
  }, [])
  const clearCell = useCallback((key: string) => {
    setCells(previous => {
      if (!Object.hasOwn(previous, key)) return previous
      const next = { ...previous }
      delete next[key]
      return next
    })
  }, [])
  const [review, setReview] = useState(false)
  const [recovered, setRecovered] = useState(0)
  const current = editingId || adding ? read() : null
  const draft = useFormDraft<WorkingRecord>({
    form: adding ? { ...gridTask(config, 'gridNew'), draftId: newId } : formDraft('gridEdit', config.table, editingId ?? 'none'),
    enabled: enabled && !!current,
    dirty: !!current && (current.dirty || !!Object.keys(cells).length),
    value: current ? { ...protect(config, current, cells), review } : undefined,
    onRecover: saved => {
      if (!current || current.kind !== saved.kind || (!adding && !isDraftObject(saved.original))
        || (saved.values != null && !isDraftObject(saved.values)) || (saved.cells != null && !isDraftObject(saved.cells))
        || (!saved.values && !saved.cell && !saved.cells)) throw new Error('无法恢复这条记录。')
      const { original } = current
      const values = saved.values ?? {}
      const stale = !adding && (original.updated_at !== saved.original.updated_at ||
        original.revision !== saved.original.revision || recordIsDirty(config, saved.original, original))
      const next = { ...original }
      for (const col of writableColumns(config)) {
        const key = col.key
        const value = values[key]
        if (value && typeof value === 'object' && col.type !== 'jsonb' &&
          !(col.type === 'tags' && Array.isArray(value) && value.every(item => typeof item === 'string')))
          throw new Error('无法恢复这条记录。')
        if (!forbiddenDraftField(key) && Object.hasOwn(values, key) && (!stale ||
          recordIsDirty({ ...config, cols: [col] }, saved.original, values))) next[key] = values[key]
      }
      const queries: GridCells = {}
      const unfinished = saved.cells ?? (saved.cell ? { [saved.cell.key]: saved.cell } : {})
      for (const [key, entry] of Object.entries(activeEntries(unfinished))) {
        if (!entry || entry.key !== key || typeof entry.text !== 'string' || forbiddenDraftField(key) ||
          !writableColumns(config).some(col => col.key === key && !!col.foreignKey === entry.foreign)) continue
        if (entry.foreign) queries[key] = entry
        else if (entry.percent && key === 'vacancy_rate' && usesVacancyRatio(config)) {
          next[key] = vacancyForStorage(entry.text, true)
        } else next[key] = entry.text
      }
      setCells(queries)
      setReview(stale || !!saved.review)
      setRecovered(n => n + 1)
      apply(next)
    },
  })
  const prepare = async () => {
    if (review) throw new Error('请先核对最新记录。')
    const latest = read()
    if (!latest) throw new Error('编辑已关闭。')
    setCells({})
    const revision = await draft.prepare({ ...protect(config, latest, {}), review: false })
    return () => draft.complete(revision)
  }
  const reset = useCallback(() => { setCells({}); setReview(false); setRecovered(0) }, [])
  const query = useCallback((key: string, text: string) => {
    if (text) setCell({ key, text, foreign: true })
    else clearCell(key)
  }, [setCell, clearCell])
  return { draft, cells, setCell, clearCell, query, recovered, review, original: current?.original, accept: () => setReview(false), prepare, reset }
}
