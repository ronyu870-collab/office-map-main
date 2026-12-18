import 'server-only';
import type { AiEvidenceSource } from '@/src/lib/pitch-shared/contracts/ai-evidence';
import { readAiPitchEvidence } from '@/src/features/colliers-ai/server/pitchEvidence';
import { errorDetails } from '@/src/features/colliers-ai/server/errors';
import { TOOL_LABELS } from '@/src/features/colliers-ai/tool-labels';
import { readResearchReports } from '@/src/features/colliers-ai/server/tools/reports';
import { readKnowledgeTool, restoreKnowledgeCitations } from '@/src/features/colliers-ai/server/tools/knowledge';
import { brochureCell, brochureTopics, buildBrochureMatrix, canExportBrochureMatrix } from '@/src/features/colliers-ai/server/tools/brochureClauses';
import { researchEditions } from '@/src/config/quarterlyResearch';
import { recheckBusinessResults } from '@/src/lib/intelligence/business/research';
import { recheckLeaseResult } from '@/src/lib/intelligence/lease/research';
import { cellTextWithUnit } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import { readAvailablePeriodGroups } from '@/src/lib/business-core/queries/availablePeriods';
import { executeQueryPlan } from '@/src/lib/business-core/queries/executePlan';
import { buildTrendResult } from '@/src/lib/business-core/queries/result';
import { readQuerySnapshots } from '@/src/lib/business-core/queries/snapshotReader';
import { hasMapCoordinates } from '@/src/lib/map-coordinates';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  canonicalBusinessSubmarket, latestFormalQuarter, loadDataAuthority, officeGrade, queryProject, queryTransactions,
  type BusinessQueryContext, type DataAuthority, type NumericField, type Quarter, type QueryPlan, type QueryResult, type VerifiedQueryIdentity,
} from '@/src/lib/business-core';
import { digest } from '@/src/lib/pitch-shared/data/store';
import { readAuthorizedPitchPhotos, type AuthorizedPitchPhoto } from './authorized-photos';
import { readNativeStacking } from './stacking-source';
import type { PitchLanguage } from './locale';
import { resolvePitchHandoff, type HandoffRequest, type ResolvedPitchHandoff } from './server-handoff';
import { confirmedDailyRent } from './cost-model';
import { pitchProvenanceLabel, quarterlyPitchSource } from './provenance';
import { MAX_PITCH_CANDIDATES, type OutlineBuildingCandidate, type PitchKnowledgeHighlight, type PitchMarketSnapshot } from './outline-types';
import { pitchEvidenceReferenceSchema, pitchEvidenceRequestSchema, type PitchEvidenceReference, type PitchEvidenceRequest, type PitchEvidenceResult, type PitchRetrievedFact } from './evidence-contract';
import { createPitchEvidenceAudit } from './audit';
import { signPitchEvidence, verifyPitchEvidence } from './server-evidence-receipt';
import { cleanPitchText } from './intake';
import { publicPitchModelText } from './model-input';
import { pitchReferenceColumns, readPitchReference, type PitchReferenceReader } from './team-slides';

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
  readEvidence?(request: PitchEvidenceRequest): Promise<PitchEvidenceResult>;
  replayEvidence?(reference: PitchEvidenceReference): Promise<PitchRetrievedFact[]>;
  readReferences?: PitchReferenceReader;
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
        // pitch_query_snapshot_read only reads locked, published metric rows.
        ...(latest && [effectiveRent, totalArea, vacantArea].some(value => value !== null)
          ? { quarterLabel: label(latest), provenance: 'official_locked' as const }
          : { provenance: 'unverified' as const }),
      }];
    });
    const cap = Math.max(0, Math.min(query.limit ?? MAX_PITCH_CANDIDATES, MAX_PITCH_CANDIDATES));
    const gradeRank = (grade?: string) => grade === 'P' ? 3 : grade === 'A' ? 2 : grade === 'B' ? 1 : 0;
    const completeness = (row: PitchBuilding) =>
      Number(row.effectiveRent !== null) + Number(row.vacancyRate !== null) + Number(row.vacantArea !== null) + Number(row.totalArea !== null);
    const ranked = matches.sort((a, b) => {
      if (requestedIds) return [...requestedIds].indexOf(a.id) - [...requestedIds].indexOf(b.id);
      if (keyword) {
        const exact = Number(nameKey(b.name) === keyword) - Number(nameKey(a.name) === keyword);
        if (exact) return exact;
        return Number(b.effectiveRent !== null) - Number(a.effectiveRent !== null) || a.name.localeCompare(b.name, 'zh-CN');
      }
      return gradeRank(b.grade) - gradeRank(a.grade)
        || completeness(b) - completeness(a)
        || (b.totalArea ?? 0) - (a.totalArea ?? 0)
        || a.name.localeCompare(b.name, 'zh-CN');
    });
    const orderedMarkets = pitchMarketScope(query.submarkets);
    let ordered: PitchBuilding[];
    if (!requestedIds && !keyword && orderedMarkets.length > 1 && ranked.length > cap) {
      const picked: PitchBuilding[] = [];
      const seen = new Set<string>();
      const primaryQuota = Math.max(1, Math.ceil(cap / 2));
      const secondaryQuota = Math.max(1, Math.floor((cap - primaryQuota) / (orderedMarkets.length - 1)));
      for (const [index, market] of orderedMarkets.entries()) {
        const quota = index === 0 ? primaryQuota : secondaryQuota;
        let count = 0;
        for (const row of ranked) {
          if (count >= quota || picked.length >= cap) break;
          if (row.submarket !== market || seen.has(row.id)) continue;
          seen.add(row.id);
          picked.push(row);
          count++;
        }
      }
      for (const row of ranked) {
        if (picked.length >= cap) break;
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        picked.push(row);
      }
      ordered = picked;
    } else {
      ordered = ranked.slice(0, cap);
    }
    if (!ordered.length || !latest || !fields.includes('netEffectiveRent')) return ordered;
    const quotes = await readQuotes(ordered.map(row => row.id), latest);
    return ordered.map(row => {
      const quote = quotes.get(row.id);
      return quote && (quote.rentPerSqmDay !== null || quote.managementFee !== null)
        ? { ...row, ...quote, quarterLabel: label(latest), provenance: 'official_locked' } : row;
    });
  }

  async function getMarketTrends(submarkets: string[], period?: string): Promise<PitchMarketSnapshot | undefined> {
    signal.throwIfAborted();
    const canRent = fields.includes('totalArea') && fields.includes('netEffectiveRent');
    const canVacancy = fields.includes('totalArea') && fields.includes('vacantArea');
    if (!canRent && !canVacancy) return;
    const requested = pitchMarketScope(submarkets);
    if (submarkets.length && !requested.length) return;
    const citywide = authority.allBuildings && authority.allSubmarkets;
    // Weighted trends over a permission-constrained catalog are never citywide statistics.
    const targets = (requested.length ? requested : ['北京']).filter(name => citywide || name !== '北京').slice(0, 4);
    if (!targets.length) return;
    const available = await getCatalog();
    signal.throwIfAborted();
    const groups = targets.map(name => ({ name, ids: available.filter(row => name === '北京' || marketName(row.submarket) === name).map(row => row.id) }));
    const readings = await Promise.all(groups.flatMap(({ name, ids }) =>
      !ids.length ? [] : [
        ...(canRent ? [readTrend(name, ids, 'rent', period)] : []),
        ...(canVacancy ? [readTrend(name, ids, 'vacancy', period)] : []),
      ]));
    const series = readings.filter(item => item.values.length);
    if (!series.length) return;
    const quarterLabel = series.map(item => item.categories.at(-1)!).sort().at(-1)!;
    const provenance = 'official_locked' as const;
    const scope = citywide ? '按当期有效样本面积加权'
      : `${[...new Set(series.map(item => item.name))].join('、')}部分楼宇，按样本面积加权`;
    return {
      quarterLabel, provenance,
      series,
      headlineMetrics: series.map(item => ({
        label: item.name + (item.metric === 'rent' ? '净有效租金' : '空置率'),
        value: item.metric === 'rent'
          ? `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(item.values.at(-1)!)} 元/㎡/月`
          : new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(item.values.at(-1)!),
        detail: item.categories.at(-1)!,
      })),
      sourceNote: quarterlyPitchSource([{ quarterLabel, provenance }], undefined, 'market', scope).sourceNote!,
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
    const names = new Set(buildingNames);
    const requested = buildingIds && new Set(buildingIds);
    const ids = (await getCatalog()).filter(row => requested ? requested.has(row.id) : names.has(row.name))
      .map(row => row.id).slice(0, MAX_PITCH_CANDIDATES);
    if (!ids.length) return [];
    const result = await readEvidence({ tool: 'search_brochures', buildingIds: ids,
      query: publicPitchModelText(prompt, true).trim().slice(0, 180) || '交付标准与楼宇配置' });
    // Only data cleared for the writing model may enter these shared highlights.
    return result.facts.filter(fact => fact.modelAllowed).flatMap(fact => {
      const row = (buildingIds && ids.length === buildingIds.length)
        ? [...names].find(name => name === fact.subject) : fact.subject;
      return row ? [{ buildingName: row, title: fact.label, excerpt: fact.value, source: fact.source }] : [];
    });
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
    return { title, available: sections.length > 0, caption: table && table.rows.length > 4 ? caption + ' · 摘录前 4 项' : caption, sections };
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

  function transactionDates(from?: string, to?: string) {
    const end = to ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const today = new Date(end + 'T00:00:00Z');
    const start = from ?? new Date(Date.UTC(today.getUTCFullYear() - 1, today.getUTCMonth(), today.getUTCDate() + 1)).toISOString().slice(0, 10);
    return { from: start, to: end };
  }

  async function authorizedCatalogRows(ids: string[]) {
    const catalog = new Map((await getCatalog()).map(row => [row.id.toLowerCase(), row]));
    return [...new Set(ids.map(id => id.toLowerCase()))].map(id => {
      const row = catalog.get(id);
      if (!row) throw new Error('QUERY_DENIED');
      return row;
    });
  }

  async function topicDelivery(floors: boolean, ids: string[], dates: ReturnType<typeof transactionDates>) {
    const rows = await authorizedCatalogRows(ids);
    const buildingIds = rows.map(row => row.id);
    const delivery = floors ? await queryProject(context, { tool: 'query_stacking_plan', buildingIds })
      : await queryTransactions(context, { source: 'live', ...dates, buildingIds, groupBy: 'building', topN: 4 });
    if (!('result' in delivery) || !delivery.evidence.accessPolicies.length
      || !delivery.evidence.accessPolicies.every(policy => policy.exportAllowedAtRead)) throw new Error('QUERY_DENIED');
    if (floors) await recheckBusinessResults(client, actor, signal, [delivery.result], true);
    else await recheckLeaseResult(client, actor, signal, delivery.result, true);
    return delivery;
  }

  async function readTopic(topic: 'transactions' | 'floors', ids: string[]) {
    const floors = topic === 'floors';
    const title = floors ? '楼层销控与单元状态' : '同楼成交参照';
    const dates = transactionDates();
    const caption = floors ? '楼层销控来源快照，单元状态须向业主复核' : dates.from + ' 至 ' + dates.to + ' · 候选楼宇成交汇总';
    if (ids.length) {
      try {
        const { result } = await topicDelivery(floors, ids, dates);
        return evidencePage(title, caption, result.table, floors ? floorFields : undefined);
      } catch (error) {
        if (!(error instanceof Error && error.message === 'QUERY_DENIED')) throw error;
      }
    }
    return evidencePage(title, caption);
  }

  const floorFields = ['building', 'tower', 'floor', 'unit', 'status', 'verification', 'sourceDate', 'review'];
  const auditEvidence = createPitchEvidenceAudit(client, actor, authority);
  const legacyFactIds = new WeakMap<PitchRetrievedFact, string>();
  const formFact = (fact: Omit<PitchRetrievedFact, 'id'>, sourceIds: readonly string[] = [],
    legacySource?: string): PitchRetrievedFact | undefined => {
    const { label, value, source, subject, period, modelAllowed, provenance } = fact;
    const fields = [label, value, source, subject, period];
    const related = fields.filter(Boolean).join('\n');
    const clean = (value: string) => cleanPitchText(value, related).text.replace(/\s+/g, ' ').trim();
    if (!label || !value || !source || fields.some(text => {
      if (!text) return false;
      const cleaned = cleanPitchText(text, related);
      return cleaned.privateMaterial || cleaned.redactedContact || !cleaned.text;
    })) return;
    const safe = { label: clean(label).slice(0, 96), value: clean(value).slice(0, 380), source: clean(source).slice(0, 180),
      ...(subject && { subject: clean(subject).slice(0, 120) }), ...(period && { period: clean(period).slice(0, 48) }) };
    const result = { id: digest(Buffer.from(JSON.stringify([safe, sourceIds, ...provenance ? [provenance] : []]))), ...safe,
      ...(provenance && { provenance }), modelAllowed: modelAllowed && Object.values(safe).every(value => publicPitchModelText(value, true) === value) };
    // Recreate the earlier signature input from the same authorized data, with
    // only the old source label and no provenance field. Never return that label.
    if (legacySource) {
      const legacy = { ...safe, source: clean(legacySource).slice(0, 180) };
      legacyFactIds.set(result, digest(Buffer.from(JSON.stringify([legacy, sourceIds]))));
    }
    return result;
  };

  const factsIn = (result: QueryResult, label: string, policyRevisions: string[], period?: string, keys?: string[]) => result.table.rows.slice(0, 4).flatMap(row => {
    const columns = result.table.columns.filter(column => !keys || keys.includes(column.key));
    const subject = ['name', 'building', 'buildingName'].flatMap(key => cellText(row.cells[key]) ?? [])[0];
    const values = columns.flatMap(({ key, label, unit }) => {
      const cell = row.cells[key];
      return cell && cell.kind !== 'unknown' ? [label + ' ' + cellTextWithUnit({ ...cell, sourceIds: [...cell.sourceIds] }, unit)] : [];
    });
    if (!values.length) return [];
    return formFact({ label, value: values.join('，'), subject, period, source: label, modelAllowed: false },
      [...policyRevisions, ...columns.flatMap(({ key }) => [...row.cells[key]?.sourceIds ?? []])]) ?? [];
  });

  async function readEvidenceData(request: PitchEvidenceRequest): Promise<PitchEvidenceResult> {
    const ok = (facts: PitchRetrievedFact[], extra?: Pick<PitchEvidenceResult, 'buildings' | 'market'>): PitchEvidenceResult =>
      ({ status: facts.length || extra?.buildings?.length ? 'ok' : 'empty', facts, ...extra });
    switch (request.tool) {
      case 'search_buildings': {
        if (request.buildingIds) await authorizedCatalogRows(request.buildingIds);
        const buildings = await searchBuildings({ ...request, keyword: request.query });
        const facts = buildings.slice(0, 4).flatMap(row => ([
          ['effectiveRent', '净有效租金', row.effectiveRent, '元/㎡/月'], ['askingRent', '业主报价', row.rentPerSqmDay, '元/㎡/天'],
          ['managementFee', '物业费', row.managementFee, '元/㎡/月'], ['vacantArea', '季度空置面积', row.vacantArea, '㎡'],
          ['vacancyRate', '空置率', row.vacancyRate == null ? null : row.vacancyRate * 100, '%'], ['totalArea', '季度总面积', row.totalArea, '㎡'],
        ] as const).flatMap(([key, label, value, unit]) => value == null || request.metrics && !request.metrics.includes(key) ? [] : formFact({ label,
          value: `${Number(value.toFixed(4))}${unit === '%' ? '' : ' '}${unit}`, subject: row.name, period: row.quarterLabel,
          source: pitchProvenanceLabel(row.provenance ?? 'unverified'), provenance: row.provenance, modelAllowed: true },
        [row.id], '高力国际正式季度数据') ?? []));
        return ok(facts, { buildings });
      }
      case 'quarterly_market': {
        if (!authority.grants.includes('query:quarter')) throw new Error('QUERY_DENIED');
        const market = await getMarketTrends(request.submarkets ?? [], request.period);
        if (!market) return ok([]);
        const legacySource = authority.allBuildings && authority.allSubmarkets ? '高力国际北京写字楼正式季度统计'
          : `高力正式季度统计 · ${[...new Set(market.series?.map(series => series.name))].join('、')}部分楼宇，按获准样本面积加权。`;
        const facts = market.headlineMetrics.flatMap(fact => formFact({
          label: fact.label, value: fact.value, period: fact.detail, source: market.sourceNote, provenance: market.provenance, modelAllowed: true,
        }, [], legacySource) ?? []);
        return ok(facts, { market });
      }
      case 'same_building_transactions': {
        const dates = transactionDates(request.from, request.to);
        const { result, evidence } = await topicDelivery(false, request.buildingIds, dates);
        return ok(factsIn(result, '高力国际成交汇总', evidence.accessPolicies.map(policy => policy.permissionRevision), dates.from + ' 至 ' + dates.to));
      }
      case 'floor_availability': {
        const { result, evidence } = await topicDelivery(true, request.buildingIds, transactionDates());
        return ok(factsIn(result, '楼层销控来源快照', evidence.accessPolicies.map(policy => policy.permissionRevision), undefined, floorFields));
      }
      case 'search_brochures': {
        if (!authority.grants.includes('query:brochure')) throw new Error('QUERY_DENIED');
        const rows = await authorizedCatalogRows(request.buildingIds);
        if (rows.length > 4) return { status: 'denied', facts: [] };
        const matchedTopics = (Object.keys(brochureTopics) as (keyof typeof brochureTopics)[]).filter(key =>
          Object.values(brochureTopics[key].fields).some(pattern => pattern.test(request.query))).slice(0, 2);
        const topics = matchedTopics.length ? matchedTopics : ['delivery', 'height'] as const;
        const buildingIds = rows.map(row => row.id);
        const { evidence, knowledgeRevision } = rows.length === 1
          ? await readKnowledgeTool(context, 'search_knowledge_base', { buildingIds, query: request.query,
            extraQueries: topics.map(topic => brochureTopics[topic].query), limit: 8 })
          : await readKnowledgeTool(context, 'compare_brochure_clauses', { buildingIds, topics });
        const restored = await restoreKnowledgeCitations(context, evidence.evidence, knowledgeRevision);
        if (!restored.citations.length) return ok([]);
        if (!canExportBrochureMatrix(restored.liveEvidence, restored.citations, true, restored.unavailable)) throw new Error('QUERY_DENIED');
        const readings = rows.length === 1 ? [{ buildingName: rows[0].name,
          clauses: topics.map(topic => ({ topic, ...brochureCell(topic, restored.citations) })) }]
          : buildBrochureMatrix({ buildingIds, topics }, restored.citations, new Map(rows.map(row => [row.id, row.name]))).buildings;
        return ok(readings.flatMap(({ buildingName, clauses }) => clauses.flatMap(clause => {
          if (clause.status !== 'disclosed') return [];
          const sources = clause.sources.map(({ title, locator }) => [title, locator].filter(Boolean).join(' · '));
          const chunks = new Set(clause.sources.map(source => source.chunkId));
          const evidenceIds = restored.liveEvidence.filter(item => item.entityIds.some(id => chunks.has(id))).map(item => item.digest);
          return formFact({ label: brochureTopics[clause.topic].label, value: clause.summary, subject: buildingName ?? undefined,
            source: [...new Set(sources)].join('；'), modelAllowed: false }, [knowledgeRevision, ...evidenceIds]) ?? [];
        })));
      }
      case 'search_research': {
        // These publications include citywide comparisons. Limited catalog grants cannot acquire that scope via the report.
        if (request.reportType !== 'occupier' && (!authority.allBuildings || !authority.allSubmarkets)) throw new Error('QUERY_DENIED');
        const reportAuthority = await loadDataAuthority(client, actor, signal);
        if (!reportAuthority.grants.includes('export:internal') || request.reportType !== 'occupier'
          && (!reportAuthority.allBuildings || !reportAuthority.allSubmarkets)) throw new Error('QUERY_DENIED');
        const edition = request.period?.replace('-', '') ?? (request.reportType === 'quarterly' ? researchEditions[0] : undefined);
        const { result, evidence } = await readResearchReports(context, { query: request.query, reportType: request.reportType, edition });
        if (!evidence.accessPolicies.length || !evidence.accessPolicies.every(policy => policy.exportAllowedAtRead
          && policy.permissionRevision === reportAuthority.permissionRevision)) throw new Error('QUERY_DENIED');
        const rawRows = result.table.rows.flatMap(({ cells }) => {
          const label = cellText(cells.topic), rawValue = cellText(cells.finding), report = cellText(cells.report);
          if (!label || !rawValue || !report) return [];
          const value = rawValue
            .replace(/(?:按报告(?:区位图|示意图|地图)重绘[，,、；;]?\s*)?(?:地块位置(?:仅)?为示意[。.;；]?\s*)/g, '')
            .replace(/(?:、|^)未出售(?=、|$)/g, '')
            .replace(/^[、；;\s]+|[、；;\s]+$/g, '')
            .replace(/、{2,}/g, '、');
          if (!value) return [];
          const pages = [...new Set([...(cellText(cells.citation) ?? '').matchAll(/(?:^|[^A-Z])P0*(\d+)\/S\d+/g)]
            .map(([, page]) => page))];
          const title = cellText(cells.type) === '北京写字楼季度研究' ? '高力国际北京甲级写字楼市场概览' : report;
          const source = [title, pages.length ? `第 ${pages.join('、')} 页` : undefined].filter(Boolean).join(' · ');
          return [{ label, value, source, period: cellText(cells.edition), sourceIds: cells.finding.sourceIds }];
        });
        const districtTags = ['CBD', '国贸', '望京', '酒仙桥', '燕莎', '金融街', '中关村', '东二环', '丽泽', '亚奥', '通州', '运河', '亦庄', '大兴', '丰台', '石景山'];
        const requestedDistricts = districtTags.filter(tag => new RegExp(tag, 'i').test(request.query));
        const rankedRows = requestedDistricts.length ? (() => {
          const score = (row: typeof rawRows[number]) => {
            const hay = `${row.label} ${row.value}`;
            const isMapRoster = /代表项目|区位图|项目清单/.test(row.label);
            const isSubstantive = /供应|净吸纳|空置|租金|需求|趋势|成交|ESG|绿色|展望/i.test(hay);
            if (requestedDistricts.some(tag => new RegExp(tag, 'i').test(hay))) return isSubstantive ? 4 : isMapRoster ? 2 : 3;
            const otherDistrict = districtTags.some(tag => !requestedDistricts.includes(tag) && new RegExp(tag, 'i').test(row.label));
            if (otherDistrict) return -1;
            return isSubstantive ? 3 : /全市|北京|甲级|租户/i.test(hay) ? 2 : 1;
          };
          const filtered = rawRows.filter(row => score(row) >= 1).sort((a, b) => score(b) - score(a));
          return filtered.length ? filtered : rawRows;
        })() : rawRows;
        return ok(rankedRows.slice(0, 4).flatMap(row =>
          formFact({ label: row.label, value: row.value, source: row.source, period: row.period, modelAllowed: false },
            [reportAuthority.permissionRevision, ...row.sourceIds]) ?? []));
      }
    }
  }

  async function readEvidence(request: PitchEvidenceRequest): Promise<PitchEvidenceResult> {
    return auditEvidence(request.tool, async () => {
      const parsed = pitchEvidenceRequestSchema.safeParse(request);
      if (!parsed.success) return { status: 'denied', facts: [] };
      request = parsed.data;
      try {
        if (request.tool === 'same_building_transactions') request = { ...request, ...transactionDates(request.from, request.to) };
        if ('query' in request && request.query && publicPitchModelText(request.query, true) !== request.query) {
          return { status: 'denied', facts: [] };
        }
        await checkPitchAuthority(context, signal);
        if (allowedMarkets && 'submarkets' in request && pitchMarketScope(request.submarkets)
          .some(name => name !== '北京' && ![...allowedMarkets].some(allowed => marketName(allowed) === name))) {
          return { status: 'denied', facts: [] };
        }
        const result = await readEvidenceData(request);
        await checkPitchAuthority(context, signal);
        if (result.status !== 'ok' || !result.facts.length) return result;
        const version = digest(Buffer.from(JSON.stringify(result.facts.map(fact => fact.id))));
        return { ...result, reference: signPitchEvidence({ request, version, permissionRevision: authority.permissionRevision }, actor.actorId) };
      } catch (error) {
        signal.throwIfAborted();
        const { status } = errorDetails(error);
        return { status: status === 401 || status === 403 ? 'denied' : 'error', facts: [] };
      }
    }, request.tool === 'search_buildings' ? request.relaxed : undefined);
  }

  async function replayEvidence(reference: PitchEvidenceReference) {
    const parsed = pitchEvidenceReferenceSchema.parse(reference);
    verifyPitchEvidence(parsed, actor.actorId);
    if (parsed.permissionRevision !== authority.permissionRevision) throw new Error('PITCH_SOURCE_CHANGED');
    const result = await readEvidence(parsed.request);
    if (!result.reference) throw new Error('PITCH_SOURCE_CHANGED');
    if (result.reference.version !== parsed.version) {
      const legacyIds = result.facts.map(fact => legacyFactIds.get(fact));
      if (!legacyIds.every(Boolean) || digest(Buffer.from(JSON.stringify(legacyIds))) !== parsed.version)
        throw new Error('PITCH_SOURCE_CHANGED');
    }
    return result.facts;
  }
  const visualContext = { client: context.client, identity: context.actor, signal };
  async function readHandoff(input: HandoffRequest): Promise<ResolvedPitchHandoff> {
    signal.throwIfAborted();
    const referral = await resolvePitchHandoff(visualContext, input);
    signal.throwIfAborted();
    const source = input.handoff?.source;
    if (source?.kind === 'ai-evidence' && source.turnId) {
      const allowed = new Set((await getCatalog()).map(item => item.id.toLowerCase()));
      return { ...referral, buildingIds: referral.buildingIds.filter(id => allowed.has(id.toLowerCase())).slice(0, MAX_PITCH_CANDIDATES) };
    }
    if (source?.kind !== 'stacking-plan') return referral;
    const pages = (await readNativeStacking(visualContext, source.buildingId, source.selection, referral.language))
      .map((page, index) => ({ ...page, id: `handoff-reference-${index + 1}` }));
    const fingerprint = digest(Buffer.from(JSON.stringify([source, pages.map(page => page.stackingReference)])));
    return { ...referral, pages, fingerprint };
  }
  async function readStacking(buildingId: string, language?: PitchLanguage) {
    return readNativeStacking(visualContext, buildingId, {}, language);
  }
  const referenceCache = new Map<Parameters<PitchReferenceReader>[0], ReturnType<PitchReferenceReader>>();
  const readReferences: PitchReferenceReader = (scenario, operationSignal) => {
    // Query through the signed-in client. The team RLS policy resolves the organization
    // from the active session, and only the structural metadata is selected.
    const found = referenceCache.get(scenario);
    if (found) return found;
    const read = async () => {
      try {
        const referenceSignal = AbortSignal.any([signal, AbortSignal.timeout(2_000), ...(operationSignal ? [operationSignal] : [])]);
        const { data, error } = await userClient.from('pitch_v2_team_slides').select(pitchReferenceColumns)
          .eq('scenario', scenario).gte('reference_score', 85)
          .order('reference_score', { ascending: false }).order('created_at', { ascending: false }).order('id')
          .limit(60).abortSignal(referenceSignal);
        if (error) return [];
        return (data ?? []).flatMap(row => readPitchReference(row) ?? []);
      } catch {
        return [];
      }
    };
    const pending = read();
    referenceCache.set(scenario, pending);
    return pending;
  };
  return {
    searchBuildings, getMarketTrends, searchBrochureHighlights, readTopic, readAiReference, readHandoff, readStacking, readEvidence, replayEvidence, readReferences,
    async readBuildingPhotos(buildingIds) {
      const requested = new Set(buildingIds);
      const names = new Map((await getCatalog()).filter(row => requested.has(row.id)).map(row => [row.id, row.name]));
      const albums = await Promise.all([...names].map(pair => readAuthorizedPitchPhotos(client, new Map([pair]), signal, 2)));
      return albums.flat();
    },
  };
}
