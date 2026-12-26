import { z } from 'zod';
import { evaluatePermission } from '@/src/lib/permissions';
import {
  canonicalBusinessSubmarket, delivery, narrowCatalogScope, projectResultRows, queryBuildingAssets, queryBuildingProfile, queryEntityResolution,
  queryLatestFormalPeriods, queryMarket, queryPeriodCoverage, queryProject, queryTransactions, quarterSchema, numericFields,
  requireStackingPlanManagement,
  type BusinessQueryContext, type NumericField, type QueryPlan, type QueryResult,
} from '@/src/lib/business-core';
import { buildingIntentQuestions, buildingSelectionSchema } from '@/src/lib/business-core/entities/buildingNavigation';
import { prepareBuildingIntent } from '@/src/lib/business-core/queries/buildingIntent';
import { loadDataAuthority } from '@/src/lib/business-core/authority/serverAuthority';
import { quarterKey } from '@/src/lib/business-core/queries/contracts';
import { resultViewSchema } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import { buildResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { metricLabels } from '@/src/lib/shared-intelligence/delivery/query-results/multiMetricView';
import type { ModelDisclosure } from '@/src/lib/shared-intelligence/knowledge';
import type { DataClassification } from '@/src/lib/shared-intelligence/models';
import { readKnowledgeTool } from './knowledge';
import { resultBarChart } from './barChart';
import { compareBuildings } from './compare';
import { calculateLeaseEconomics } from './economics';
import { readLeaseExpiryLeads } from './leaseExpiry';
import { readBuildingDistribution, readRentVacancyRelationship } from './quarterlyAnalysis';
import { readFutureSupply, readSubmarketProfiles } from './project';
import { readResearchReports } from './reports';
import { readVacantUnits } from './vacantUnits';
import { toolSchemas, type ToolName, type ToolInput } from './schemas';

type Metric = 'vacancy' | 'rent' | 'totalArea';
const metricFields: Record<Metric, NumericField[]> = {
  rent: ['totalArea', 'netEffectiveRent'], vacancy: ['totalArea', 'vacantArea'], totalArea: ['totalArea'],
};

export const EMPTY_SCOPE = 'EMPTY_SCOPE';
function scopeFor(input: Pick<QueryPlan['scope'], 'submarkets' | 'buildingIds'>, inventory: QueryPlan['scope']['inventory'] = 'tracked') {
  const submarkets = input.submarkets && [...new Set(input.submarkets.map(canonicalBusinessSubmarket))];
  return { inventory, submarkets, buildingIds: input.buildingIds };
}
async function scoped(context: BusinessQueryContext,
  input: Parameters<typeof scopeFor>[0] & Parameters<typeof narrowCatalogScope>[2]) {
  const scope = await narrowCatalogScope(context, scopeFor(input), input);
  if (!scope) throw new Error(EMPTY_SCOPE);
  return scope;
}
async function formalPeriod(context: BusinessQueryContext, scope: QueryPlan['scope'], period: z.infer<typeof quarterSchema> | undefined,
  fieldGroups: NumericField[][]) {
  if (period) return period;
  const latest = await queryLatestFormalPeriods(context, scope, fieldGroups);
  if (!latest.latestFormal || latest.availability.truncated) throw new Error('NO_FORMAL_PERIOD');
  return latest.latestFormal;
}

type QuarterPeriod = z.infer<typeof quarterSchema>;
const sameQuarter = (a: QuarterPeriod, b: QuarterPeriod) => a.year === b.year && a.quarter === b.quarter;
const fallbackPeriodNote = (requested: QuarterPeriod, actual: QuarterPeriod) =>
  `${quarterKey(requested)} 在当前范围内暂无正式数据，已自动采用库内最新可用季度 ${quarterKey(actual)}`;

function hasNoQuarterlyValues(result: QueryResult, fields: readonly NumericField[]) {
  return result.table.rows.length === 0
    || result.table.rows.every(row => fields.every(field => row.cells[field]?.kind !== 'number'));
}

function appendLimitation<T extends Awaited<ReturnType<typeof queryMarket>>>(
  read: T,
  note: string,
): T {
  const primary = read.evidence.evidence[0];
  if (!primary) return read;
  const annotated: QueryResult = {
    ...read.result,
    limitations: read.result.limitations.includes(note) ? read.result.limitations : [...read.result.limitations, note],
  };
  const rebuilt = delivery(annotated, primary.accessPolicy, primary);
  return { ...read, ...rebuilt };
}

async function resolveFallbackPeriod(
  context: BusinessQueryContext,
  scope: QueryPlan['scope'],
  requested: QuarterPeriod,
  fieldGroups: NumericField[][],
): Promise<QuarterPeriod | null> {
  const latest = await queryLatestFormalPeriods(context, scope, fieldGroups).catch(() => undefined);
  if (!latest?.latestFormal || latest.availability.truncated || sameQuarter(latest.latestFormal, requested)) return null;
  return latest.latestFormal;
}

type TrendPlan = Extract<QueryPlan, { operation: 'trend' | 'group_trend' }>;

function hasMissingInitialSample(result: QueryResult, start: TrendPlan['start']) {
  const rows = result.table.rows;
  const firstQuarter = quarterKey(start);
  const initialRows = rows.filter(({ cells }) => cells.period.kind === 'text' && cells.period.value === firstQuarter);
  return initialRows.length > 0
    && rows.every(({ cells }) => cells.value.kind === 'unknown' && cells.value.state === 'missing')
    && initialRows.every(({ cells }) => cells.availableCount.kind === 'number' && cells.availableCount.value.numeric === 0)
    && rows.some(({ cells }) => cells.availableCount.kind === 'number' && cells.availableCount.value.numeric > 0);
}

async function readTrend(context: BusinessQueryContext, plan: TrendPlan, limitation?: string) {
  let result = await queryMarket(context, plan);
  if (limitation) {
    const primary = result.evidence.evidence[0];
    const annotated = { ...result.result, limitations: [...result.result.limitations, limitation] };
    result = delivery(annotated, primary.accessPolicy, primary);
  }
  try {
    const kind = plan.operation === 'group_trend' ? 'grouped_time_series' : 'time_series';
    return { ...result, chart: buildResultChart(resultViewSchema.parse(result.result), { kind }) };
  } catch (error) {
    if (!(error instanceof Error) || !['CHART_MULTIPLE_PERIODS_REQUIRED', 'CHART_VALID_VALUES_REQUIRED'].includes(error.message)) throw error;
    return { ...result, chartUnavailable: '可用正式季度不足，无法绘制可比折线。' };
  }
}

export async function readBusinessTool(context: BusinessQueryContext, name: ToolName, input: ToolInput,
  disclosure?: ModelDisclosure, classification?: DataClassification) {
  switch (name) {
    case 'query_map_selection': {
      const selection = buildingSelectionSchema.parse(input);
      if (!context.actor) throw new Error('QUERY_DENIED');
      const authority = await loadDataAuthority(context.client, context.actor, context.request.signal);
      const prepared = await prepareBuildingIntent({ client: context.client, identity: context.actor, authority,
        question: buildingIntentQuestions[selection.intent], buildingSelection: selection, signal: context.request.signal });
      if (!prepared || prepared.resolution.kind !== 'plan') throw new Error('EMPTY_SCOPE');
      const { plan, limitations } = prepared.resolution;
      const read = await (plan.operation === 'trend' ? readTrend(context, plan) : queryMarket(context, plan));
      return { ...read, result: { ...read.result, limitations: [...new Set([...read.result.limitations, ...limitations])] } };
    }
    case 'search_knowledge_base':
    case 'compare_brochure_clauses':
    case 'read_knowledge_passage': return readKnowledgeTool(context, name, input, disclosure, classification);
    case 'resolve_entities': return queryEntityResolution(context, toolSchemas.resolve_entities.parse(input));
    case 'compare_buildings': return compareBuildings(context, toolSchemas.compare_buildings.parse(input));
    case 'query_lease_expiry_leads': return readLeaseExpiryLeads(context, toolSchemas.query_lease_expiry_leads.parse(input));
    case 'search_vacant_units': {
      const p = toolSchemas.search_vacant_units.parse(input);
      await requireStackingPlanManagement(context);
      if (p.buildingIds) p.buildingIds = [...new Set(p.buildingIds.map(id => id.toLowerCase()))];
      return readVacantUnits(context, scopeFor(p, p.buildingIds ? 'all_authorized' : 'tracked'), p);
    }
    case 'query_building_distribution': {
      const p = toolSchemas.query_building_distribution.parse(input);
      return readBuildingDistribution(context, await scoped(context, p), p);
    }
    case 'query_rent_vacancy_relationship': {
      const p = toolSchemas.query_rent_vacancy_relationship.parse(input);
      return readRentVacancyRelationship(context, await scoped(context, p), p);
    }
    case 'query_submarket_profile': return readSubmarketProfiles(context, toolSchemas.query_submarket_profile.parse(input).submarkets);
    case 'query_future_supply': {
      const query = toolSchemas.query_future_supply.parse(input);
      if (query.source && query.source !== 'catalog') {
        if (!context.actor) throw new Error('QUERY_DENIED');
        const { permissions } = await loadDataAuthority(context.client, context.actor, context.request.signal);
        if (!permissions || !evaluatePermission(permissions, 'manage')) throw new Error('QUERY_DENIED');
      }
      return readFutureSupply(context, query);
    }
    case 'search_research_reports': return readResearchReports(context, toolSchemas.search_research_reports.parse(input));
    case 'building_delivery': return queryProject(context, { tool: 'query_building_dossier',
      buildingIds: toolSchemas.building_delivery.parse(input).buildingIds,
      fields: ['completionYear', 'standardFloorArea', 'delivery', 'metro', 'propertyManagement', 'leed', 'greenStandard'] });
    case 'get_building_profile': {
      const p = toolSchemas.get_building_profile.parse(input);
      return queryBuildingProfile(context, p.building_id, p.fields);
    }
    case 'get_building_assets':
      return queryBuildingAssets(context, toolSchemas.get_building_assets.parse(input).building_id);
    case 'calculate_lease_economics':
      return calculateLeaseEconomics(context, toolSchemas.calculate_lease_economics.parse(input));
    case 'query_inventory':
    case 'query_floor_info': {
      const p = toolSchemas[name].parse(input);
      return queryProject(context, { tool: 'query_stacking_plan', buildingIds: [p.building_id] },
        name === 'query_inventory' ? vacantInventory : undefined);
    }
    case 'search_buildings': {
      const p = toolSchemas.search_buildings.parse(input);
      const scope = await scoped(context, p);
      // Exact decimal shift (divide percentage by 100) without rounding threshold precision.
      const pctToRatio = (value: number) => {
        const plain = value.toString();
        if (/[eE]/.test(plain)) {
          const [coeff, expStr] = plain.split(/[eE]/);
          return `${coeff}e${Number(expStr) - 2}`;
        }
        const [intPart, fracPart = ''] = plain.split('.');
        const digits = `${intPart.padStart(3, '0')}${fracPart}`;
        const splitAt = digits.length - fracPart.length - 2;
        const head = digits.slice(0, splitAt).replace(/^0+(?=\d)/, '') || '0';
        const tail = digits.slice(splitAt).replace(/0+$/, '');
        return tail ? `${head}.${tail}` : head;
      };
      const bounds = [
        [p.minArea, 'totalArea', 'gte'], [p.maxArea, 'totalArea', 'lte'],
        [p.minRent, 'netEffectiveRent', 'gte'], [p.maxRent, 'netEffectiveRent', 'lte'],
        [p.minVacantArea, 'vacantArea', 'gte'], [p.maxVacantArea, 'vacantArea', 'lte'],
        [p.minHeight, 'height', 'gte'], [p.maxHeight, 'height', 'lte'],
        [p.minFloors, 'floors', 'gte'], [p.minParking, 'parking', 'gte'],
      ] as const;
      const ratioBounds = [
        [p.minVacancyPct, 'vacancyRate', 'gte'],
        [p.maxVacancyPct, 'vacancyRate', 'lte'],
      ] as const;
      const terms = [
        ...bounds.flatMap(([value, field, operator]) => value === undefined ? [] : [{ field, operator, value: String(value) }]),
        ...ratioBounds.flatMap(([value, field, operator]) => value === undefined ? [] : [{ field, operator, value: pctToRatio(value) }]),
      ];
      const fields = [...new Set(terms.flatMap((term): NumericField[] =>
        term.field === 'vacancyRate' ? ['totalArea', 'vacantArea'] : [term.field]))];
      if (p.includeQuarter) {
        for (const key of ['totalArea', 'vacantArea', 'netEffectiveRent'] as const) if (!fields.includes(key)) fields.push(key);
      }
      const quarterRequired = fields.filter(field => field === 'totalArea' || field === 'vacantArea' || field === 'netEffectiveRent');
      const period = quarterRequired.length ? await formalPeriod(context, scope, p.period, [quarterRequired]) : null;
      const limit = p.limit ?? 50;
      const read = await queryMarket(context, { operation: 'list', scope, period, fields,
        filter: terms.length ? { operator: 'and', terms } : undefined }, limit);
      if (p.period && period && quarterRequired.length && hasNoQuarterlyValues(read.result, quarterRequired)) {
        const fallback = await resolveFallbackPeriod(context, scope, period, [quarterRequired]);
        if (fallback) {
          const fallbackRead = await queryMarket(context, { operation: 'list', scope, period: fallback, fields,
            filter: terms.length ? { operator: 'and', terms } : undefined }, limit);
          if (!hasNoQuarterlyValues(fallbackRead.result, quarterRequired)) {
            return appendLimitation(fallbackRead, fallbackPeriodNote(period, fallback));
          }
        }
      }
      return read;
    }
    case 'rank_buildings': {
      const p = toolSchemas.rank_buildings.parse(input);
      const field = p.field ?? 'netEffectiveRent';
      const scope = await scoped(context, p);
      const isQuarterField = ['totalArea', 'vacantArea', 'netEffectiveRent'].includes(field);
      const period = isQuarterField ? await formalPeriod(context, scope, p.period, [[field]]) : null;
      let read = await queryMarket(context, { operation: 'rank', scope, field, period, direction: p.direction ?? 'desc', limit: p.limit ?? 10 });
      if (p.period && period && isQuarterField && hasNoQuarterlyValues(read.result, [field])) {
        const fallback = await resolveFallbackPeriod(context, scope, period, [[field]]);
        if (fallback) {
          const fallbackRead = await queryMarket(context, { operation: 'rank', scope, field, period: fallback, direction: p.direction ?? 'desc', limit: p.limit ?? 10 });
          if (!hasNoQuarterlyValues(fallbackRead.result, [field])) {
            read = appendLimitation(fallbackRead, fallbackPeriodNote(period, fallback));
          }
        }
      }
      return { ...read, chart: resultBarChart(read.result, field, 'horizontal', `${numericFields[field].label}排名`) };
    }
    case 'check_period_coverage':
    case 'query_market_metrics': {
      const p = toolSchemas[name].parse(input);
      const scope = await scoped(context, p);
      const metrics = [...new Set(p.metrics ?? [p.metric ?? 'rent'])];
      const groups = metrics.map(metric => metricFields[metric]);
      let period = await formalPeriod(context, scope, p.period, groups);
      if (name === 'check_period_coverage') return queryPeriodCoverage(context, { scope, period, fields: [...new Set(groups.flat())] });
      const selection = { metric: metrics[0], ...(metrics.length > 1 && { metrics }) };
      const runMetrics = (targetPeriod: QuarterPeriod) => Promise.all([
        queryMarket(context, scope.submarkets && scope.submarkets.length > 1
          ? { operation: 'group_aggregate', groupBy: 'submarket', scope, period: targetPeriod, ...selection }
          : { operation: 'aggregate', scope, period: targetPeriod, ...selection }),
        Promise.all(groups.map(fields => queryPeriodCoverage(context, { scope, period: targetPeriod, fields }))),
      ]);
      let [result, coverages] = await runMetrics(period);
      let fallbackNote: string | undefined;
      const metricsHaveNoValues = (res: QueryResult) =>
        res.table.rows.length === 0
        || res.table.rows.every(row =>
          row.cells.value?.kind !== 'number' && metrics.every(metric => row.cells[metric]?.kind !== 'number'));
      if (p.period && (coverages.every(coverage => coverage.assessment.formalStatus === 'no_formal_sample') || metricsHaveNoValues(result.result))) {
        const fallback = await resolveFallbackPeriod(context, scope, period, groups);
        if (fallback) {
          const [fbResult, fbCoverages] = await runMetrics(fallback);
          if (!metricsHaveNoValues(fbResult.result)) {
            fallbackNote = fallbackPeriodNote(period, fallback);
            period = fallback;
            result = fbResult;
            coverages = fbCoverages;
          }
        }
      }
      const additionalEvidence = coverages.flatMap(coverage => coverage.evidence.evidence);
      const groupCharts = result.result.operation === 'group_aggregate'
        ? metrics.flatMap(metric => {
            const built = resultBarChart(
              result.result,
              'value',
              'vertical',
              `${period.year}Q${period.quarter}子市场${metricLabels[metric]}对比`,
              metrics.length > 1 ? metric : undefined,
            );
            return built ? [built] : [];
          })
        : [];
      const chart = groupCharts[0];
      const charts = groupCharts.length > 1 ? groupCharts : undefined;
      if (metrics.length === 1) {
        const finalized = fallbackNote ? appendLimitation(result, fallbackNote) : result;
        return { ...finalized, coverage: coverages[0].assessment, additionalEvidence, chart };
      }

      const primary = result.evidence.evidence[0];
      if (additionalEvidence.some(item => item.accessPolicy.permissionRevision !== primary.accessPolicy.permissionRevision
        || item.accessPolicy.policyVersion !== primary.accessPolicy.policyVersion)) throw new Error('QUERY_DENIED');
      const coverageByMetric = Object.fromEntries(metrics.map((metric, index) => [metric, coverages[index].assessment]));
      const notes = metrics.map(metric => {
        const { formalBuildings, catalogBuildings, formalStatus, comparability } = coverageByMetric[metric];
        const status = formalStatus === 'no_formal_sample' ? ' · 无正式样本' : formalStatus === 'insufficient_coverage' ? ' · 覆盖不完整' : '';
        return `${period.year}Q${period.quarter} ${metricLabels[metric]}正式样本 ${formalBuildings} / ${catalogBuildings} 栋${status}`
          + (comparability === 'unverified' ? ' · 跨期可比性待核验' : '');
      });
      const annotated = { ...result.result, parameters: { ...result.result.parameters, coverageByMetric },
        limitations: [...result.result.limitations, ...(fallbackNote ? [fallbackNote] : []), ...notes] };
      return { ...delivery(annotated, primary.accessPolicy, primary), additionalEvidence, chart, charts };
    }
    case 'query_market_trend': {
      const p = toolSchemas.query_market_trend.parse(input);
      const scope = await scoped(context, p);
      const common = { scope, metric: p.metric ?? 'rent', start: p.start, end: p.end, mode: p.mode ?? 'paired' } as const;
      const plan: TrendPlan = scope.submarkets && scope.submarkets.length > 1
        ? { ...common, operation: 'group_trend', groupBy: 'submarket' } : { ...common, operation: 'trend' };
      const read = await readTrend(context, plan);
      if (p.mode === undefined && 'chartUnavailable' in read && read.chartUnavailable && hasMissingInitialSample(read.result, p.start)) {
        return readTrend(context, { ...plan, mode: 'per_period' },
          '所选区间存在无样本早期季度，跨期配对交集为空，已改按各期有效样本展示并请留意跨期样本结构变化');
      }
      return read;
    }
    case 'query_transaction_summary':
    case 'query_transaction_records': {
      const p = toolSchemas[name].parse(input);
      if (!p.from || !p.to) throw new Error('PERIOD_REQUIRED');
      if (!context.actor) throw new Error('QUERY_DENIED');
      const role = (await loadDataAuthority(context.client, context.actor, context.request.signal)).permissions?.role;
      if (role !== 'admin' && role !== 'editor') throw new Error('QUERY_DENIED');
      const source = p.source ?? 'live';
      const details = name === 'query_transaction_records';
      if (role === 'editor' && (source !== 'live' || details)) throw new Error('QUERY_DENIED');
      const read = await queryTransactions(context, {
        source, from: p.from, to: p.to, mode: details ? 'details' : 'aggregate',
        groupBy: details ? 'total' : 'groupBy' in p ? p.groupBy : undefined,
        submarkets: p.submarkets?.map(canonicalBusinessSubmarket), buildingIds: p.buildingIds, industries: p.industries,
        minArea: p.minArea, maxArea: p.maxArea,
        sort: p.sort, direction: p.direction, topN: p.limit ?? (details ? 10 : 50),
      }, { category: p.category, districts: p.districts, includeRecordMetadata: details, summarize: true });
      if (!('result' in read) || !('groupBy' in p)) return read;
      const groupLabels = { quarter: '季度', submarket: '子市场', building: '楼宇', industry: '行业', area_band: '面积区间' } as const;
      const group = p.groupBy && Object.hasOwn(groupLabels, p.groupBy) ? p.groupBy as keyof typeof groupLabels : undefined;
      const chart = group && read.result
        ? resultBarChart(read.result, 'area', group === 'quarter' ? 'vertical' : 'horizontal', `各${groupLabels[group]}租赁成交面积`)
        : undefined;
      return { ...read, chart };
    }
  }
}

function vacantInventory(result: QueryResult): QueryResult {
  const rows = result.table.rows.filter(({ cells }) => cells.status?.kind === 'text'
    && cells.status.value === '空置（来源记录）' && cells.verification?.kind === 'text' && cells.verification.value === '已核验记录');
  return {
    ...projectResultRows(result, rows),
    limitations: [...result.limitations, '仅列出已核验且来源标注为空置的单元，当前可租状态须向业主确认。'],
  };
}
