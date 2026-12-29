'use client'
import { useState, useCallback, useRef } from 'react'
import { supabase } from '@/src/services/supabaseClient'
import { businessError, errorField } from '@/src/components/ui/businessError'
import { usesVacancyRatio } from './columnMapper'
import { logAction } from '@/src/utils/audit'
import { getSession } from '@/src/services/Auth'
import { clearMapReadCache } from '@/src/services/mapReadCache'
import type { TableConfig, DictBundle, ColDef, SpecialAction } from '../types'
import { copyRecord, gridRowKey, leaseRevisionPatch, recordIsDirty, recordPayload, type GridRecord } from './recordModel'

function emptyRow(cols: ColDef[]): GridRecord {
  const row: GridRecord = {}
  for (const c of cols) {
    if (!c.readOnly) row[c.key] = ''
  }
  return row
}

function buildRowContext(row: GridRecord, cols: ColDef[], dicts: DictBundle): GridRecord {
  const ctx: GridRecord = {}
  for (const col of cols) {
    if (col.hidden || col.sourceKey || !row[col.key]) continue
    if (col.foreignKey && dicts[col.foreignKey]) {
      ctx[col.key] = row[col.key]
      ctx[`${col.key}_name`] = dicts[col.foreignKey][String(row[col.key])] ?? '(未知)'
    } else if (row[col.key] != null && row[col.key] !== '') {
      ctx[col.key] = row[col.key]
    }
  }
  return ctx
}

// 项目台账缓存键（与 tableConfigs.ts customFetch 中保持一致）
const LEDGER_CACHE_KEYS = ['__project_ledger_cache_v4']
// 台账依赖的数据源表：修改这些表时需要清除台账缓存
const LEDGER_SOURCE_TABLES = new Set(['buildings', 'building_metrics', 'building_current_data'])

function invalidateLedgerCache(table: string) {
  if (LEDGER_SOURCE_TABLES.has(table) || table === 'future_supplies') clearMapReadCache()
  if (LEDGER_SOURCE_TABLES.has(table)) {
    for (const key of LEDGER_CACHE_KEYS) {
      try { sessionStorage.removeItem(key) } catch {}
    }
  }
}

const colLabels = (cols: ColDef[]) =>
  Object.fromEntries(cols.filter(c => !c.hidden).map(c => [c.key, c.label]))


/**
 * CRUD 操作 hook — 编辑、新增、删除 + 审计日志
 */
export function useGridCrud(
  config: TableConfig,
  dicts: DictBundle,
  rows: GridRecord[],
  fetchRows: (force?: boolean) => Promise<void | boolean>,
  showToast: (msg: string, ok?: boolean) => void,
  onRefreshDicts?: () => Promise<void>,
) {
  const editReason = useRef('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editBuf, rawSetEditBuf] = useState<GridRecord>({})
  const [adding, setAdding] = useState(false)
  const [newRow, rawSetNewRow] = useState<GridRecord>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const editingOriginalRef = useRef<GridRecord>({})
  const editBufRef = useRef<GridRecord>({})
  const newRowRef = useRef<GridRecord>({})
  const addingRef = useRef(false)
  const savingRef = useRef(false)
  const setEditBuf = useCallback((next: React.SetStateAction<GridRecord>) => {
    editBufRef.current = typeof next === 'function' ? next(editBufRef.current) : next
    rawSetEditBuf(editBufRef.current)
  }, [])
  const setNewRow = useCallback((next: React.SetStateAction<GridRecord>) => {
    newRowRef.current = typeof next === 'function' ? next(newRowRef.current) : next
    rawSetNewRow(newRowRef.current)
  }, [])
  const clearErrors = useCallback(() => { setSaveError(''); setFieldErrors({}) }, [])
  const startEdit = useCallback((row: GridRecord, confirmedLocked = false, reason = '') => {
    if (savingRef.current || (row.is_locked && !confirmedLocked)) return
    editReason.current = confirmedLocked && row.is_locked ? reason.trim() : ''
    const snapshot = copyRecord(row)
    editingOriginalRef.current = snapshot
    setEditingId(gridRowKey(config, row))
    setEditBuf(copyRecord(snapshot))
    setAdding(false); addingRef.current = false
    clearErrors()
  }, [config, setEditBuf, clearErrors])
  const cancelEdit = useCallback(() => {
    if (savingRef.current) return
    setEditingId(null); setEditBuf({}); editingOriginalRef.current = {}; clearErrors()
  }, [setEditBuf, clearErrors])
  const forceSyncBuf = setEditBuf
  const startAdd = useCallback(() => {
    if (savingRef.current) return
    setAdding(true); addingRef.current = true; setNewRow(emptyRow(config.cols)); setEditingId(null); clearErrors()
  }, [config.cols, setNewRow, clearErrors])
  const cancelAdd = useCallback(() => {
    if (savingRef.current) return
    setAdding(false); addingRef.current = false; setNewRow({}); clearErrors()
  }, [setNewRow, clearErrors])
  const isDirty = useCallback(() => recordIsDirty(config, addingRef.current ? emptyRow(config.cols) : editingOriginalRef.current, addingRef.current ? newRowRef.current : editBufRef.current), [config])

  const refreshAfterWrite = useCallback(async (force = false) => {
    try {
      const loaded = await fetchRows(force)
      if (loaded === false) throw new Error('列表刷新失败')
      if (config.table === 'buildings') await onRefreshDicts?.()
      setRefreshFailed(false)
      return true
    } catch {
      setRefreshFailed(true)
      showToast('操作已完成，列表刷新失败，请重试刷新', false)
      return false
    }
  }, [fetchRows, onRefreshDicts, config.table, showToast])

  type Prepare = () => Promise<() => Promise<void>>
  const persist = useCallback(async (kind: 'edit' | 'add', prepare?: Prepare): Promise<boolean> => {
    if (savingRef.current) return false
    savingRef.current = true; setSaving(true); clearErrors()
    let committed = false
    try {
      const values = copyRecord(kind === 'edit' ? editBufRef.current : newRowRef.current)
      const checked = recordPayload(config, values)
      const vacancy = checked.payload.vacancy_rate
      if (vacancy != null && (typeof vacancy !== 'number' || !Number.isFinite(vacancy) || vacancy < 0 || vacancy > (usesVacancyRatio(config) ? 1 : 100))) {
        checked.errors.vacancy_rate = '空置率应在 0% 至 100% 之间'
      }
      if (Object.keys(checked.errors).length) {
        setFieldErrors(checked.errors)
        throw new Error(Object.values(checked.errors)[0])
      }
      let payload = checked.payload
      const original = copyRecord(editingOriginalRef.current)
      const insert = kind === 'add' || original._virtual === true
      if (insert && config.filterField && config.filterValue != null && !(config.filterField in payload)) payload[config.filterField] = config.filterValue
      if (config.beforeSave) payload = config.beforeSave(payload, dicts)
      if (!insert && config.table === 'lease_transactions') payload = leaseRevisionPatch(payload)
      if (!insert && config.table === 'buildings') {
        const aliasColumn = config.cols.find(col => col.key === 'former_names')
        if (aliasColumn && !recordIsDirty({ ...config, cols: [aliasColumn] }, original, values)) delete payload.former_names
      }
      let targetId = kind === 'edit' ? gridRowKey(config, original) : 'unknown'
      let resultRow = { ...values, ...payload }
      const identityCols = config.cols.filter(col => col.key === 'name' || col.key === 'former_names')
      const otherCols = config.cols.filter(col => col.key !== 'name' && col.key !== 'former_names')
      const buildingEdit = !insert && config.table === 'buildings'
      const otherFieldsChanged = buildingEdit && recordIsDirty({ ...config, cols: otherCols }, original, values)
      const identityChanged = buildingEdit && recordIsDirty({ ...config, cols: identityCols }, original, values)
      if (identityChanged && otherFieldsChanged) throw new Error('更名请单独保存名称和曾用名；其他修改仍保留在编辑框中，请分开操作')
      const archive = await prepare?.()
      if (buildingEdit && !otherFieldsChanged) {
        if (!original.id || !original.name) throw new Error('缺少楼宇身份信息，请刷新后重试')
        const { data, error } = await supabase.rpc('admin_rename_building', {
          p_id: original.id,
          p_expected_name: original.name,
          p_expected_former_names: original.former_names ?? null,
          p_new_name: values.name,
          p_former_names: payload.former_names ?? null,
        })
        if (error) throw error
        if (!data?.length) throw new Error('未保存：未找到楼宇或当前无更名权限，请核对后重试')
        resultRow = data[0]; targetId = gridRowKey(config, resultRow); committed = true
      } else if (!insert && config.table === 'lease_transactions') {
        const { data, error } = await supabase.rpc('revise_lease_transaction_v1', {
          p_source_id: original.id, p_expected_updated_at: original.updated_at,
          p_patch: payload, p_request_id: crypto.randomUUID(),
        })
        if (error || !data?.id) throw new Error('成交修改未保存，请刷新后核对最新记录')
        resultRow = data
        targetId = gridRowKey(config, data)
        committed = true
      } else if (kind === 'add' && config.customSaveAdd) {
        const result = await config.customSaveAdd(payload, dicts)
        if (!result.success) throw new Error(result.message)
        targetId = result.targetId ?? targetId
        committed = true
      } else {
        let query
        if (insert) {
          delete payload.id
          query = supabase.from(config.table).insert(payload)
        } else {
          query = supabase.from(config.table).update(payload)
          // Names are import lookup keys, not stable identities for an edit.
          const keys = original.id != null ? ['id'] : config.uploadMatchKeys?.length ? config.uploadMatchKeys : original.user_id != null ? ['user_id'] : ['building_id']
          for (const key of keys) {
            if (original[key] == null || original[key] === '') throw new Error('缺少记录定位信息，请刷新后重试')
            query = query.eq(key, original[key])
          }
          if (config.table === 'buildings') {
            if (original.name != null) query = query.eq('name', original.name)
            if (original.former_names === null) query = query.is('former_names', null)
            else if (original.former_names !== undefined) query = query.eq('former_names', JSON.stringify(original.former_names))
          }
          // One conditional update leaves the lock and its audit metadata intact, even on failure.
          if (config.table === 'building_metrics' && original.is_locked != null) {
            if (original.is_locked && (original.id == null || original.updated_at == null)) throw new Error('无法核对锁定版本，请刷新后重试')
            query = query.eq('is_locked', original.is_locked)
          }
          // Use an existing version column only; no schema or permission changes.
          if (original.updated_at != null) query = query.eq('updated_at', original.updated_at)
        }
        const { data, error } = await query.select()
        if (error) throw error
        if (!data?.length) throw new Error('未保存：记录已变更或当前无写入权限，请核对后重试')
        committed = true
        resultRow = data[0]
        targetId = gridRowKey(config, resultRow)
      }
      invalidateLedgerCache(config.table)
      try { await archive?.() }
      catch { showToast('记录已保存，草稿状态尚未同步，请稍后核对。', false) }
      // A confirmed write is never retried because audit/readback failed.
      try {
        const session = await getSession()
        const changes: Record<string, { from: unknown; to: unknown }> = {}
        for (const [key, value] of Object.entries(payload)) {
          if (insert || JSON.stringify(original[key] ?? null) !== JSON.stringify(value ?? null)) changes[key] = { from: insert ? null : original[key] ?? null, to: value }
        }
        logAction(session?.user?.email ?? session?.user?.id ?? 'admin', 'ADMIN_DATA_OPERATION', {
          operation: insert ? 'INSERT' : 'UPDATE', table: config.table, table_label: config.label,
          ...(!insert && original.is_locked && editReason.current ? { reason: editReason.current } : {}),
          target_id: targetId, context: buildRowContext(resultRow, config.cols, dicts), changes, col_labels: colLabels(config.cols),
        })
      } catch { showToast('已保存，操作记录同步失败，请联系管理员核对', false) }
      setEditingId(null); setAdding(false); addingRef.current = false
      setEditBuf({}); setNewRow({}); editingOriginalRef.current = {}
      showToast(insert ? '新增成功' : '保存成功')
      await refreshAfterWrite()
      return true
    } catch (error) {
      if (committed) return true
      const message = businessError(error, '保存未完成，请核对填写内容后重试')
      const field = errorField(error)
      if (field && config.cols.some(col => col.key === field)) setFieldErrors({ [field]: message })
      setSaveError(message); showToast(`保存失败：${message}`, false)
      return false
    } finally {
      savingRef.current = false; setSaving(false)
    }
  }, [config, dicts, clearErrors, setEditBuf, setNewRow, showToast, refreshAfterWrite])
  const saveEdit = useCallback((prepare?: Prepare) => persist('edit', prepare), [persist])
  const saveAdd = useCallback((prepare?: Prepare) => persist('add', prepare), [persist])

  // ─── 删除 ───

  // The confirmation dialog supplies the exact row and, for a lease, its mandatory reason.
  const deleteRow = useCallback(async (id: string | number | undefined, rowData?: GridRecord, reason = '', operationId?: string) => {
    if (savingRef.current) return false
    savingRef.current = true; setSaving(true); setDeleteError('')
    try {
      const original = rowData ?? (id != null ? rows.find(row => row.id === id) : undefined)
      if (original?._virtual) throw new Error('未分配的楼宇无需删除')
      if (original?.id != null && id != null && original.id !== id) throw new Error('记录已变更，请刷新后核对')
      // Only known primary keys can authorize a delete. Excel lookup columns may not be unique.
      const key = config.table === 'building_current_data' ? 'building_id'
        : config.table === 'user_roles' ? 'user_id' : 'id'
      const resolvedId = original?.[key] ?? (key === 'id' ? id : undefined)
      if (resolvedId == null || String(resolvedId).trim() === '') throw new Error('缺少唯一编号，已停止删除，请刷新后重试')
      if (config.table === 'lease_transactions') {
        if (!reason.trim()) throw new Error('请填写作废原因')
        const { error } = await supabase.rpc('void_lease_transaction_v1', {
          p_id: resolvedId, p_reason: reason.trim(), p_request_id: operationId ?? crypto.randomUUID(),
        })
        if (error) throw new Error('作废失败，请刷新后核对最新记录')
        showToast('成交已作废')
        invalidateLedgerCache(config.table)
        await refreshAfterWrite()
        return true
      }
      if (config.table === 'buildings') {
        const dependencies = [
          { table: 'building_metrics', label: '季度更新数据' },
          { table: 'building_current_data', label: '实时动态数据' },
          { table: 'building_assignments', label: '项目分配' },
          { table: 'quarterly_submissions', label: '季度填报' },
          { table: 'building_display_overrides', label: '显示覆盖' },
          { table: 'building_brochure_data', label: '楼书数据' },
        ]
        const counts = await Promise.all(dependencies.map(async ({ table, label }) => {
          try {
            const { count, error } = await supabase.from(table)
              .select('building_id', { count: 'exact', head: true }).eq('building_id', resolvedId)
            if (error || count == null || !Number.isInteger(count) || count < 0) throw new Error()
            return count > 0 ? `${label}（${count} 条）` : ''
          } catch {
            throw new Error(`无法核对${label}的关联记录，已停止删除，请稍后重试`)
          }
        }))
        if (counts.some(Boolean)) throw new Error(`该楼宇仍有关联记录，无法删除。请核对${counts.filter(Boolean).join('、')}`)
      }

      let query = supabase.from(config.table).delete().eq(key, resolvedId)
      if (original?.updated_at != null) query = query.eq('updated_at', original.updated_at)
      const { data, error } = await query.select()
      if (error) throw error
      if (data?.length !== 1) throw new Error('未删除，记录已变更或权限不足，请刷新后核对')
      showToast('已删除')
      invalidateLedgerCache(config.table)
      try {
        const session = await getSession()
        const deleted = original ?? data[0]
        const changes = Object.fromEntries(Object.entries(deleted)
          .filter(([column, value]) => column !== key && value != null && value !== '')
          .map(([column, value]) => [column, { from: value, to: null }]))
        logAction(session?.user?.email ?? session?.user?.id ?? 'admin', 'ADMIN_DATA_OPERATION', {
          operation: 'DELETE', table: config.table, table_label: config.label,
          target_id: resolvedId, context: buildRowContext(deleted, config.cols, dicts),
          changes, col_labels: colLabels(config.cols),
        })
      } catch { showToast('已删除，操作记录同步失败，请联系管理员核对', false) }
      await refreshAfterWrite()
      return true
    } catch (error) {
      const message = businessError(error, '删除未完成，请刷新后重试')
      setDeleteError(message)
      showToast(message, false)
      return false
    } finally {
      savingRef.current = false; setSaving(false)
    }
  }, [rows, config, dicts, showToast, refreshAfterWrite])

  // ─── 特殊操作 ───

  const handleSpecialAction = useCallback(async (action: SpecialAction, row: GridRecord) => {
    const key = `${action.key}-${row.id}`
    setActionLoading(key)
    try {
      await action.handler(row, { fetchRows, showToast, dicts })
    } catch (e) {
      showToast(businessError(e, '操作未完成，请稍后重试'), false)
    }
    setActionLoading(null)
  }, [fetchRows, showToast, dicts])

  return {
    editingId, editBuf, setEditBuf,
    adding, newRow, setNewRow,
    saving, savingRef, actionLoading, saveError, fieldErrors, refreshFailed, isDirty, editingOriginalRef,
    startEdit, cancelEdit, saveEdit,
    startAdd, cancelAdd, saveAdd,
    deleteRow, deleteError, setDeleteError, refreshAfterWrite, handleSpecialAction, forceSyncBuf,
    getDraft: () => (addingRef.current || Object.keys(editingOriginalRef.current).length) ? {
      dirty: isDirty(),
      kind: addingRef.current ? 'add' as const : 'edit' as const,
      original: copyRecord(editingOriginalRef.current), values: copyRecord(addingRef.current ? newRowRef.current : editBufRef.current),
    } : null,
  }
}
