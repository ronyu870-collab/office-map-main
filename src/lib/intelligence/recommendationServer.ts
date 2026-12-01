import type { SupabaseClient } from '@supabase/supabase-js';

import {
  toFiniteNumber,
  type RecommendationBuildingSource,
} from './recommendationEngine';
import { IntelligenceAIError, recommendationVocabulary } from './serverContext';
import type { RequirementVocabulary } from './requirementResolver';

import { createHash } from 'node:crypto';
import { readPagedRows } from '@/src/utils/readPagedRows';
import { quarterSchema, type Quarter } from './query/contracts';
import type { DataAuthority } from './query/serverAuthority';
import { numericFields } from './query/registry';

type ActiveBuilding = { id: string; name: string | null; grade: string | null; submarket: string | null };
type MetricRow = { id: number; building_id: string; record_year: number; record_quarter: number;
  is_locked: boolean; is_draft: boolean | null; [key: string]: unknown };
type Catalog = { buildings: ActiveBuilding[]; vocabulary: RequirementVocabulary };
const PAGE_SIZE = 500;
const MAX_ROWS = 20_000;

async function readComplete<T extends { id: string | number }>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>,
  signal: AbortSignal,
): Promise<T[]> {
  let expected: number | null = null;
  const ids = new Set<string | number>();
  const rows = await readPagedRows<T>(async (from, to) => {
    signal.throwIfAborted();
    if (from === expected) return { data: [], error: null };
    const page = await read(from, to);
    signal.throwIfAborted();
    if (page.error) throw page.error;
    if (page.count === null || !page.data || from + page.data.length > page.count
      || expected !== null && page.count !== expected)
      throw new IntelligenceAIError('楼宇数据读取不完整，请重试。', 503);
    if (page.count > MAX_ROWS)
      throw new IntelligenceAIError('楼宇数据超过安全读取上限，请缩小授权范围。', 422);
    expected = page.count;
    for (const row of page.data) {
      if (!row.id || ids.has(row.id)) throw new IntelligenceAIError('楼宇数据在读取期间发生变化，请重试。', 503);
      ids.add(row.id);
    }
    return page;
  }, PAGE_SIZE, 101);
  if (rows.length !== expected) throw new IntelligenceAIError('楼宇数据读取不完整，请重试。', 503);
  return rows;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}

export async function loadRecommendationCatalog(client: SupabaseClient, authority: DataAuthority, signal: AbortSignal,
  selectedIds?: readonly string[]): Promise<Catalog> {
  const allowedIds = selectedIds?.filter(id => authority.allBuildings || authority.buildingIds.includes(id)) ?? authority.buildingIds;
  if (selectedIds && allowedIds.length !== selectedIds.length) throw new Error('QUERY_DENIED');
  if ((!authority.allSubmarkets && !authority.submarkets.length) || (!authority.allBuildings && !allowedIds.length))
    return { buildings: [], vocabulary: recommendationVocabulary([]) };
  const buildings = await readComplete<ActiveBuilding>((from, to) => {
    let query = client.from('buildings').select('id,name,grade,submarket', { count: 'exact' })
      .eq('is_active', true).eq('tracking_scope', 'tracked').is('merged_into_id', null);
    if (selectedIds || !authority.allBuildings) query = query.in('id', allowedIds);
    if (!authority.allSubmarkets) query = query.in('submarket', authority.submarkets);
    return query.order('id').range(from, to).abortSignal(signal);
  }, signal);
  if (buildings.some(row => !authority.allBuildings && !authority.buildingIds.includes(row.id)
    || !authority.allSubmarkets && !authority.submarkets.includes(row.submarket ?? ''))
    || selectedIds && (selectedIds.length !== buildings.length || buildings.some(row => !selectedIds.includes(row.id)))) throw new Error('QUERY_DENIED');
  return { buildings, vocabulary: recommendationVocabulary(buildings.map(row => ({ ...row, district: null }))) };
}

function formalMetrics(client: SupabaseClient, ids: string[], fields: string) {
  return client.from('building_metrics').select(fields, { count: 'exact' }).in('building_id', ids)
    .eq('is_locked', true).not('is_draft', 'is', true);
}

export async function loadLatestRecommendationPeriod(client: SupabaseClient, buildings: ActiveBuilding[], signal: AbortSignal) {
  let period: Quarter | null = null;
  for (let offset = 0; offset < buildings.length; offset += 100) {
    const ids = buildings.slice(offset, offset + 100).map(row => row.id);
    const { data, error } = await formalMetrics(client, ids, 'record_year,record_quarter')
      .gte('record_year', 1900).lte('record_year', 2200).gte('record_quarter', 1).lte('record_quarter', 4)
      .order('record_year', { ascending: false }).order('record_quarter', { ascending: false }).order('id')
      .limit(1).abortSignal(signal).maybeSingle();
    signal.throwIfAborted();
    if (error) throw error;
    const row = data as { record_year: number; record_quarter: number } | null;
    if (!row) continue;
    const next = quarterSchema.parse({ year: row.record_year, quarter: row.record_quarter });
    if (!period || next.year * 4 + next.quarter > period.year * 4 + period.quarter) period = next;
  }
  return period;
}

export function recommendationPeriodLabel(period: Quarter | null) {
  return period ? `${period.year} Q${period.quarter}` : null;
}

export async function loadRecommendationEvidence(client: SupabaseClient, buildings: ActiveBuilding[],
  period: Quarter | null, authority: DataAuthority, signal: AbortSignal) {
  const fields = authority.grants.includes('query:quarter')
    ? (['netEffectiveRent', 'totalArea', 'vacantArea'] as const).filter(field => authority.fields.includes(field)) : [];
  const metrics: MetricRow[] = [];
  if (!period || !fields.length) return { metrics, fields };
  const projection = ['id', 'building_id', 'record_year', 'record_quarter', 'is_locked', 'is_draft', 'updated_at', 'locked_at',
    ...fields.map(field => numericFields[field].column)];
  for (let offset = 0; offset < buildings.length; offset += 100) {
    const ids = buildings.slice(offset, offset + 100).map(row => row.id);
    const metricRows = await readComplete<MetricRow>((from, to) => formalMetrics(client, ids, projection.join(','))
      .eq('record_year', period.year).eq('record_quarter', period.quarter).order('id')
      .range(from, to).abortSignal(signal).then(({ data, ...rest }) => ({ ...rest, data: data as MetricRow[] | null })), signal);
    if (metricRows.some(row => !ids.includes(row.building_id) || row.is_locked !== true || row.is_draft === true
      || row.record_year !== period.year || row.record_quarter !== period.quarter)) throw new Error('QUERY_DENIED');
    metrics.push(...metricRows.map(row => ({
      id: row.id, building_id: row.building_id, record_year: row.record_year, record_quarter: row.record_quarter,
      is_locked: row.is_locked, is_draft: row.is_draft, updated_at: row.updated_at, locked_at: row.locked_at,
      ...Object.fromEntries(fields.map(field => [numericFields[field].column, row[numericFields[field].column]])),
    })));
  }
  if (new Set(metrics.map(row => row.building_id)).size !== metrics.length)
    throw new IntelligenceAIError('正式季度存在重复指标记录，请核验后重试。', 409);
  return { metrics, fields };
}

export async function recheckRecommendationEvidence(client: SupabaseClient, buildings: ActiveBuilding[], period: Quarter | null,
  authority: DataAuthority, evidence: Awaited<ReturnType<typeof loadRecommendationEvidence>>, signal: AbortSignal) {
  const current = await loadRecommendationEvidence(client, buildings, period, authority, signal);
  if (JSON.stringify(current.metrics) !== JSON.stringify(evidence.metrics))
    throw new IntelligenceAIError('推荐所用正式季度记录已变化，请重新生成选址结果。', 409);
}

export function recommendationCandidateDigest(candidate: RecommendationBuildingSource,
  evidence: Awaited<ReturnType<typeof loadRecommendationEvidence>>) {
  return createHash('sha256').update(JSON.stringify([candidate,
    evidence.metrics.find(row => row.building_id === candidate.id) ?? null,
  ])).digest('hex');
}

export function buildRecommendationUniverse(
  buildings: ActiveBuilding[],
  evidence: Awaited<ReturnType<typeof loadRecommendationEvidence>>,
): RecommendationBuildingSource[] {
  const latestMetrics = new Map<string, Record<string, unknown>>();
  for (const row of evidence.metrics) {
    const record = row as Record<string, unknown>;
    const buildingId = text(record.building_id);
    if (buildingId && !latestMetrics.has(buildingId)) latestMetrics.set(buildingId, record);
  }

  const { fields } = evidence;
  return buildings.flatMap(row => {
    if (!row.id) return [];
    const metric = latestMetrics.get(row.id) ?? null;
    const year = toFiniteNumber(metric?.record_year);
    const quarter = toFiniteNumber(metric?.record_quarter);
    const area = toFiniteNumber(metric?.total_area);
    const vacant = toFiniteNumber(metric?.vacant_area);
    const vacancy = area !== null && area > 0 && vacant !== null && vacant >= 0 && vacant <= area ? vacant / area : null;

    return [{
      id: row.id,
      name: row.name?.trim() || '未命名楼宇',
      grade: row.grade?.trim() || '',
      district: '',
      submarket: row.submarket?.trim() || '',
      metricPeriod: year !== null && quarter !== null ? `${year} Q${quarter}` : null,
      metrics: {
        ...(fields.includes('netEffectiveRent') ? { netEffectiveRentMonthly: toFiniteNumber(metric?.net_effective_rent) } : {}),
        ...(fields.includes('totalArea') ? { totalArea: area } : {}),
        ...(fields.includes('totalArea') && fields.includes('vacantArea') ? { vacancyRate: vacancy } : {}),
      },
      brochure: null,
    } satisfies RecommendationBuildingSource];
  });
}
