import type { SupabaseClient } from '@supabase/supabase-js';
import { quarterKey, quarterLabel } from '@/src/app/map/model/quarterlyFacts';
import { mapOptionalNumber } from '@/src/app/map/model/vacancyMetrics';

export async function readQuarterlyReference(client: SupabaseClient, id: string, signal: AbortSignal) {
  const { data, error } = await client.rpc('stacking_plan_quarterly_reference_v1', {
    p_building_id: id,
  }).abortSignal(signal);
  const period = data ? quarterKey(data) : null;
  const numeric = (value: unknown) => {
    const number = mapOptionalNumber(value);
    return Number.isFinite(number) ? number : null;
  };
  return {
    quarterly_reference_unavailable: Boolean(error),
    quarterly_reference: data && period !== null ? {
      quarter: quarterLabel(period),
      vacant_area: numeric(data.vacant_area),
      vacancy_rate: numeric(data.vacancy_rate),
    } : null,
  };
}

const READ_PAGE = 500;
const chunks = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 100) },
  (_, index) => ids.slice(index * 100, (index + 1) * 100));

async function readRows(
  readPage: (start: number, end: number) => PromiseLike<{
    data: Record<string, unknown>[] | null; error: unknown;
  }>,
) {
  const rows: Record<string, unknown>[] = [];
  for (let start = 0; ; start += READ_PAGE) {
    const { data, error } = await readPage(start, start + READ_PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < READ_PAGE) return rows;
  }
}

/** Shared read projection. Check effective read access before querying and again before delivery. */
export async function readStackingSnapshot(client: SupabaseClient, id: string, signal: AbortSignal) {
  const [towerResult, sourceResult] = await Promise.all([
    client.from('stacking_plan_towers').select('id,building_id,code,display_name').eq('building_id', id).order('code').abortSignal(signal),
    client.from('stacking_plan_sources').select('id,building_id,title,source_as_of,as_of_kind,review_state,source_note,evidence_storage_path,evidence_filename,evidence_mime,evidence_size_bytes,evidence_sha256,evidence_uploaded_at').eq('building_id', id).abortSignal(signal),
  ]);
  // Preview may run before the additive production evidence migration. Keep
  // existing source snapshots readable without claiming the original is archived.
  let sources = sourceResult.data ?? [];
  let sourceError = sourceResult.error;
  let evidenceStorageReady = true;
  if (sourceError?.code === '42703') {
    evidenceStorageReady = false;
    const legacy = await client.from('stacking_plan_sources')
      .select('id,building_id,title,source_as_of,as_of_kind,review_state,source_note').eq('building_id', id).abortSignal(signal);
    sourceError = legacy.error;
    sources = (legacy.data ?? []).map(item => ({
      ...item, evidence_storage_path: null, evidence_filename: null,
      evidence_mime: null, evidence_size_bytes: null, evidence_sha256: null,
      evidence_uploaded_at: null,
    }));
  }
  if (towerResult.error || sourceError) throw towerResult.error ?? sourceError;
  const towers = towerResult.data ?? [];
  const floors: Record<string, unknown>[] = [];
  const spaces: Record<string, unknown>[] = [];
  if (towers.length) {
    for (const ids of chunks(towers.map(t => t.id))) {
      floors.push(...await readRows((start, end) => client.from('stacking_plan_floors')
        .select('id,tower_id,floor_code,level_order,floor_area_sqm,zone,use_type,source_id')
        .in('tower_id', ids).order('level_order', { ascending: false }).order('id')
        .range(start, end).abortSignal(signal)));
    }
    for (const ids of chunks(floors.map(f => f.id as string))) {
      spaces.push(...await readRows((start, end) => client.from('stacking_plan_spaces')
        .select('id,floor_id,unit_code,occupancy_status,tenant_name,area_sqm,lease_steps,notes,verification_status,source_id,revision')
        .in('floor_id', ids).order('unit_code').order('id').range(start, end).abortSignal(signal)));
    }
  }
  return { towers, floors, spaces, sources, evidence_storage_ready: evidenceStorageReady, basis: 'source_snapshot_unverified' as const };
}
