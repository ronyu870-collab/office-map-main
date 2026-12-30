import { useEffect, useState } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import { useAdminOperator } from '@/src/app/admin/adminOperatorEmail'
import { usePermissionContext } from '@/src/lib/system-config/client'
import { evaluatePermission } from '@/src/lib/permissions'
import type { FieldProvenanceMap } from '@/src/lib/buildings/enrichment'
import { useAdminEditProtection } from '../AdminEditProtection'
import { authFetch } from '../adminRequest'
import { adminDestination, adminHref } from '../adminNavigation'

export const root = '/api/admin/buildings'
export const enrichmentRoot = '/api/admin/buildings/enrichment'
export const ledger = '/api/admin/knowledge-ledger'
export function ledgerHref(buildingId?: string) {
  const href = adminHref('buildings-materials', 'library')
  return buildingId ? href + '&' + new URLSearchParams({ building_id: buildingId }) : href
}
export function ledgerReadPath(buildingId?: string | null) {
  return buildingId ? ledger + '?' + new URLSearchParams({ building_id: buildingId }) : ledger
}
export const grades = { P: '超甲级', A: '甲级', B: '乙级', BP: '产业园' } as const
export type Building = {
  id: string; name: string; grade: keyof typeof grades; submarket: string; revision: string; assignment_version?: string
  project_type: 'stock' | 'entering' | 'future'; former_names: string[] | null; assignee: string | null
  quarterly_reporting_enabled?: boolean
  location_lng: number | null; location_lat: number | null; leasable_area: number | null; total_area: number | null
  latest_report_quarter?: string | null
  gfa_total?: number | null
  brochure_revision: string | null; address: string | null; city: string | null
  developer?: string | null; owner?: string | null; property_management?: string | null
  completion_year?: string | null; contact_phone?: string | null
  building_height?: number | null; building_floors?: number | null; standard_floor_area?: number | null
  clear_height?: number | null; elevator_passenger?: number | null; parking_total?: number | null
  hvac_system?: string | null; metro_access?: string | null; leed_certification?: string | null
  delivery_standard?: string | null
  photo_count?: number; material_count?: number; has_markdown?: boolean
  field_provenance?: FieldProvenanceMap | null
} & Record<string, string | number | boolean | string[] | FieldProvenanceMap | null | undefined>

export function hasValidCoords(b: Building): boolean {
  return Boolean(
    b.location_lng &&
    b.location_lat &&
    Math.abs(b.location_lng) <= 180 &&
    Math.abs(b.location_lat) <= 90 &&
    Math.abs(b.location_lng) >= 0.000001 &&
    Math.abs(b.location_lat) >= 0.000001,
  )
}

export function hasMissingArea(b: Building): boolean {
  return !(Number(b.leasable_area) > 0)
}

export function quarterlyAreaStatus(b: Building) {
  if (isQuarterlyExempt(b) || b.project_type === 'future' || b.project_type === 'entering') return null
  // An older directory response cannot distinguish an absent report from a null area.
  if (b.latest_report_quarter === undefined) return null
  if (b.latest_report_quarter === null) return '尚未填报'
  return Number(b.total_area) > 0 ? null : '季度面积待补'
}

export function submissionHref(b: Building) {
  const params = new URLSearchParams({ q: b.name })
  if (b.latest_report_quarter) params.set('quarter', b.latest_report_quarter)
  return adminDestination('submissions', 'overview') + '&' + params.toString()
}

export function isQuarterlyExempt(b: Building): boolean {
  return b.quarterly_reporting_enabled === false
}

export function isUnassignedReporting(b: Building): boolean {
  return b.quarterly_reporting_enabled !== false && !b.assignee?.trim()
}

export function matchesBuildingGap(b: Building, gap: string): boolean {
  if (gap === 'missing_coords') return !hasValidCoords(b)
  if (gap === 'missing_area') return hasMissingArea(b)
  if (gap === 'unassigned') return isUnassignedReporting(b)
  if (gap === 'exempt') return isQuarterlyExempt(b)
  return true
}

const areaFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })

export function formatArea(value: number | null | undefined): string {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return '—'
  return `${areaFormatter.format(num)} ㎡`
}
export type Directory = { buildings: Building[]; people: { id: string; name: string }[] }
export type Material = {
  id: string; revision: string; original_name: string; building_id: string; building_name: string; mime_type: string
  original_location: string; status: 'ready' | 'pending' | 'archived'; linked: boolean
  markdown_filename: string | null; ai_index_status: 'indexed' | 'indexing' | 'failed' | 'not_indexed'
  ai_index_source: 'markdown_direct' | 'offline_converted_markdown' | 'raw_document' | null
  ai_enabled: boolean; ai_visibility: string; ai_chunk_count: number; ai_last_synced_at: string | null; ai_last_error: string | null
}
export function useRead<T>(path: string | null) {
  const operator = useAdminOperator()
  const allowed = evaluatePermission(usePermissionContext(), 'manage') && !!operator
  return useSWR<T>(allowed && path ? [path, operator.userId, operator.sessionId] : null, () => authFetch(path!),
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false, revalidateOnMount: true })
}
// Invalidate both views, including an unmounted tab in the same login's cache.
export function useRefreshLedger() {
  const operator = useAdminOperator()
  const { mutate } = useSWRConfig()
  return async (buildingId: string) => {
    if (!operator) return
    await Promise.all([ledger, ledgerReadPath(buildingId)].map(path =>
      mutate([path, operator.userId, operator.sessionId], undefined, { revalidate: true })))
  }
}
export function useOperation() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: () => Promise<void>) {
    if (busy) return
    setError(''); setBusy(true)
    try { await action() }
    catch (e) { setError(e instanceof Error ? e.message : '操作未完成，请刷新核对') }
    finally { setBusy(false) }
  }
  return { busy, error, run }
}
export function useGuard(dirty: boolean, busy: boolean) {
  const { register } = useAdminEditProtection()
  useEffect(() => {
    if (!dirty && !busy) return
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', unload)
    const unregister = register(Symbol(), async () => !busy && window.confirm('放弃尚未保存的修改？'))
    return () => { unregister(); window.removeEventListener('beforeunload', unload) }
  }, [dirty, busy, register])
}
export function send(path: string, data: object, method = 'PATCH') {
  return authFetch(path, { method, body: data instanceof FormData ? data : JSON.stringify(data) })
}
export const bound = (item: Material) => ({ id: item.id, revision: item.revision })
