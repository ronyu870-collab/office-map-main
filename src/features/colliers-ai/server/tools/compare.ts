import 'server-only';
import type { z } from 'zod';
import {
  accessPolicy, authorizeScopedPlan, delivery, loadDataAuthority, numericFields, projectResultRows, queryLatestFormalPeriods, queryMarket, queryProject,
  type BusinessQueryContext, type NumericField, type Quarter, type QueryPlan, type QueryResult,
} from '@/src/lib/business-core';
import { profileFields, profileFieldNames } from '@/src/lib/intelligence/business/protocol';
import { businessCapabilities } from '@/src/lib/intelligence/business/research';
import { buildListResult, type ResultCell } from '@/src/lib/business-core/queries/result';
import { quarterRange } from '@/src/lib/business-core/queries/plan';
import { quarterKey } from '@/src/lib/business-core/queries/contracts';
import { readComparisonSnapshots } from '@/src/lib/business-core/queries/snapshotReader';
import { Decimal } from '@/src/lib/business-core/queries/decimal';
import { compareCrossQuarterCharts, resultBarChart } from './barChart';
import { readDigest, requireCatalog } from './project';
import { asNumber, exactValue, numberCell } from './quarterlyAnalysis';
import type { toolSchemas } from './schemas';

const coreFields = ['submarket', 'grade', 'completionYear', 'standardFloorArea', 'clearHeight', 'elevators', 'height', 'floors', 'parking',
  'metro', 'leed', 'propertyManagement', 'hvac', 'delivery'] as const;
const quarterFields: NumericField[] = ['netEffectiveRent', 'totalArea', 'vacantArea'];
const missing: ResultCell = { kind: 'unknown', state: 'missing', reason: 'comparison_field_missing', sourceIds: [] };
type Comparison = z.infer<typeof toolSchemas.compare_buildings>;

function requestedPeriods(input: Comparison): Quarter[] | undefined {
  if (input.periods) return [...input.periods].sort((a, b) => a.year - b.year || a.quarter - b.quarter);
  if (input.start && input.end) return quarterRange(input.start, input.end);
}

function change(first: ResultCell, last: ResultCell, relative: boolean): ResultCell {
  const sourceIds = [...new Set([...first.sourceIds, ...last.sourceIds])];
  if (first.kind !== 'number' || last.kind !== 'number') return numberCell(null, sourceIds, 'comparison_endpoint_missing');
  const base = exactValue(first.value);
  if (relative && base.compare(Decimal.zero()) === 0) return numberCell(null, sourceIds, 'comparison_zero_base');
  const difference = exactValue(last.value).subtract(base);
  return numberCell(asNumber(relative ? difference.divide(base) : difference.multiply(Decimal.parse(100)!)), sourceIds);
}

async function compareAcrossQuarters(context: BusinessQueryContext, buildingIds: string[], periods: Quarter[], input: Comparison) {
  const { actor, authority } = await requireCatalog(context);
  const { client, request: { signal } } = context;
  const plan = { operation: 'list', scope: { inventory: 'tracked', buildingIds }, fields: quarterFields, period: periods[0] } as const;
  authorizeScopedPlan(plan, authority);
  const profile = [...new Set(input.fields ?? [])];
  if (!input.fields) {
    const grants = await businessCapabilities(client, actor, signal);
    if ('modules' in grants && grants.modules.includes('profile')) {
      const hardware = ['clearHeight', 'elevators', 'hvac', 'parking', 'leed', 'metro', 'delivery', 'standardFloorArea', 'height', 'submarket'] as const;
      profile.push(...hardware.filter(field => grants.profileFields.includes(field)));
    }
  }
  const [snapshots, dossiers] = await Promise.all([
    readComparisonSnapshots(client, actor, authority, plan, periods, signal),
    profile.length ? queryProject(context, { tool: 'query_building_dossier', buildingIds, fields: profile }) : undefined,
  ]);
  const current = await loadDataAuthority(client, actor, signal);
  const dossierPolicy = dossiers?.evidence.evidence[0].accessPolicy;
  if (current.permissionRevision !== authority.permissionRevision || current.policyVersion !== authority.policyVersion
    // The dossier revision includes the business grant hash and differs from the base scope revision.
    || dossierPolicy && (dossierPolicy.actorId !== actor.actorId || dossierPolicy.effectiveUserId !== actor.effectiveUserId
      || dossierPolicy.sessionId !== actor.sessionId)) throw new Error('QUERY_DENIED');
  const reads = snapshots.map(snapshot => buildListResult(snapshot, quarterFields, true));
  const byPeriod = reads.map(result => new Map(result.table.rows.map(row => [row.entityId, row.cells])));
  const dossierById = new Map(dossiers?.result.table.rows.map(row => [row.entityId, row.cells]));
  const columns = [
    { key: 'name', label: '楼宇', unit: null },
    { key: 'rentChange', label: '首末季租金变化', unit: 'ratio' },
    { key: 'vacancyChange', label: '首末季空置率变化', unit: 'percentage_point' },
    ...periods.flatMap(period => [
      { key: `${quarterKey(period)}/rent`, label: `${quarterKey(period)} 净有效租金`, unit: numericFields.netEffectiveRent.unit },
      { key: `${quarterKey(period)}/vacancy`, label: `${quarterKey(period)} 空置率`, unit: 'ratio' },
    ]),
    ...profile.map(key => ({ key, label: profileFields[key][0], unit: profileFields[key][1] })),
  ];
  const rows = buildingIds.filter(id => byPeriod[0].has(id)).map(entityId => {
    const readings = byPeriod.map(quarter => {
      const { netEffectiveRent, totalArea, vacancy } = quarter.get(entityId)!;
      const rent = totalArea.kind === 'number' ? netEffectiveRent
        : { ...totalArea, sourceIds: [...new Set([...totalArea.sourceIds, ...netEffectiveRent.sourceIds])] };
      return { rent, vacancy };
    });
    const first = readings[0], last = readings[readings.length - 1];
    return { entityId, cells: {
      name: byPeriod[0].get(entityId)!.name, rentChange: change(first.rent, last.rent, true),
      vacancyChange: change(first.vacancy, last.vacancy, false),
      ...Object.fromEntries(periods.flatMap((period, index) => Object.entries(readings[index])
        .map(([metric, value]) => [`${quarterKey(period)}/${metric}`, value]))),
      ...Object.fromEntries(profile.map(key => [key, dossierById.get(entityId)?.[key] ?? missing])),
    } };
  });
  const result: QueryResult = projectResultRows({
    ...reads[0], dataVersion: readDigest([reads[0].dataVersion, dossiers?.result.dataVersion]),
    parameters: { businessTool: 'compare_buildings', buildingIds, fields: profile, periods },
    table: { id: 'compare_buildings', columns, rows },
    sources: [...new Map([...reads.flatMap(read => read.sources), ...dossiers?.result.sources ?? []].map(source => [source.id, source])).values()],
    limitations: [...new Set([...reads[0].limitations, ...dossiers?.result.limitations ?? [],
      '租金抗跌性按首末季净有效租金变化率比较，跌幅越小越抗跌；空置率变化按百分点计算。缺失值留空，需首末季均有效才计算变化。',
    ])],
  }, rows);
  const charts = compareCrossQuarterCharts(result, periods);
  return { ...delivery(result, accessPolicy(actor, { ...authority,
    classification: dossierPolicy?.classification ?? 'internal',
    exportAllowedAtRead: authority.grants.includes('export:internal') && (dossierPolicy?.exportAllowedAtRead ?? true),
  }), { sourceType: 'compare_buildings', observedAt: snapshots[0].queryScope!.readAt as string, period: periods, metric: 'compare_buildings' }),
    additionalEvidence: dossiers?.evidence.evidence ?? [], chart: charts[0], charts: charts.length > 1 ? charts : undefined };
}

export async function compareBuildings(context: BusinessQueryContext, input: Comparison) {
  const buildingIds = input.building_ids.map(id => id.toLowerCase());
  const periods = requestedPeriods(input);
  if (periods) return compareAcrossQuarters(context, buildingIds, periods, input);
  const scope: QueryPlan['scope'] = { inventory: 'tracked', buildingIds };
  const requestedFields = [...new Set(input.fields ?? coreFields)];
  async function readDossiers() {
    let fields = requestedFields;
    if (!input.fields) {
      const { actor } = await requireCatalog(context);
      const grants = await businessCapabilities(context.client, actor, context.request.signal);
      if (!('modules' in grants) || !grants.modules.includes('profile')) throw new Error('QUERY_DENIED');
      if (input.fullProfile) requestedFields.splice(0, requestedFields.length, ...profileFieldNames.filter(field => grants.profileFields.includes(field)));
      fields = requestedFields.filter(field => grants.profileFields.includes(field));
    }
    if (!fields.length) throw new Error('QUERY_DENIED');
    return queryProject(context, { tool: 'query_building_dossier', buildingIds, fields });
  }
  async function readQuarter() {
    const latest = input.period ? undefined : await queryLatestFormalPeriods(context, scope, [quarterFields]);
    if (latest?.availability.truncated) throw new Error('NO_FORMAL_PERIOD');
    let period = input.period ?? latest?.latestFormal ?? null;
    let market = await queryMarket(context, { operation: 'list', scope, period, fields: period ? quarterFields : [] });
    let fallbackNote: string | undefined;
    if (input.period && period && !input.fields) {
      const noValues = market.result.table.rows.length === 0
        || market.result.table.rows.every(row => quarterFields.every(field => row.cells[field]?.kind !== 'number'));
      if (noValues) {
        const fb = await queryLatestFormalPeriods(context, scope, [quarterFields]).catch(() => undefined);
        if (fb?.latestFormal && !fb.availability.truncated
          && (fb.latestFormal.year !== period.year || fb.latestFormal.quarter !== period.quarter)) {
          const fbMarket = await queryMarket(context, { operation: 'list', scope, period: fb.latestFormal, fields: quarterFields });
          const fbHasValues = fbMarket.result.table.rows.some(row => quarterFields.some(field => row.cells[field]?.kind === 'number'));
          if (fbHasValues) {
            fallbackNote = `${quarterKey(period)} 在当前范围内暂无正式数据，已自动采用库内最新可用季度 ${quarterKey(fb.latestFormal)}`;
            period = fb.latestFormal;
            market = fbMarket;
          }
        }
      }
    }
    return { period, market, fallbackNote };
  }
  const [dossiers, { period, market, fallbackNote }] = await Promise.all([readDossiers(), readQuarter()]);
  const columns = [
    { key: 'name', label: '楼宇名称', unit: null },
    { key: 'submarket', label: '子市场', unit: null },
    { key: 'grade', label: '等级', unit: null },
    ...quarterFields.map(key => ({ key, label: numericFields[key].label, unit: numericFields[key].unit })),
    { key: 'vacancy', label: '空置率', unit: 'ratio' },
    ...requestedFields.filter(key => key !== 'submarket' && key !== 'grade').map(key => ({
      key, label: profileFields[key][0], unit: profileFields[key][1],
    })),
  ];
  const dossierById = new Map(dossiers.result.table.rows.map(row => [row.entityId, row.cells]));
  const marketById = new Map(market.result.table.rows.map(row => [row.entityId, row.cells]));
  const rows = buildingIds.filter(id => dossierById.has(id) || marketById.has(id)).map(entityId => ({
    entityId, cells: Object.fromEntries(columns.map(({ key }) => [
      key, dossierById.get(entityId)?.[key] ?? marketById.get(entityId)?.[key] ?? missing,
    ])),
  }));
  const evidence = [...dossiers.evidence.evidence, ...market.evidence.evidence];
  const policy = { ...evidence[0].accessPolicy, exportAllowedAtRead: evidence.every(item => item.accessPolicy.exportAllowedAtRead) };
  const result = projectResultRows({
    ...dossiers.result, dataVersion: readDigest([dossiers.result.dataVersion, market.result.dataVersion]),
    scopeFingerprint: readDigest([dossiers.result.scopeFingerprint, market.result.scopeFingerprint]),
    parameters: { ...dossiers.result.parameters, businessTool: 'compare_buildings', buildingIds, fields: requestedFields, period },
    table: { id: 'compare_buildings', columns, rows },
    sources: [...new Map([...dossiers.result.sources, ...market.result.sources].map(source => [source.id, source])).values()],
    limitations: [...new Set([...dossiers.result.limitations, ...market.result.limitations,
      ...(fallbackNote ? [fallbackNote] : []),
      ...(!period ? ['所选楼宇暂无共同指标覆盖的正式季度。'] : []),
    ])],
  }, rows);
  const periodPrefix = period ? `${quarterKey(period)} ` : '';
  const charts = columns
    .filter(({ key, unit }) => unit && rows.filter(row => row.cells[key]?.kind === 'number').length >= 2)
    .slice(0, 6)
    .flatMap(metric => {
      const built = resultBarChart(result, metric.key, 'horizontal', `${periodPrefix}楼宇${metric.label}对比`);
      return built ? [built] : [];
    });
  return {
    ...delivery(result, policy, { sourceType: 'compare_buildings', observedAt: market.evidence.evidence[0].observedAt, period, metric: 'compare_buildings' }),
    additionalEvidence: evidence,
    chart: charts[0],
    charts: charts.length > 1 ? charts : undefined,
  };
}
