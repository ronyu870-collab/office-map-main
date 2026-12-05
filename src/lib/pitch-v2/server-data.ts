import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  canonicalBusinessSubmarket, latestFormalQuarter, loadDataAuthority, officeGrade, queryLatestFormalPeriods, queryMarket,
  type BusinessQueryContext, type DataAuthority, type NumericField, type Quarter, type QueryPlan, type QueryResult, type VerifiedQueryIdentity,
} from '@/src/lib/business-core';
import { configuredKnowledgeEmbeddingProvider, searchHybridKnowledge } from '@/src/lib/shared-intelligence/knowledge';
import { MAX_PITCH_CANDIDATES, type OutlineBuildingCandidate, type PitchKnowledgeHighlight, type PitchMarketSnapshot } from './outline-types';

export type PitchBuildingQuery = {
  keyword?: string;
  submarkets?: string[];
  maxRentPerMonth?: number;
  minAreaSqm?: number;
  buildingIds?: string[];
  limit?: number;
};
export type PitchBuilding = Omit<OutlineBuildingCandidate, 'matchStatus' | 'matchReason'>;

export interface PitchDataPort {
  searchBuildings(query: PitchBuildingQuery): Promise<PitchBuilding[]>;
  getMarketTrends(submarkets: string[]): Promise<PitchMarketSnapshot | undefined>;
  searchBrochureHighlights(buildingNames: string[], prompt: string, buildingIds?: string[]): Promise<PitchKnowledgeHighlight[]>;
}

type PitchDataContext = BusinessQueryContext & {
  actor: VerifiedQueryIdentity;
  authority: DataAuthority;
  userClient: SupabaseClient;
};
type CatalogRow = {
  id: string;
  name: string;
  submarket: string | null;
  grade: string | null;
  completion_year: string | null;
  former_names: string[] | null;
};
type Cells = QueryResult['table']['rows'][number]['cells'];
type Metric = 'rent' | 'vacancy';

const label = ({ year, quarter }: Quarter) => `${year}-Q${quarter}`;
const cellNumber = (cell: Cells[string] | undefined) => cell?.kind === 'number' ? cell.value.numeric : null;
const cellText = (cell: Cells[string] | undefined) => cell?.kind === 'text' ? cell.value : undefined;
const nameKey = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s·—–-]/g, '');
const optionalNumber = (value: unknown) => value != null && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0
  ? Number(value) : null;
const scopeFor = (buildingIds: string[]): QueryPlan['scope'] => ({ inventory: 'tracked', buildingIds });
const idsInBatches = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => ids.slice(i * 500, (i + 1) * 500));
const marketName = (market: string | null) => canonicalBusinessSubmarket(market ?? '') || '待核实';

export async function checkPitchAuthority({ client, actor, authority }: Omit<PitchDataContext, 'userClient'>, signal: AbortSignal) {
  const current = await loadDataAuthority(client, actor, signal);
  if (!current.grants.includes('query:catalog') || current.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
}

export function createPitchDataPort(context: PitchDataContext): PitchDataPort {
  const { userClient, request: { signal }, authority } = context;
  const fields = (['netEffectiveRent', 'totalArea', 'vacantArea'] as const).filter(field =>
    authority.grants.includes('query:quarter') && authority.fields.includes(field));
  const allowedIds = authority.allBuildings ? undefined : new Set(authority.buildingIds);
  const allowedMarkets = authority.allSubmarkets ? undefined : new Set(authority.submarkets);
  let catalog: Promise<CatalogRow[]> | undefined;

  async function readCatalog(): Promise<CatalogRow[]> {
    const rows: CatalogRow[] = [];
    const pageSize = 500;
    for (let start = 0; ; start += pageSize) {
      const { data, error } = await userClient.from('buildings').select('id,name,submarket,grade,completion_year,former_names')
        .eq('city', '北京').eq('is_active', true).eq('tracking_scope', 'tracked').is('merged_into_id', null)
        .order('id').range(start, start + pageSize - 1).abortSignal(signal);
      if (error) throw new Error('QUERY_READ_UNAVAILABLE');
      rows.push(...(data ?? []).filter(row =>
        ['a', 'b'].includes(officeGrade(row.grade)) &&
        (!allowedIds || allowedIds.has(row.id)) &&
        (!allowedMarkets || !!row.submarket && allowedMarkets.has(row.submarket))));
      if (!data || data.length < pageSize) return rows;
    }
  }

  const getCatalog = () => catalog ??= readCatalog();
  const findPeriods = async (ids: string[], groups: NumericField[][]) => {
    const { availability } = await queryLatestFormalPeriods(context, scopeFor(ids), groups);
    return availability.periods;
  };

  async function readQuotes(buildingIds: string[], period: Quarter) {
    const { data, error } = await userClient.from('building_metrics').select('building_id,asking_rent,management_fee')
      .in('building_id', buildingIds).eq('record_year', period.year).eq('record_quarter', period.quarter)
      .eq('is_locked', true).not('is_draft', 'is', true).abortSignal(signal);
    if (error) return new Map();
    const seen = new Set<string>();
    const quotes = new Map<string, { rentPerSqmDay: number | null; managementFee: number | null }>();
    for (const row of data ?? []) {
      if (seen.has(row.building_id)) {
        quotes.delete(row.building_id);
        continue;
      }
      seen.add(row.building_id);
      const rent = optionalNumber(row.asking_rent);
      quotes.set(row.building_id, { rentPerSqmDay: rent && rent > 0 ? rent : null, managementFee: optionalNumber(row.management_fee) });
    }
    return quotes;
  }

  async function searchBuildings(query: PitchBuildingQuery): Promise<PitchBuilding[]> {
    const keyword = nameKey(query.keyword ?? '');
    const markets = new Set(query.submarkets?.map(marketName));
    const requestedIds = query.buildingIds && new Set(query.buildingIds.map(id => id.toLowerCase()));
    const rows = (await getCatalog()).filter(row =>
      (!requestedIds || requestedIds.has(row.id)) &&
      (!markets.size || markets.has(marketName(row.submarket))) &&
      (!keyword || [row.name, row.submarket ?? '', ...(row.former_names ?? [])].some(name => nameKey(name).includes(keyword))));
    if (!rows.length) return [];

    const batches = idsInBatches(rows.map(row => row.id));
    const periods = fields.length ? await Promise.all(batches.map(async ids =>
      (await Promise.all(fields.map(field => findPeriods(ids, [[field]])))).flat())) : [];
    const latest = latestFormalQuarter(periods.flat());
    const quarterly = latest ? await Promise.all(batches.map(ids => queryMarket(context, {
      operation: 'list', scope: scopeFor(ids), fields, period: latest,
    }))) : [];
    const cellsByBuilding = new Map(quarterly.flatMap(({ result }) => result.table.rows.map(row => [row.entityId, row.cells] as const)));

    const matches = rows.flatMap<PitchBuilding>(row => {
      const cells = cellsByBuilding.get(row.id);
      const effectiveRent = cellNumber(cells?.netEffectiveRent);
      const totalArea = cellNumber(cells?.totalArea);
      const vacantArea = cellNumber(cells?.vacantArea);
      const vacancyRate = cellNumber(cells?.vacancy);
      if (query.maxRentPerMonth !== undefined && (effectiveRent === null || effectiveRent > query.maxRentPerMonth)) return [];
      if (query.minAreaSqm !== undefined && (vacantArea === null || vacantArea < query.minAreaSqm)) return [];
      const year = /^\s*(\d{4})(?:\s*年|[-/]|\s*$)/.exec(String(row.completion_year ?? ''));
      return [{
        id: row.id, name: row.name, submarket: marketName(row.submarket), grade: row.grade || undefined,
        completionYear: year ? Number(year[1]) : null, effectiveRent, totalArea, vacantArea, vacancyRate,
        ...(latest && [effectiveRent, totalArea, vacantArea].some(value => value !== null) && { quarterLabel: label(latest) }),
      }];
    });
    const ordered = matches.sort((a, b) => {
      if (requestedIds) return [...requestedIds].indexOf(a.id) - [...requestedIds].indexOf(b.id);
      if (keyword) {
        const exact = Number(nameKey(b.name) === keyword) - Number(nameKey(a.name) === keyword);
        if (exact) return exact;
      }
      return Number(b.effectiveRent !== null) - Number(a.effectiveRent !== null) || a.name.localeCompare(b.name, 'zh-CN');
    }).slice(0, Math.max(0, Math.min(query.limit ?? MAX_PITCH_CANDIDATES, MAX_PITCH_CANDIDATES)));
    if (!ordered.length || !latest || !fields.includes('netEffectiveRent')) return ordered;
    const quotes = await readQuotes(ordered.map(row => row.id), latest);
    return ordered.map(row => {
      const quote = quotes.get(row.id);
      return quote ? { ...row, ...quote, quarterLabel: label(latest) } : row;
    });
  }

  async function getMarketTrends(submarkets: string[]): Promise<PitchMarketSnapshot | undefined> {
    const canRent = fields.includes('totalArea') && fields.includes('netEffectiveRent');
    const canVacancy = fields.includes('totalArea') && fields.includes('vacantArea');
    if (!canRent && !canVacancy) return;
    const available = await getCatalog();
    const targets = [...new Set(submarkets.map(marketName).filter(name => name !== '待核实'))].slice(0, 4);
    const groups = targets.length
      ? targets.map(name => ({ name, ids: available.filter(row => marketName(row.submarket) === name).map(row => row.id) }))
      : [{ name: '北京', ids: available.map(row => row.id) }];
    const readings = await Promise.all(groups.flatMap(({ name, ids }) =>
      !ids.length || ids.length > 500 ? [] : [
        ...(canRent ? [readTrend(name, ids, 'rent')] : []),
        ...(canVacancy ? [readTrend(name, ids, 'vacancy')] : []),
      ]));
    const series = readings.filter(item => item.values.length);
    if (!series.length) return;
    return {
      quarterLabel: series.map(item => item.categories.at(-1)!).sort().at(-1)!,
      series,
      headlineMetrics: series.map(item => ({
        label: item.name + (item.metric === 'rent' ? '净有效租金' : '空置率'),
        value: item.metric === 'rent' ? `${item.values.at(-1)} 元/㎡/月`
          : new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(item.values.at(-1)!),
        detail: item.categories.at(-1)!,
      })),
      sourceNote: '高力国际北京写字楼正式季度统计，按当期有效样本面积加权。',
    };
  }

  async function readTrend(name: string, ids: string[], metric: Metric) {
    const end = latestFormalQuarter(await findPeriods(ids, [['totalArea', metric === 'rent' ? 'netEffectiveRent' : 'vacantArea']]));
    const categories: string[] = [], values: number[] = [];
    if (!end) return { name, metric, categories, values };
    const start: Quarter = end.quarter === 4
      ? { year: end.year, quarter: 1 } : { year: end.year - 1, quarter: (end.quarter + 1) as Quarter['quarter'] };
    const { result } = await queryMarket(context, { operation: 'trend', metric, start, end, mode: 'per_period', scope: scopeFor(ids) });
    for (const { cells } of result.table.rows) {
      const period = cellText(cells.period);
      const value = cellNumber(cells.value);
      if (period && value !== null) {
        categories.push(period);
        values.push(value);
      }
    }
    return { name, metric, categories, values };
  }

  async function searchBrochureHighlights(buildingNames: string[], prompt: string, buildingIds?: string[]) {
    if (!authority.grants.includes('query:brochure') || !buildingNames.length) return [];
    try {
      const names = new Set(buildingNames);
      const requested = buildingIds && new Set(buildingIds);
      const ids = (await getCatalog()).filter(row => requested ? requested.has(row.id) : names.has(row.name)).map(row => row.id).slice(0, MAX_PITCH_CANDIDATES);
      if (!ids.length) return [];
      const query = prompt.trim().slice(0, 512) || '楼宇区位、交通、空间、配套及交付';
      const input = { query, filters: { buildingIds: ids }, limit: Math.min(24, ids.length * 3) };
      const knowledgeContext = { client: context.client, identity: context.actor, signal };
      const result = await searchHybridKnowledge(knowledgeContext, input, {
        embeddingProvider: configuredKnowledgeEmbeddingProvider(),
        queryClassification: 'internal',
      }).catch(() => searchHybridKnowledge(knowledgeContext, input));
      if (!result.allowed) return [];
      const allowed = new Set(ids);
      return result.citations.filter(item => allowed.has(item.buildingId)).map(item => ({
        buildingId: item.buildingId, buildingName: item.buildingName, title: item.title,
        excerpt: item.excerpt.trim().slice(0, 220),
        source: [item.title, item.pageNumber ? `第 ${item.pageNumber} 页` : item.sectionLabel].filter(Boolean).join(' · ').slice(0, 220),
      })).filter(item => item.excerpt);
    } catch {
      return [];
    }
  }

  return { searchBuildings, getMarketTrends, searchBrochureHighlights };
}
