import { z } from 'zod';
import {
  canonicalBusinessSubmarket, narrowCatalogScope, projectResultRows, queryBuildingAssets, queryBuildingProfile, queryEntityResolution,
  queryLatestFormalPeriods, queryMarket, queryPeriodCoverage, queryProject, queryTransactions, quarterSchema,
  type BusinessQueryContext, type NumericField, type QueryPlan, type QueryResult,
} from '@/src/lib/business-core';
import { buildingIntentQuestions, buildingSelectionSchema } from '@/src/lib/intelligence/query/buildingNavigation';
import { prepareBuildingIntent } from '@/src/lib/intelligence/query/buildingIntent';
import { loadDataAuthority } from '@/src/lib/intelligence/query/serverAuthority';
import { resultViewSchema } from '@/src/lib/intelligence/query/presentation';
import { buildResultChart } from '@/src/lib/intelligence/query/charts';
import type { ModelDisclosure } from '@/src/lib/shared-intelligence/knowledge';
import type { DataClassification } from '@/src/lib/shared-intelligence/models';
import { readKnowledgeTool } from './knowledge';
import { toolSchemas, type ToolName, type ToolInput } from './schemas';

type Metric = 'vacancy' | 'rent' | 'totalArea';
const metricFields: Record<Metric, NumericField[]> = {
  rent: ['totalArea', 'netEffectiveRent'], vacancy: ['totalArea', 'vacantArea'], totalArea: ['totalArea'],
};

export const EMPTY_SCOPE = 'EMPTY_SCOPE';
const scopeFor = (input: { submarkets?: string[]; buildingIds?: string[] }): QueryPlan['scope'] => ({
  inventory: 'tracked', submarkets: input.submarkets ? [...new Set(input.submarkets.map(canonicalBusinessSubmarket))] : undefined,
  buildingIds: input.buildingIds,
});
async function scoped(context: BusinessQueryContext, input: Parameters<typeof scopeFor>[0] & Parameters<typeof narrowCatalogScope>[2]) {
  const scope = await narrowCatalogScope(context, scopeFor(input), input);
  if (!scope) throw new Error(EMPTY_SCOPE);
  return scope;
}
async function formalPeriod(context: BusinessQueryContext, scope: QueryPlan['scope'], period: z.infer<typeof quarterSchema> | undefined,
  fields: NumericField[]) {
  if (period) return period;
  const latest = await queryLatestFormalPeriods(context, scope, [fields]);
  if (!latest.latestFormal || latest.availability.truncated) throw new Error('NO_FORMAL_PERIOD');
  return latest.latestFormal;
}

async function readTrend(context: BusinessQueryContext, plan: Extract<QueryPlan, { operation: 'trend' | 'group_trend' }>) {
  const result = await queryMarket(context, plan);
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
    case 'read_knowledge_passage': return readKnowledgeTool(context, name, input, disclosure, classification);
    case 'resolve_entities': return queryEntityResolution(context, toolSchemas.resolve_entities.parse(input));
    case 'get_building_profile': {
      const p = toolSchemas.get_building_profile.parse(input);
      return queryBuildingProfile(context, p.building_id, p.fields);
    }
    case 'get_building_assets':
      return queryBuildingAssets(context, toolSchemas.get_building_assets.parse(input).building_id);
    case 'query_inventory':
    case 'query_floor_info': {
      const p = toolSchemas[name].parse(input);
      return queryProject(context, { tool: 'query_stacking_plan', buildingIds: [p.building_id] },
        name === 'query_inventory' ? vacantInventory : undefined);
    }
    case 'search_buildings': {
      const p = toolSchemas.search_buildings.parse(input);
      const scope = await scoped(context, p);
      const bounds = [[p.minArea, 'totalArea', 'gte'], [p.maxArea, 'totalArea', 'lte'],
        [p.minRent, 'netEffectiveRent', 'gte'], [p.maxRent, 'netEffectiveRent', 'lte']] as const;
      const terms = bounds.flatMap(([value, field, operator]) => value === undefined ? [] : [{ field, operator, value: String(value) }]);
      const fields = [...new Set(terms.map(term => term.field))];
      const period = fields.length ? await formalPeriod(context, scope, p.period, fields) : null;
      return queryMarket(context, { operation: 'list', scope, period, fields,
        filter: terms.length ? { operator: 'and', terms } : undefined }, p.limit ?? 50);
    }
    case 'rank_buildings': {
      const p = toolSchemas.rank_buildings.parse(input);
      const field = p.field ?? 'netEffectiveRent';
      const scope = await scoped(context, p);
      const period = ['totalArea', 'vacantArea', 'netEffectiveRent'].includes(field)
        ? await formalPeriod(context, scope, p.period, [field]) : null;
      return queryMarket(context, { operation: 'rank', scope, field, period, direction: p.direction ?? 'desc', limit: p.limit ?? 10 });
    }
    case 'check_period_coverage':
    case 'query_market_metrics': {
      const p = toolSchemas[name].parse(input);
      const scope = await scoped(context, p);
      const metric = p.metric ?? 'rent';
      const fields = metricFields[metric];
      const period = await formalPeriod(context, scope, p.period, fields);
      if (name === 'check_period_coverage') return queryPeriodCoverage(context, { scope, period, fields });
      const [result, coverage] = await Promise.all([
        queryMarket(context, scope.submarkets && scope.submarkets.length > 1
          ? { operation: 'group_aggregate', groupBy: 'submarket', scope, period, metric }
          : { operation: 'aggregate', scope, period, metric }),
        queryPeriodCoverage(context, { scope, period, fields }),
      ]);
      return { ...result, coverage: coverage.assessment, additionalEvidence: coverage.evidence.evidence };
    }
    case 'query_market_trend': {
      const p = toolSchemas.query_market_trend.parse(input);
      const scope = await scoped(context, p);
      const mode = p.mode ?? 'paired';
      const common = { scope, metric: p.metric ?? 'rent', start: p.start, end: p.end, mode };
      return readTrend(context, scope.submarkets && scope.submarkets.length > 1
        ? { ...common, operation: 'group_trend', groupBy: 'submarket' } : { ...common, operation: 'trend' });
    }
    case 'query_transaction_summary':
    case 'query_transaction_records': {
      const p = toolSchemas[name].parse(input);
      if (!p.from || !p.to) throw new Error('PERIOD_REQUIRED');
      const details = name === 'query_transaction_records';
      return queryTransactions(context, {
        source: p.source ?? 'combined', from: p.from, to: p.to, mode: details ? 'details' : 'aggregate',
        groupBy: details ? 'total' : 'groupBy' in p ? p.groupBy : undefined,
        submarkets: p.submarkets?.map(canonicalBusinessSubmarket), buildingIds: p.buildingIds, industries: p.industries,
        sort: p.sort, direction: p.direction, topN: p.limit ?? (details ? 10 : 50),
      }, { category: p.category, districts: p.districts, includeRecordMetadata: details });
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
