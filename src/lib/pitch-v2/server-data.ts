import 'server-only';
import type { AiEvidenceSource } from '@/src/lib/pitch/contracts/ai-evidence';
import { readAiPitchEvidence } from '@/src/features/colliers-ai/server/pitchEvidence';
import { TOOL_LABELS } from '@/src/features/colliers-ai/tool-labels';
import { cellTextWithUnit } from '@/src/lib/intelligence/query/presentation';
import { readAvailablePeriodGroups } from '@/src/lib/intelligence/query/availablePeriods';
import { executeQueryPlan } from '@/src/lib/intelligence/query/executePlan';
import { buildTrendResult } from '@/src/lib/intelligence/query/result';
import { readQuerySnapshots } from '@/src/lib/intelligence/query/snapshotReader';
import { hasMapCoordinates } from '@/src/lib/map-coordinates';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  canonicalBusinessSubmarket, latestFormalQuarter, loadDataAuthority, officeGrade, queryProject, queryTransactions,
  type BusinessQueryContext, type DataAuthority, type NumericField, type Quarter, type QueryPlan, type QueryResult, type VerifiedQueryIdentity,
} from '@/src/lib/business-core';
import { configuredKnowledgeEmbeddingProvider, searchHybridKnowledge } from '@/src/lib/shared-intelligence/knowledge';
import { digest } from '@/src/lib/pitch/data/store';
import { readAuthorizedPitchPhotos, type AuthorizedPitchPhoto } from './authorized-photos';
import { readNativeStacking } from './stacking-source';
import type { PitchLanguage } from './locale';
import { resolvePitchHandoff, type HandoffRequest, type ResolvedPitchHandoff } from './server-handoff';
import { confirmedDailyRent } from './cost-model';
import { MAX_PITCH_CANDIDATES, type OutlineBuildingCandidate, type PitchKnowledgeHighlight, type PitchMarketSnapshot } from './outline-types';

export type PitchBuildingQuery = {
  keyword?: string;
  submarkets?: string[];
  maxRentPerMonth?: number;
  minAreaSqm?: number;
  buildingIds?: string[];
  limit?: number;
  period?: string;
};
export type PitchBuilding = Omit<OutlineBuildingCandidate, 'matchStatus' | 'matchReason'> & {
  // Optional, same-building alternatives supplied by the authorized data port.
  photoAlternatives?: readonly { src: string; alt: string }[];
};

export type PitchEvidencePage = { title: string; caption: string; sections: { heading: string; body: string }[] };
export interface PitchDataPort {
  readAiReference(ref: AiEvidenceSource): Promise<PitchEvidencePage & { buildingIds: string[]; brief?: string }>;
  readTopic(topic: 'transactions' | 'floors', ids: string[]): Promise<PitchEvidencePage & { available: boolean }>;
  searchBuildings(query: PitchBuildingQuery): Promise<PitchBuilding[]>;
  readBuildingPhotos?(buildingIds: readonly string[]): Promise<AuthorizedPitchPhoto[]>;
  readStacking?(buildingId: string, language?: PitchLanguage): ReturnType<typeof readNativeStacking>;
  readHandoff?(input: HandoffRequest): Promise<ResolvedPitchHandoff>;
  getMarketTrends(submarkets: string[], period?: string): Promise<PitchMarketSnapshot | undefined>;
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
  former_names: unknown;
  location_lat: number | null;
  location_lng: number | null;
};
type Cells = QueryResult['table']['rows'][number]['cells'];
type Metric = 'rent' | 'vacancy';

const readQuarter = (key?: string): Quarter | undefined => key ? { year: Number(key.slice(0, 4)), quarter: Number(key.at(-1)) as Quarter['quarter'] } : undefined;
const label = ({ year, quarter }: Quarter) => `${year}-Q${quarter}`;
const cellNumber = (cell: Cells[string] | undefined) => cell?.kind === 'number' ? cell.value.numeric : null;
const cellText = (cell: Cells[string] | undefined) => cell?.kind === 'text' ? cell.value : undefined;
const nameKey = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\s·—–-]/g, '');
const optionalNumber = (value: unknown) => value != null && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0
  ? Number(value) : null;
const scopeFor = (buildingIds: string[]): QueryPlan['scope'] => ({ inventory: 'tracked', buildingIds });
const idsInBatches = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => ids.slice(i * 500, (i + 1) * 500));
const marketName = (market: string | null) => canonicalBusinessSubmarket(market ?? '') || '待核实';
const pitchMarketScope = (names: readonly string[] = []) =>
  [...new Set(names.map(marketName).filter(name => name !== '待核实'))];

export async function checkPitchAuthority({ client, actor, authority }: Omit<PitchDataContext, 'userClient'>, signal: AbortSignal) {
  const current = await loadDataAuthority(client, actor, signal, 'pitch');
  if (!current.grants.includes('query:catalog') || !current.grants.includes('export:internal') || current.permissionRevision !== authority.permissionRevision) throw new Error('QUERY_DENIED');
}

export function createPitchDataPort(context: PitchDataContext): PitchDataPort {
  const { client, actor, userClient, request: { signal }, authority } = context;
  const fields = (['netEffectiveRent', 'totalArea', 'vacantArea'] as const).filter(field =>
    authority.grants.includes('query:quarter') && authority.fields.includes(field));
  const allowedIds = authority.allBuildings ? undefined : new Set(authority.buildingIds);
  const allowedMarkets = authority.allSubmarkets ? undefined : new Set(authority.submarkets);
  let catalog: Promise<CatalogRow[]> | undefined;

  async function readCatalog(): Promise<CatalogRow[]> {
    const rows: CatalogRow[] = [];
    const pageSize = 500;
    for (let start = 0; ; start += pageSize) {
      signal.throwIfAborted();
      const { data, error } = await userClient.from('buildings').select('id,name,submarket,grade,completion_year,former_names,location_lat,location_lng')
        .in('city', ['北京', '北京市']).eq('is_active', true).eq('tracking_scope', 'tracked').is('merged_into_id', null)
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
    const { periods } = await readAvailablePeriodGroups(client, actor, authority, scopeFor(ids), groups, signal);
    return periods;
  };
  const readSnapshots = (plan: QueryPlan) => readQuerySnapshots(client, actor, authority, plan, signal);

  async function readQuotes(buildingIds: string[], period: Quarter) {
    signal.throwIfAborted();
    const { data, error } = await userClient.from('building_metrics').select('building_id,asking_rent,management_fee')
      .in('building_id', buildingIds).eq('record_year', period.year).eq('record_quarter', period.quarter)
      .eq('is_locked', true).not('is_draft', 'is', true).abortSignal(signal);
    signal.throwIfAborted();
    if (error) return new Map();
    // The submission workbook records monthly asks. Older map edits also accepted daily asks
    // in this column. Use a monthly quote only when a same-period submission confirms it.
    const submissions = await userClient.from('quarterly_submissions').select('building_id,asking_rent')
      .in('building_id', buildingIds).eq('record_year', period.year).eq('record_quarter', period.quarter)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).abortSignal(signal);
    const monthly = new Map<string, number | null>();
    for (const row of submissions.data ?? []) {
      if (!monthly.has(row.building_id)) monthly.set(row.building_id, optionalNumber(row.asking_rent));
    }
    const seen = new Set<string>();
    const quotes = new Map<string, { rentPerSqmDay: number | null; managementFee: number | null }>();
    for (const row of data ?? []) {
      if (seen.has(row.building_id)) {
        quotes.delete(row.building_id);
        continue;
      }
      seen.add(row.building_id);
      const rent = optionalNumber(row.asking_rent);
      quotes.set(row.building_id, { rentPerSqmDay: confirmedDailyRent(rent, monthly.get(row.building_id)), managementFee: optionalNumber(row.management_fee) });
    }
    return quotes;
  }

  async function searchBuildings(query: PitchBuildingQuery): Promise<PitchBuilding[]> {
    signal.throwIfAborted();
    const keyword = nameKey(query.keyword ?? '');
    const markets = new Set(pitchMarketScope(query.submarkets));
    if (query.submarkets?.length && !markets.size) return [];
    const requestedIds = query.buildingIds && new Set(query.buildingIds.map(id => id.toLowerCase()));
    const rows = (await getCatalog()).filter(row =>
      (!requestedIds || requestedIds.has(row.id)) &&
      (!markets.size || markets.has(marketName(row.submarket))) &&
      (!keyword || [row.name, row.submarket ?? '', ...(Array.isArray(row.former_names) ? row.former_names.filter((name): name is string => typeof name === 'string') : [])].some(name => nameKey(name).includes(keyword))));
    signal.throwIfAborted();
    if (!rows.length) return [];

    const batches = idsInBatches(rows.map(row => row.id));
    const periods = fields.length && !query.period ? await Promise.all(batches.map(async ids =>
      (await Promise.all(fields.map(field => findPeriods(ids, [[field]])))).flat())) : [];
    signal.throwIfAborted();
    const latest = fields.length ? readQuarter(query.period) ?? latestFormalQuarter(periods.flat()) : undefined;
    const quarterly = latest ? await Promise.all(batches.map(async ids => {
      const plan: QueryPlan = { operation: 'list', scope: scopeFor(ids), fields, period: latest };
      return executeQueryPlan(plan, await readSnapshots(plan));
    })) : [];
    const cellsByBuilding = new Map(quarterly.flatMap(result => result.table.rows.map(row => [row.entityId, row.cells] as const)));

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
        ...(hasMapCoordinates(row) && { lat: row.location_lat, lng: row.location_lng }),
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

  async function getMarketTrends(submarkets: string[], period?: string): Promise<PitchMarketSnapshot | undefined> {
    signal.throwIfAborted();
    const canRent = fields.includes('totalArea') && fields.includes('netEffectiveRent');
    const canVacancy = fields.includes('totalArea') && fields.includes('vacantArea');
    if (!canRent && !canVacancy) return;
    const targets = pitchMarketScope(submarkets).slice(0, 4);
    if (submarkets.length && !targets.length) return;
    const available = await getCatalog();
    signal.throwIfAborted();
    const groups = targets.length
      ? targets.map(name => ({ name, ids: available.filter(row => name === '北京' || marketName(row.submarket) === name).map(row => row.id) }))
      : [{ name: '北京', ids: available.map(row => row.id) }];
    const readings = await Promise.all(groups.flatMap(({ name, ids }) =>
      !ids.length ? [] : [
        ...(canRent ? [readTrend(name, ids, 'rent', period)] : []),
        ...(canVacancy ? [readTrend(name, ids, 'vacancy', period)] : []),
      ]));
    const series = readings.filter(item => item.values.length);
    if (!series.length) return;
    return {
      quarterLabel: series.map(item => item.categories.at(-1)!).sort().at(-1)!,
      series,
      headlineMetrics: series.map(item => ({
        label: item.name + (item.metric === 'rent' ? '净有效租金' : '空置率'),
        value: item.metric === 'rent'
          ? `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(item.values.at(-1)!)} 元/㎡/月`
          : new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(item.values.at(-1)!),
        detail: item.categories.at(-1)!,
      })),
      sourceNote: '高力国际北京写字楼正式季度统计，按当期有效样本面积加权。',
    };
  }

  async function readTrend(name: string, ids: string[], metric: Metric, period?: string) {
    const batches = idsInBatches(ids);
    const end = readQuarter(period) ?? latestFormalQuarter((await Promise.all(batches.map(batch =>
      findPeriods(batch, [['totalArea', metric === 'rent' ? 'netEffectiveRent' : 'vacantArea']])))).flat());
    signal.throwIfAborted();
    const categories: string[] = [], values: number[] = [];
    if (!end) return { name, metric, categories, values };
    const start: Quarter = end.quarter === 4
      ? { year: end.year, quarter: 1 } : { year: end.year - 1, quarter: (end.quarter + 1) as Quarter['quarter'] };
    const snapshots = await Promise.all(batches.map(batch => readSnapshots({
      operation: 'trend', metric, start, end, mode: 'per_period', scope: scopeFor(batch),
    })));
    // Combine the building facts before weighting. Averaging batch-level rates would skew the trend.
    const versions = digest(Buffer.from(JSON.stringify(snapshots.map(batch => batch[0].dataVersion))));
    const result = buildTrendResult(snapshots[0].map((snapshot, index) => {
      const rows = snapshots.flatMap(batch => batch[index].rows);
      return { ...snapshot, rows, expectedCount: rows.length, dataVersion: versions };
    }), metric, 'per_period');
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

  function evidencePage(title: string, caption: string, table?: QueryResult['table'], fields?: string[]) {
    const columns = table?.columns.filter(col => !fields || fields.includes(col.key)) ?? [];
    const sections = table?.rows.slice(0, 4).flatMap(row => {
      const values = columns.flatMap(col => {
        const cell = row.cells[col.key];
        return cell && cell.kind !== 'unknown' ? [{ label: col.label, value: cellTextWithUnit({ ...cell, sourceIds: [...cell.sourceIds] }, col.unit) }] : [];
      });
      if (!values.length) return [];
      const [first, ...rest] = values;
      return [{ heading: first.label + ' · ' + first.value,
        body: rest.map(item => item.label + ' ' + item.value).join('，') || caption }];
    }) ?? [];
    return { title, available: sections.length > 0, caption: table && table.rows.length > 4 ? caption + ' · 摘录前 4 项' : caption, sections: sections.length ? sections : [{ heading: '待补充依据', body: '当前范围没有可引用的已授权记录。' }] };
  }

  async function readAiReference(ref: AiEvidenceSource) {
    signal.throwIfAborted();
    const read = await readAiPitchEvidence({ client: context.client, identity: context.actor, signal }, ref);
    signal.throwIfAborted();
    const scope = read.result.parameters.scope;
    const scopedIds = scope && typeof scope === 'object' && 'buildingIds' in scope && Array.isArray(scope.buildingIds)
      ? scope.buildingIds.filter((id): id is string => typeof id === 'string') : [];
    const paramIds = Array.isArray(read.result.parameters.buildingIds)
      ? read.result.parameters.buildingIds.filter((id): id is string => typeof id === 'string') : [];
    const rankedIds = ['rank', 'list'].includes(read.result.operation) ? read.result.table.rows.map(row => row.entityId) : [];
    const catalogById = new Map((await getCatalog()).map(row => [row.id.toLowerCase(), row.id]));
    const buildingIds = [...new Set([...rankedIds, ...paramIds, ...scopedIds].map(id => catalogById.get(id.toLowerCase())).filter((id): id is string => Boolean(id)))]
      .slice(0, MAX_PITCH_CANDIDATES);
    const title = read.domain === 'lease'
      ? '对话中的成交参照'
      : TOOL_LABELS[read.tool] ? `对话依据 · ${TOOL_LABELS[read.tool]}` : '对话中的市场依据';
    return { ...evidencePage(title,
      ['Colliers AI', read.periodLabel].filter(Boolean).join(' · '), read.result.table), buildingIds, brief: read.conversationBrief };
  }

  async function readTopic(topic: 'transactions' | 'floors', ids: string[]) {
    const floors = topic === 'floors';
    const title = floors ? '楼层销控与单元状态' : '同楼成交参照';
    const to = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const today = new Date(to + 'T00:00:00Z');
    const from = new Date(Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), today.getUTCDate() + 1)).toISOString().slice(0, 10);
    const caption = floors ? '楼层销控来源快照，单元状态须向业主复核' : from + ' 至 ' + to + ' · 候选楼宇成交汇总';
    if (!ids.length) return evidencePage(title, caption);
    try {
      const delivery = floors ? await queryProject(context, { tool: 'query_stacking_plan', buildingIds: ids })
        : await queryTransactions(context, { source: 'combined', from, to, buildingIds: ids, groupBy: 'building', topN: 4 });
      if ('result' in delivery && delivery.evidence.accessPolicies.every(policy => policy.exportAllowedAtRead)) {
        return evidencePage(title, caption, delivery.result.table, floors
          ? ['building', 'tower', 'floor', 'unit', 'status', 'verification', 'sourceDate', 'review'] : undefined);
      }
    } catch (error) {
      if (!(error instanceof Error && error.message === 'QUERY_DENIED')) throw error;
    }
    return evidencePage(title, caption);
  }
  const visualContext = { client: context.client, identity: context.actor, signal };
  async function readHandoff(input: HandoffRequest): Promise<ResolvedPitchHandoff> {
    signal.throwIfAborted();
    const referral = await resolvePitchHandoff(visualContext, input);
    signal.throwIfAborted();
    const source = input.handoff?.source;
    if (source?.kind !== 'stacking-plan') return referral;
    const pages = (await readNativeStacking(visualContext, source.buildingId, source.selection, referral.language))
      .map((page, index) => ({ ...page, id: `handoff-reference-${index + 1}` }));
    const fingerprint = digest(Buffer.from(JSON.stringify([source, pages.map(page => page.stackingReference)])));
    return { ...referral, pages, fingerprint };
  }
  async function readStacking(buildingId: string, language?: PitchLanguage) {
    return readNativeStacking(visualContext, buildingId, {}, language);
  }
  return {
    searchBuildings, getMarketTrends, searchBrochureHighlights, readTopic, readAiReference, readHandoff, readStacking,
    async readBuildingPhotos(buildingIds) {
      const requested = new Set(buildingIds);
      const names = new Map((await getCatalog()).filter(row => requested.has(row.id)).map(row => [row.id, row.name]));
      const albums = await Promise.all([...names].map(pair => readAuthorizedPitchPhotos(client, new Map([pair]), signal, 2)));
      return albums.flat();
    },
  };
}
