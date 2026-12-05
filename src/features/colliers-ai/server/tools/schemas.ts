import { z } from 'zod';
import { leasePlanSchema, profileFieldNames, quarterSchema } from '@/src/lib/business-core';
import { hybridSearchInputSchema, knowledgeFiltersSchema, passageReadInputSchema } from '@/src/lib/shared-intelligence/knowledge';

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

export const toolSchemas = {
  search_knowledge_base: z.strictObject({
    query: hybridSearchInputSchema.shape.query, ...knowledgeFiltersSchema.pick({ buildingIds: true, submarkets: true, documentTypes: true }).shape,
    extraQueries: z.array(z.string().trim().min(1).max(200)).min(1).max(3).optional().describe('需要对照其他条款时，逐项提供补充检索词。'),
    limit: hybridSearchInputSchema.shape.limit.unwrap().optional(),
  }),
  read_knowledge_passage: passageReadInputSchema.pick({ documentId: true, chunkId: true, expectedSourceSha256: true })
    .partial({ expectedSourceSha256: true }),
  resolve_entities: z.strictObject({ name: z.string().trim().min(1).max(100), kind: z.enum(['building', 'submarket']), submarket: z.string().trim().min(1).max(80).optional() }),
  search_buildings: z.strictObject({ ...scope, ...followup, period: quarterSchema.optional(), limit: limit.optional(),
    minArea: z.number().min(0).max(1e9).optional().describe('同季度总面积下限，平方米'),
    maxArea: z.number().min(0).max(1e9).optional(),
    minRent: z.number().min(0).max(1e6).optional().describe('同季度净有效租金下限，元/平方米/月'),
    maxRent: z.number().min(0).max(1e6).optional() }),
  get_building_profile: z.strictObject({ building_id: z.uuid(), fields: z.array(z.enum(profileFieldNames)).min(1).max(29).optional() }),
  compare_buildings: z.strictObject({
    building_ids: z.array(z.uuid()).min(2).max(10).refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length),
    period: quarterSchema.optional(), fields: z.array(z.enum(profileFieldNames)).min(1).max(20).optional(),
  }),
  query_submarket_profile: z.strictObject({ submarkets: names.optional() }),
  query_future_supply: z.strictObject({ submarkets: names.optional(),
    source: z.enum(['catalog', 'submitted_quarter', 'latest_submitted']).optional(), period: quarterSchema.optional(), limit: limit.optional() }),
  search_research_reports: z.strictObject({ query: z.string().trim().min(1).max(200).optional(),
    reportType: z.enum(['all', 'quarterly', 'occupier']).optional(), edition: z.string().trim().min(1).max(20).optional() }),
  rank_buildings: z.strictObject({ ...scope, ...followup, field: fields.optional(), period: quarterSchema.optional(), direction: z.enum(['asc', 'desc']).optional(), limit: limit.optional() }),
  query_market_metrics: z.strictObject({ ...market, metrics: metrics.optional().describe('同时查询多个指标时使用，优先于 metric。'), period: quarterSchema.optional() }),
  query_market_trend: z.strictObject({ ...market, start: quarterSchema, end: quarterSchema, mode: z.enum(['per_period', 'paired']).optional() }),
  check_period_coverage: z.strictObject({ ...market, metrics: metrics.optional(), period: quarterSchema.optional() }),
  query_transaction_summary: z.strictObject({ ...leases, groupBy: leasePlanSchema.shape.groupBy.optional(), sort: leasePlanSchema.shape.sort.optional() }),
  query_transaction_records: z.strictObject({ ...leases, sort: z.enum(['area', 'period']).optional() }),
  query_inventory: z.strictObject({ building_id: z.uuid() }),
  query_floor_info: z.strictObject({ building_id: z.uuid() }),
  get_building_assets: z.strictObject({ building_id: z.uuid() }),
};

export const mapGroupTools = ['search_buildings', 'rank_buildings', 'compare_buildings', 'query_market_metrics', 'query_market_trend',
  'check_period_coverage', 'query_transaction_summary', 'query_transaction_records'] as const;
export const mapSingleTools = ['get_building_profile', 'query_inventory', 'query_floor_info', 'get_building_assets'] as const;

export const BUSINESS_TOOL_COUNT = Object.keys(toolSchemas).length;
export type ToolName = keyof typeof toolSchemas | 'query_map_selection';
export type ToolInput = Record<string, unknown>;
