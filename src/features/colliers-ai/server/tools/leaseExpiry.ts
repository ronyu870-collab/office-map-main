import { leaseExpiryReviewEnabled } from '@/src/config/runtimeModuleFlags';
import 'server-only';
import { safeExpirySummary } from './projection';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  accessPolicy, canonicalBusinessSubmarket, delivery, loadDataAuthority, queryLatestFormalPeriods, queryMarket,
  type BusinessQueryContext, type QueryDelivery,
} from '@/src/lib/business-core';
import type { LeaseExpiryCount, LeaseExpirySummary } from '../../client/types';
import type { ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import type { SourceRef } from '@/src/lib/business-core/queries/contracts';
import { Decimal } from '@/src/lib/business-core/queries/decimal';
import type { ResultCell, ResultTable } from '@/src/lib/business-core/queries/result';
import { chinaToday } from '@/src/lib/leaseExpiry/contracts';
import { hasHistoryHeaders, isHistoryReader } from '../historyReader';
import { readDigest, requireCatalog } from './project';
import { asNumber, exactValue, numberCell, textCell } from './quarterlyAnalysis';
import type { toolSchemas } from './schemas';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const date = z.iso.date();
const nullableText = z.string().nullable();
const resultSchema = z.object({
  allowed: z.literal(true), leaseRevision: hash, windowEnd: date,
  items: z.array(z.object({
    sourceKind: z.enum(['live', 'history']), sourceId: z.uuid(), fingerprint: hash,
    tenant: nullableText, building: nullableText, buildingId: z.uuid().nullable(), submarket: nullableText, industry: nullableText, area: nullableText,
    expiryStart: date, expiryEnd: date, sourceDate: date.nullable(), sourceFile: nullableText, sourceSheet: nullableText,
    sourceRow: z.number().int().positive().nullable(),
  })).max(51),
});
type Input = z.infer<typeof toolSchemas.query_lease_expiry_leads>;
type Lead = z.infer<typeof resultSchema>['items'][number];
const columns: ResultTable['columns'] = [
  { key: 'tenant', label: '租户', unit: null }, { key: 'building', label: '现址（成交记录）', unit: null },
  { key: 'submarket', label: '子市场', unit: null }, { key: 'industry', label: '行业', unit: null },
  { key: 'area', label: '成交面积', unit: 'm2' },
  { key: 'expiryStart', label: '估计最早到期', unit: null }, { key: 'expiryEnd', label: '估计最晚到期', unit: null },
];
const vacancyFields = ['totalArea', 'vacantArea'] as const;

async function alternativeInventory(context: BusinessQueryContext, leads: Lead[], buildingIds?: string[]) {
  const submarkets = [...new Set(leads.flatMap(({ submarket, area }) => submarket && Decimal.parse(area)?.compare(Decimal.zero()) === 1
    ? [canonicalBusinessSubmarket(submarket)] : []))];
  if (!submarkets.length) return;
  const scope = { inventory: 'tracked', submarkets, buildingIds } as const;
  try {
    const periods = await queryLatestFormalPeriods(context, scope, [[...vacancyFields]]);
    if (!periods.latestFormal || periods.availability.truncated) return;
    const read = await queryMarket(context, { operation: 'list', scope, period: periods.latestFormal, fields: [...vacancyFields],
      filter: { field: 'vacancyRate', operator: 'gte', value: '0' } });
    return { read, period: periods.latestFormal, periodEvidence: periods.evidence.evidence };
  } catch (error) {
    context.request.signal.throwIfAborted();
    if (error instanceof Error && ['QUERY_DENIED', 'QUERY_SCOPE_REQUIRES_BACKGROUND_JOB'].includes(error.message)) return;
    throw error;
  }
}

function alternativesFor(lead: Lead, inventory?: QueryDelivery) {
  const area = Decimal.parse(lead.area);
  if (!inventory || !area || area.compare(Decimal.zero()) <= 0 || !lead.submarket) return numberCell(null);
  const submarket = canonicalBusinessSubmarket(lead.submarket);
  const matches = inventory.result.table.rows.flatMap(({ entityId, cells }) => {
    if (entityId === lead.buildingId || cells.name.kind !== 'text' || cells.submarket?.kind !== 'text'
      || canonicalBusinessSubmarket(cells.submarket.value) !== submarket || cells.vacantArea.kind !== 'number'
      || cells.vacancy?.kind !== 'number' || exactValue(cells.vacantArea.value).compare(area) < 0) return [];
    return [{ name: cells.name.value, area: exactValue(cells.vacantArea.value),
      refs: [...cells.name.sourceIds, ...cells.submarket.sourceIds, ...cells.vacancy.sourceIds] }];
  }).sort((a, b) => a.area.compare(b.area) || a.name.localeCompare(b.name, 'zh-CN')).slice(0, 3);
  return matches.length
    ? textCell(matches.map(match => `${match.name}（空置 ${match.area.toNumber().toLocaleString('zh-CN', { maximumFractionDigits: 2 })} ㎡）`).join('、'),
      [...new Set(matches.flatMap(match => match.refs))])
    : textCell('暂无匹配的获权存量楼宇');
}

const areaThresholds = [500, 1000, 3000].map(value => Decimal.parse(value)!);
const areaLabels = ['<500㎡', '500–1,000㎡', '1,000–3,000㎡', '3,000㎡+'];

function countsBy<T>(items: T[], labelOf: (item: T) => string | undefined | null): LeaseExpiryCount[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const label = labelOf(item)?.trim();
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  // Suppress the dimension when subtraction from the total could reveal a small cell.
  const counted = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if ([...counts.values()].some(count => count < 3) || counted < items.length && items.length - counted < 3) return [];
  return [...counts].map(([label, count]) => ({ label, count }));
}

function byCount(a: LeaseExpiryCount, b: LeaseExpiryCount) {
  return b.count - a.count || a.label.localeCompare(b.label, 'zh-CN');
}

function expiryFollowUps(input: Input): LeaseExpirySummary['followUps'] {
  const submarkets = [...new Set(input.submarkets?.map(canonicalBusinessSubmarket).filter(Boolean))];
  const market = submarkets.length ? `目标片区为${submarkets.join('、')}。` : '请先让我补充目标片区。';
  const formatArea = (area: number) => area.toLocaleString('zh-CN', { maximumFractionDigits: 20 });
  const area = [
    input.minArea !== undefined && `不少于 ${formatArea(input.minArea)} ㎡`,
    input.maxArea !== undefined && `不超过 ${formatArea(input.maxArea)} ㎡`,
  ].filter(Boolean).join('、');
  const scope = `${market}到期窗口为未来 ${input.months ?? 6} 个月。${area ? `面积条件为${area}。` : ''}`;
  return [
    { label: '筛选备选空置', question: `请筛选获权的备选空置，列出可核实的面积、交付时间与数据期间。${scope}请省略租户和逐条线索。` },
    { label: '准备租期成本试算', question: `请准备匿名租期成本对比，列出需确认的租期、租金、物业费和免租期等输入。${scope}` },
    { label: '梳理跟进节奏', question: `请按预计到期月份和面积段给出匿名跟进节奏，仅列核实起租日、续租意向和备选楼宇的步骤。${scope}` },
  ];
}

function aggregateLeads(leads: Lead[], resultId: string, input: Input, sampleBoundary?: string) {
  if (leads.length < 3) return {
    leaseExpirySummary: safeExpirySummary({ total: leads.length, truncated: !!sampleBoundary, disclosedAreaSqm: null,
      peakMonth: null, priorityCount: null, submarkets: [], industries: [], followUps: [] }),
    charts: [], chart: undefined,
  };
  const months = countsBy(leads, lead => lead.expiryStart.slice(0, 7)).sort((a, b) => a.label.localeCompare(b.label));
  const submarkets = countsBy(leads, lead => lead.submarket?.trim() && canonicalBusinessSubmarket(lead.submarket)).sort(byCount);
  const industries = countsBy(leads, lead => lead.industry).sort(byCount);
  const areas = leads.flatMap(lead => {
    const area = Decimal.parse(lead.area);
    return area && area.compare(Decimal.zero()) > 0 ? [area] : [];
  });
  const bands = areas.length !== leads.length ? [] : countsBy(areas, area => {
    const index = areaThresholds.findIndex(threshold => area.compare(threshold) < 0);
    return areaLabels[index < 0 ? areaLabels.length - 1 : index];
  }).sort((a, b) => areaLabels.indexOf(a.label) - areaLabels.indexOf(b.label));
  const priority = areas.filter(area => area.compare(areaThresholds[1]) >= 0).length;
  const leaseExpirySummary: LeaseExpirySummary = {
    total: leads.length,
    truncated: !!sampleBoundary,
    disclosedAreaSqm: areas.length >= 3 ? areas.reduce((total, area) => total.add(area), Decimal.zero()).toNumber() : null,
    peakMonth: [...months].sort(byCount)[0] ?? null,
    submarkets, industries,
    priorityCount: priority >= 3 && (priority === leads.length || leads.length - priority >= 3) ? priority : null,
    followUps: expiryFollowUps(input),
  };
  const dimensions = [
    { label: '到期月份', counts: months, orientation: 'vertical' },
    { label: '片区', counts: submarkets, orientation: 'horizontal' },
    { label: '行业', counts: industries, orientation: 'horizontal' },
    { label: '面积段', counts: bands, orientation: 'horizontal' },
  ] as const;
  const charts = dimensions.flatMap(({ label, counts, orientation }): ResultChart[] => counts.length ? [{
    version: 'result-chart/1', resultId, tableId: 'lease_expiry_aggregate', request: { kind: 'bar', field: 'count' },
    kind: 'bar', title: `按${label}查看线索${sampleBoundary ? `（前 ${leads.length} 条样本）` : ''}`, xLabel: label, xUnit: null, yLabel: label, yUnit: '条', orientation,
    points: counts.map(({ label, count }) => ({
      label, x: label, xText: label, y: count, yText: String(count), xCell: null,
      yCell: { entityId: label, key: 'count', sourceIds: [] }, state: 'valid',
    })),
    summary: [], limitations: sampleBoundary ? [sampleBoundary] : [], renderedCount: counts.length, unknownCount: 0, connectNulls: false, zeroBaseline: true,
  }] : []);
  return { leaseExpirySummary, chart: charts[0], charts };
}

export async function readLeaseExpiryLeads(context: BusinessQueryContext, input: Input) {
  if (hasHistoryHeaders(context.request) && !isHistoryReader(context.client))
    throw new Error('QUERY_DENIED');
  const { actor, authority } = await requireCatalog(context);
  const permissions = authority.permissions;
  if (!permissions || (permissions.role !== 'editor' && permissions.role !== 'admin')
    || !leaseExpiryReviewEnabled(permissions) || actor.actorId !== actor.effectiveUserId) throw new Error('QUERY_DENIED');
  const { client, request: { signal } } = context;
  const asOf = chinaToday(), limit = input.limit ?? 20;
  const submarkets = input.submarkets?.map(canonicalBusinessSubmarket);
  const { data, error } = await client.rpc('ai_lease_expiry_leads', {
    p_actor: actor.actorId, p_effective: actor.effectiveUserId, p_session: actor.sessionId,
    p_as_of: asOf, p_months: input.months ?? 6, p_submarkets: submarkets ?? null, p_industries: input.industries ?? null,
    p_building_ids: input.buildingIds?.map(id => id.toLowerCase()) ?? null, p_min_area: input.minArea ?? null,
    p_max_area: input.maxArea ?? null, p_limit: limit,
  }).abortSignal(signal);
  signal.throwIfAborted();
  if (error?.code === '42501' || data?.allowed === false) throw new Error('QUERY_DENIED');
  if (error) throw new Error('QUERY_READ_UNAVAILABLE');
  const { items, windowEnd, leaseRevision } = resultSchema.parse(data);
  if (items.some(item => item.sourceKind !== 'live')) throw new Error('QUERY_DENIED');
  const leads = items.slice(0, limit);
  const sampleBoundary = items.length > limit ? `聚合仅涵盖按预计到期先后选取的前 ${leads.length} 条样本。` : undefined;
  const inventory = input.includeAlternatives ? await alternativeInventory(context, leads, input.buildingIds) : undefined;
  const current = await loadDataAuthority(client, actor, signal);
  if (current.permissionRevision !== authority.permissionRevision || current.policyVersion !== authority.policyVersion
    || inventory?.read.evidence.evidence.some(item => item.accessPolicy.permissionRevision !== current.permissionRevision)) throw new Error('QUERY_DENIED');
  const sources: SourceRef[] = [];
  const rows = leads.map(lead => {
    const entityId = `expiry/${lead.sourceKind}/${lead.sourceId}`;
    const cells: Record<string, ResultCell> = {};
    for (const { key, unit } of columns) {
      const value = lead[key as keyof Lead];
      const sourceId = `${entityId}/${key}/${lead.fingerprint}`;
      const original = lead.sourceFile ? { documentId: lead.sourceFile, version: lead.fingerprint,
        ...(lead.sourceSheet && { sheet: lead.sourceSheet }), ...(lead.sourceRow && { row: lead.sourceRow }) } : null;
      sources.push({ id: sourceId, table: lead.sourceKind === 'live' ? 'lease_transactions_active_v1' : 'lease_transactions_history',
        recordId: lead.sourceId, field: key, entityId, recordVersion: lead.fingerprint, rawValue: value,
        unit: unit ?? 'text', period: null, recordedAt: null, businessAsOf: lead.sourceDate, original,
        verification: lead.sourceKind === 'history' ? 'historical' : 'database_only' });
      const area = key === 'area' && Decimal.parse(value);
      cells[key] = key === 'area'
        ? numberCell(area && area.compare(Decimal.zero()) > 0 ? asNumber(area) : null, [sourceId])
        : typeof value === 'string' && value ? textCell(value, [sourceId]) : numberCell(null, [sourceId]);
    }
    if (input.includeAlternatives) cells.alternatives = alternativesFor(lead, inventory?.read);
    return { entityId, cells };
  });
  const alternativeRefs = new Set(rows.flatMap(row => [...row.cells.alternatives?.sourceIds ?? []]));
  const version = readDigest([leaseRevision, asOf, windowEnd, leads, inventory?.read.result.dataVersion]);
  const resultId = randomUUID();
  return {
    ...delivery({
      resultId, createdAt: new Date().toISOString(), dataVersion: version, snapshotId: version,
      scopeFingerprint: readDigest([authority.permissionRevision, leaseRevision, input, asOf]), registryVersion: 'lease-expiry-context/1',
      operation: 'list', parameters: { ...input, asOf, windowEnd, leaseRevision }, analysis: null,
      table: { id: 'lease_expiry_leads', columns: input.includeAlternatives
        ? [...columns, { key: 'alternatives', label: '同片区可核实备选', unit: null }] : columns, rows },
      sources: [...sources, ...inventory?.read.result.sources.filter(source => alternativeRefs.has(source.id)) ?? []],
      limitations: [
        '到期窗口按成交日期或季度加记录租期估算，续约、实际起租日及搬迁意向需核实。',
        '聚合按预计最早到期月份归组，面积只统计已披露的正值。',
        ...(sampleBoundary ? [sampleBoundary] : []),
        ...(input.includeAlternatives ? [inventory
          ? `备选依据 ${inventory.period.year}Q${inventory.period.quarter} 楼宇总空置面积，连续可租面积与交付日期需另核实。`
          : '暂无可用于筛选备选楼宇的获权正式空置数据。'] : []),
      ],
    }, accessPolicy(actor, { ...authority, classification: 'restricted', exportAllowedAtRead: false }),
    { sourceType: 'lease-expiry-context/1', observedAt: null, period: { from: asOf, to: windowEnd }, metric: 'estimated_lease_expiry' }),
    ...(leads.length ? aggregateLeads(leads, resultId, input, sampleBoundary) : {}),
    additionalEvidence: inventory ? [...inventory.read.evidence.evidence, ...inventory.periodEvidence] : [],
  };
}
