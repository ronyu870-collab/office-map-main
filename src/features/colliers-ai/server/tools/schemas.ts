import { z } from 'zod';
import { leasePlanSchema, profileFieldNames, quarterSchema } from '@/src/lib/business-core';

const names = z.array(z.string().trim().min(1).max(80)).min(1).max(20);
const buildingIds = z.array(z.uuid()).min(1).max(20);
const fields = z.enum(['height', 'floors', 'parking', 'totalArea', 'vacantArea', 'netEffectiveRent']);
const metric = z.enum(['rent', 'vacancy', 'totalArea']);
const limit = z.number().int().min(1).max(100);
const scope = {
  submarkets: names.optional(), districts: names.optional(), buildingIds: buildingIds.optional(),
  grade: z.enum(['a', 'b', 'park']).optional().describe('a 为甲级（含超甲级），b 为乙级，park 为产业园'),
};
const followup = { inherit: z.boolean().optional().describe('同主题追问为 true，只覆盖本次传入的筛选项。同主题若要求移除某筛选项，用 reset。'),
  reset: z.array(z.enum(['submarkets', 'districts', 'buildingIds', 'grade', 'period', 'metric', 'from', 'to', 'category', 'industries', 'minArea', 'maxArea', 'minRent', 'maxRent'])).max(15).optional() };
const market = { ...scope, ...followup, metric: metric.optional() };
const leases = {
  ...followup, source: leasePlanSchema.shape.source.optional(), from: leasePlanSchema.shape.from.optional(), to: leasePlanSchema.shape.to.optional(),
  submarkets: names.optional(), districts: names.optional(), buildingIds: buildingIds.optional(),
  category: z.enum(['office', 'business_park']).optional(), industries: names.optional(), limit: limit.optional(),
  direction: z.enum(['asc', 'desc']).optional(),
};

export const toolSchemas = {
  resolve_entities: z.strictObject({ name: z.string().trim().min(1).max(100), kind: z.enum(['building', 'submarket']), submarket: z.string().trim().min(1).max(80).optional() }),
  search_buildings: z.strictObject({ ...scope, ...followup, period: quarterSchema.optional(), limit: limit.optional(),
    minArea: z.number().min(0).max(1e9).optional().describe('同季度总面积下限，平方米'),
    maxArea: z.number().min(0).max(1e9).optional(),
    minRent: z.number().min(0).max(1e6).optional().describe('同季度净有效租金下限，元/平方米/月'),
    maxRent: z.number().min(0).max(1e6).optional() }),
  get_building_profile: z.strictObject({ building_id: z.uuid(), fields: z.array(z.enum(profileFieldNames)).min(1).max(29).optional() }),
  rank_buildings: z.strictObject({ ...scope, ...followup, field: fields.optional(), period: quarterSchema.optional(), direction: z.enum(['asc', 'desc']).optional(), limit: limit.optional() }),
  query_market_metrics: z.strictObject({ ...market, period: quarterSchema.optional() }),
  query_market_trend: z.strictObject({ ...market, start: quarterSchema, end: quarterSchema, mode: z.enum(['per_period', 'paired']).optional() }),
  check_period_coverage: z.strictObject({ ...market, period: quarterSchema.optional() }),
  query_transaction_summary: z.strictObject({ ...leases, groupBy: leasePlanSchema.shape.groupBy.optional(), sort: leasePlanSchema.shape.sort.optional() }),
  query_transaction_records: z.strictObject({ ...leases, sort: z.enum(['area', 'period']).optional() }),
  query_inventory: z.strictObject({ building_id: z.uuid() }),
  query_floor_info: z.strictObject({ building_id: z.uuid() }),
  get_building_assets: z.strictObject({ building_id: z.uuid() }),
};

export type ToolName = keyof typeof toolSchemas;
export type ToolInput = Record<string, unknown>;
