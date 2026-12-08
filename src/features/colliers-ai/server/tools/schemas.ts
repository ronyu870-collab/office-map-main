import { z } from 'zod';
import { leasePlanSchema, profileFieldNames, quarterSchema } from '@/src/lib/business-core';
import { hybridSearchInputSchema, knowledgeFiltersSchema, passageReadInputSchema } from '@/src/lib/shared-intelligence/knowledge';
import { quarterKey } from '@/src/lib/intelligence/query/contracts';

const names = z.array(z.string().trim().min(1).max(80)).min(1).max(20);
const buildingIds = z.array(z.uuid()).min(1).max(20);
const fields = z.enum(['height', 'floors', 'parking', 'totalArea', 'vacantArea', 'netEffectiveRent']);
const metric = z.enum(['rent', 'vacancy', 'totalArea']);
const metrics = z.array(metric).min(1).max(3);
const limit = z.number().int().min(1).max(100);
const scope = {
  submarkets: names.optional(), districts: names.optional(), buildingIds: buildingIds.optional(),
  grade: z.enum(['a', 'b', 'park']).optional().describe('a 为甲级（含超甲级），b 为乙级，park 为产业园'),
};
const followup = { inherit: z.boolean().optional().describe('同主题追问为 true，只覆盖本次传入的筛选项。同主题若要求移除某筛选项，用 reset。'),
  reset: z.array(z.enum(['submarkets', 'districts', 'buildingIds', 'grade', 'period', 'metric', 'metrics', 'from', 'to', 'category', 'industries', 'minArea', 'maxArea', 'minRent', 'maxRent'])).max(15).optional() };
const market = { ...scope, ...followup, metric: metric.optional() };
const leases = {
  ...followup, source: leasePlanSchema.shape.source.optional(), from: leasePlanSchema.shape.from.optional(), to: leasePlanSchema.shape.to.optional(),
  submarkets: names.optional(), districts: names.optional(), buildingIds: buildingIds.optional(),
  category: z.enum(['office', 'business_park']).optional(), industries: names.optional(), limit: limit.optional(),
  direction: z.enum(['asc', 'desc']).optional(),
};
const namedBuildings = z.array(z.uuid()).min(2).max(10)
  .refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length);
const brochureTopic = z.enum(['hvac', 'height', 'management', 'delivery', 'parking', 'power', 'fitout', 'security', 'elevator']);
export type BrochureTopic = z.infer<typeof brochureTopic>;
const brochureTopics = z.array(brochureTopic).min(1).max(brochureTopic.options.length)
  .refine(topics => new Set(topics).size === topics.length)
  .default(['hvac', 'height', 'management', 'delivery', 'parking'])
  .describe('hvac 空调及加时费、height 净高、management 物业费、delivery 交付、parking 车位、power 电力、fitout 装修、security 安防、elevator 电梯');
const comparisonPeriods = z.array(quarterSchema).min(2).max(8)
  .refine(periods => new Set(periods.map(quarterKey)).size === periods.length);
const comparisonShape = {
  period: quarterSchema.optional(), periods: comparisonPeriods.optional(),
  start: quarterSchema.optional(), end: quarterSchema.optional(),
  fields: z.array(z.enum(profileFieldNames)).min(1).max(20).optional(),
};
const comparisonBase = z.strictObject(comparisonShape);
function validComparisonWindow(input: z.infer<typeof comparisonBase>) {
  if (!input.periods && !input.start && !input.end) return true;
  if (input.period || new Set(input.fields).size > 10) return false;
  if (input.periods) return !input.start && !input.end;
  if (!input.start || !input.end) return false;
  const span = (input.end.year - input.start.year) * 4 + input.end.quarter - input.start.quarter;
  return span >= 1 && span <= 7;
}
const comparisonError = '指定单季度或 2 至 8 个季度，跨季时最多附查 10 项楼宇档案。';
export const comparisonOptions = comparisonBase.refine(validComparisonWindow, comparisonError);
const area = z.number().min(0).max(1e9);
const statisticalScope = { ...scope, ...followup, period: quarterSchema };

export const toolSchemas = {
  search_knowledge_base: z.strictObject({
    query: hybridSearchInputSchema.shape.query, ...knowledgeFiltersSchema.pick({ buildingIds: true, submarkets: true, documentTypes: true }).shape,
    extraQueries: z.array(z.string().trim().min(1).max(200)).min(1).max(3).optional().describe('需要对照其他条款时，逐项提供补充检索词。'),
    limit: hybridSearchInputSchema.shape.limit.unwrap().optional(),
  }),
  read_knowledge_passage: passageReadInputSchema.pick({ documentId: true, chunkId: true, expectedSourceSha256: true })
    .partial({ expectedSourceSha256: true }),
  compare_brochure_clauses: z.strictObject({ buildingIds: namedBuildings, topics: brochureTopics }),
  resolve_entities: z.strictObject({ name: z.string().trim().min(1).max(100), kind: z.enum(['building', 'submarket']), submarket: z.string().trim().min(1).max(80).optional() }),
  search_buildings: z.strictObject({ ...scope, ...followup, period: quarterSchema.optional(), limit: limit.optional(),
    minArea: z.number().min(0).max(1e9).optional().describe('同季度总面积下限，平方米'),
    maxArea: z.number().min(0).max(1e9).optional(),
    minRent: z.number().min(0).max(1e6).optional().describe('同季度净有效租金下限，元/平方米/月'),
    maxRent: z.number().min(0).max(1e6).optional() }),
  get_building_profile: z.strictObject({ building_id: z.uuid(), fields: z.array(z.enum(profileFieldNames)).min(1).max(29).optional() }),
  compare_buildings: z.strictObject({ ...comparisonShape, building_ids: namedBuildings }).refine(validComparisonWindow, comparisonError),
  query_submarket_profile: z.strictObject({ submarkets: names.optional() }),
  query_future_supply: z.strictObject({ submarkets: names.optional(),
    source: z.enum(['catalog', 'submitted_quarter', 'latest_submitted']).optional(), period: quarterSchema.optional(), limit: limit.optional() }),
  search_research_reports: z.strictObject({ query: z.string().trim().min(1).max(200).optional(),
    reportType: z.enum(['all', 'quarterly', 'occupier']).optional(), edition: z.string().trim().min(1).max(20).optional() }),
  rank_buildings: z.strictObject({ ...scope, ...followup, field: fields.optional(), period: quarterSchema.optional(), direction: z.enum(['asc', 'desc']).optional(), limit: limit.optional() }),
  query_market_metrics: z.strictObject({ ...market, metrics: metrics.optional().describe('同时查询多个指标时使用，优先于 metric。'), period: quarterSchema.optional() }),
  query_market_trend: z.strictObject({ ...market, start: quarterSchema, end: quarterSchema, mode: z.enum(['per_period', 'paired']).optional() }),
  query_building_distribution: z.strictObject({ ...statisticalScope, metric: z.enum(['rent', 'vacancy']),
    building_id: z.uuid().optional().describe('指定查看分位梯队的楼宇；不会缩小基准样本。') }),
  query_rent_vacancy_relationship: z.strictObject({ ...statisticalScope }),
  query_lease_expiry_leads: z.strictObject({
    submarkets: names.optional(), buildingIds: buildingIds.optional(), industries: names.optional(), minArea: area.optional(), maxArea: area.optional(),
    months: z.number().int().min(1).max(12).optional(), includeAlternatives: z.boolean().optional(), limit: limit.max(50).optional(),
  }).refine(p => p.minArea === undefined || p.maxArea === undefined || p.minArea <= p.maxArea),
  check_period_coverage: z.strictObject({ ...market, metrics: metrics.optional(), period: quarterSchema.optional() }),
  query_transaction_summary: z.strictObject({ ...leases, groupBy: leasePlanSchema.shape.groupBy.optional(), sort: leasePlanSchema.shape.sort.optional() }),
  query_transaction_records: z.strictObject({ ...leases, sort: z.enum(['area', 'period']).optional() }),
  query_inventory: z.strictObject({ building_id: z.uuid() }),
  query_floor_info: z.strictObject({ building_id: z.uuid() }),
  get_building_assets: z.strictObject({ building_id: z.uuid() }),
};

export const mapComparisonTools = ['compare_buildings', 'compare_brochure_clauses'] as const;
export const mapGroupTools = ['search_buildings', 'rank_buildings', ...mapComparisonTools, 'query_market_metrics', 'query_market_trend',
  'query_building_distribution', 'query_rent_vacancy_relationship', 'query_lease_expiry_leads',
  'check_period_coverage', 'query_transaction_summary', 'query_transaction_records'] as const;
export const mapSingleTools = ['get_building_profile', 'query_inventory', 'query_floor_info', 'get_building_assets'] as const;

export const COLLIERS_AI_TOOL_NAMES = Object.keys(toolSchemas) as readonly (keyof typeof toolSchemas)[];
export const BUSINESS_TOOL_COUNT = COLLIERS_AI_TOOL_NAMES.length;
export type ToolName = keyof typeof toolSchemas | 'query_map_selection';
export type ToolInput = Record<string, unknown>;
export type KnowledgeTool = 'search_knowledge_base' | 'read_knowledge_passage' | 'compare_brochure_clauses';
export function isKnowledgeTool(name: string): name is KnowledgeTool {
  return name === 'search_knowledge_base' || name === 'read_knowledge_passage' || name === 'compare_brochure_clauses';
}
