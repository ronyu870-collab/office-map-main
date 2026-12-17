import { z } from 'zod';
import { leasePlanSchema, profileFieldNames, quarterSchema } from '@/src/lib/business-core';
import { hybridSearchInputSchema, knowledgeFiltersSchema, passageReadInputSchema } from '@/src/lib/shared-intelligence/knowledge';
import { quarterKey } from '@/src/lib/business-core/queries/contracts';
import { Decimal } from '@/src/lib/business-core/queries/decimal';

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
  reset: z.array(z.enum(['submarkets', 'districts', 'buildingIds', 'grade', 'period', 'metric', 'metrics', 'from', 'to', 'category', 'industries', 'minArea', 'maxArea', 'minRent', 'maxRent', 'minVacantArea', 'maxVacantArea', 'minVacancyPct', 'maxVacancyPct', 'minHeight', 'maxHeight', 'minFloors', 'minParking',
    'minUnitArea', 'maxUnitArea', 'minFloorVacantArea', 'officeOnly', 'includeUnverified'])).max(20).optional() };
const market = { ...scope, ...followup, metric: metric.optional() };
const leases = {
  minArea: leasePlanSchema.shape.minArea, maxArea: leasePlanSchema.shape.maxArea,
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
const vacantUnitBound = area.refine(value => Decimal.parse(value) !== null, '数值精度超出空置单元检索范围。');
const statisticalScope = { ...scope, ...followup, period: quarterSchema };

const leaseEconomicsOption = z.strictObject({
  label: z.string().trim().min(1).max(80).describe('方案或楼宇名称'),
  monthlyRentPerSqm: z.number().min(0).max(1e6).optional().describe('表观月租金，元/㎡/月（与 dailyRentPerSqm 二选一）'),
  dailyRentPerSqm: z.number().min(0).max(1e5).optional().describe('表观日租金，元/㎡/天，按 365/12 折算月租金（与 monthlyRentPerSqm 二选一）'),
  managementFeePerSqmMonth: z.number().min(0).max(1e5).optional().describe('物业费，元/㎡/月'),
  fitoutMonths: z.number().min(0).max(240).optional().describe('租期内另计的免租装修月数，与免租月数不重叠，物业费照付'),
  rentFreeMonths: z.number().min(0).max(240).optional().describe('免租期总月数，默认 0'),
  annualEscalationPct: z.number().min(0).max(30).refine(v => Math.abs(v * 10000 - Math.round(v * 10000)) < 1e-9, '年递增百分比最多保留四位小数').optional().describe('年租金递增百分比（如 3 表示每年递增 3%），默认 0'),
  fitoutAllowanceTotal: z.number().min(0).max(1e10).optional().describe('业主装修补贴总额（元），计入成本抵扣'),
  fitoutCostTotal: z.number().min(0).max(1e10).optional().describe('租户自付装修改造总额（元），计入总成本'),
}).refine(
  option => (option.monthlyRentPerSqm !== undefined) !== (option.dailyRentPerSqm !== undefined),
  '每个方案必须且只能提供 monthlyRentPerSqm 或 dailyRentPerSqm 其中之一。',
);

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
  search_buildings: z.strictObject({ ...scope,
    metro: z.string().trim().min(1).max(80).optional(),
    certification: z.string().trim().min(1).max(80).optional(),
    includeQuarter: z.boolean().optional(), ...followup, period: quarterSchema.optional(), limit: limit.optional(),
    minArea: z.number().min(0).max(1e9).optional().describe('同季度总面积下限，平方米'),
    maxArea: z.number().min(0).max(1e9).optional(),
    minRent: z.number().min(0).max(1e6).optional().describe('同季度净有效租金下限，元/平方米/月'),
    maxRent: z.number().min(0).max(1e6).optional(),
    minVacantArea: z.number().min(0).max(1e9).optional().describe('同季度空置面积下限，平方米'),
    maxVacantArea: z.number().min(0).max(1e9).optional(),
    minVacancyPct: z.number().min(0).max(100).optional().describe('同季度空置率下限，百分数 0–100（如 15 表示 15%）'),
    maxVacancyPct: z.number().min(0).max(100).optional().describe('同季度空置率上限，百分数 0–100（如 15 表示 15%）'),
    minHeight: z.number().min(0).max(2000).optional().describe('建筑高度下限，米'),
    maxHeight: z.number().min(0).max(2000).optional(),
    minFloors: z.number().int().min(1).max(300).optional().describe('地上/总楼层数下限'),
    minParking: z.number().int().min(0).max(50000).optional().describe('车位数下限') }),
  building_delivery: z.strictObject({ buildingIds }),
  get_building_profile: z.strictObject({ building_id: z.uuid(), fields: z.array(z.enum(profileFieldNames)).min(1).max(profileFieldNames.length).optional() }),
  compare_buildings: z.strictObject({ ...comparisonShape, fullProfile: z.boolean().optional(), building_ids: buildingIds.max(10).refine(ids => new Set(ids.map(id => id.toLowerCase())).size === ids.length) }).refine(validComparisonWindow, comparisonError),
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
  query_transaction_summary: z.strictObject({ ...leases, groupBy: leasePlanSchema.shape.groupBy.removeDefault().optional(), sort: leasePlanSchema.shape.sort.removeDefault().optional() }),
  query_transaction_records: z.strictObject({ ...leases, sort: z.enum(['area', 'period']).optional() }),
  query_inventory: z.strictObject({ building_id: z.uuid() }),
  search_vacant_units: z.strictObject({
    ...scope, ...followup,
    minUnitArea: vacantUnitBound.optional().describe('单个空置单元的登记面积下限，平方米'),
    maxUnitArea: vacantUnitBound.optional().describe('单个空置单元的登记面积上限，平方米'),
    minFloorVacantArea: vacantUnitBound.optional().describe('同楼座同层的登记空置单元面积合计下限，平方米；用于查潜在同层拼租'),
    maxRent: vacantUnitBound.max(1e6).optional().describe('最新正式季度楼宇净有效租金上限，元/平方米/月'),
    officeOnly: z.boolean().optional().describe('默认 true，排除大堂、商业和停车楼层'),
    includeUnverified: z.boolean().optional().describe('默认 false；仅在明确要求时纳入未核验或来源审核未通过的记录'),
    sort: z.enum(['unitArea', 'floorVacantArea', 'rent', 'sourceDate']).optional(),
    direction: z.enum(['asc', 'desc']).optional(),
    limit: limit.max(50).optional().describe('默认返回 30 个单元'),
  }).refine(p => p.minUnitArea === undefined || p.maxUnitArea === undefined || p.minUnitArea <= p.maxUnitArea,
    { path: ['maxUnitArea'], message: '单元面积上限不能低于下限。' }),
  query_floor_info: z.strictObject({ building_id: z.uuid() }),
  get_building_assets: z.strictObject({ building_id: z.uuid() }),
  calculate_lease_economics: z.strictObject({
    areaSqm: z.number().min(1).max(1e6).describe('承租面积，平方米'),
    termMonths: z.number().int().min(1).max(240).default(36).describe('租期总月数，默认 36 个月'),
    options: z.array(leaseEconomicsOption).min(1).max(10).describe('待试算或横向对比的报价方案'),
  }).refine(
    input => input.options.every(option => {
      const free = Decimal.parse(option.rentFreeMonths ?? 0), fitout = Decimal.parse(option.fitoutMonths ?? 0);
      return !!free && !!fitout && free.add(fitout).compare(Decimal.parse(input.termMonths)!) <= 0;
    }),
    '免租期加装修期不能超过总租期月数。',
  ),
};

export const mapComparisonTools = ['compare_buildings', 'compare_brochure_clauses'] as const;
export const mapGroupTools = ['building_delivery', 'search_buildings', 'rank_buildings', ...mapComparisonTools, 'query_market_metrics', 'query_market_trend',
  'query_building_distribution', 'query_rent_vacancy_relationship', 'query_lease_expiry_leads', 'search_vacant_units',
  'check_period_coverage', 'query_transaction_summary', 'query_transaction_records'] as const;
export const mapSingleTools = ['get_building_profile', 'query_inventory', 'query_floor_info', 'get_building_assets'] as const;
export const mapContextTools = ['query_submarket_profile', 'query_future_supply', 'search_research_reports',
  'search_knowledge_base', 'read_knowledge_passage', 'calculate_lease_economics'] as const;

const buildingNames = names.max(10).optional().describe('楼宇标准名、英文名或曾用名，按顺序解析，重名时返回候选');
export const businessSchemas = {
  find_buildings_and_vacancies: z.strictObject({
    ...toolSchemas.search_buildings.omit({ includeQuarter: true }).shape,
    ...toolSchemas.search_vacant_units.shape, buildingNames, floors: z.boolean().optional(),
    focus: z.enum(['all', 'units', 'buildings']).optional().describe('默认查楼宇和核心交付；仅当需要逐套空置单元时用 units，全查用 all'),
  }),
  building_profile_and_compare: z.strictObject({
    ...toolSchemas.rank_buildings.shape, ...comparisonShape, buildingNames,
    assets: z.boolean().optional().describe('单楼档案默认附查实景资料；多楼对比仅在需要图片/资料时传 true'), rank: z.boolean().optional(),
  }).refine(validComparisonWindow, comparisonError),
  calculate_lease_economics: toolSchemas.calculate_lease_economics,
  market_trends_and_supply: z.strictObject({
    ...toolSchemas.query_market_metrics.shape, start: quarterSchema.optional(), end: quarterSchema.optional(),
    mode: toolSchemas.query_market_trend.shape.mode, source: toolSchemas.query_future_supply.shape.source,
    focus: z.enum(['all', 'metrics', 'trend', 'supply', 'profile']).optional().describe('单季指标用 metrics，区间走势用 trend，未来供应查 supply，商圈画像查 profile；仅明确要租空四象限与未来供应全套时才用 all'),
    building_id: z.uuid().optional(), byGrade: z.boolean().optional(),
  }).refine(p => Boolean(p.start) === Boolean(p.end), '请同时提供起止季度'),
  lease_deals_and_expiry: z.strictObject({
    ...toolSchemas.query_lease_expiry_leads.shape, ...toolSchemas.query_transaction_summary.shape, buildingNames,
    district: z.string().trim().min(1).max(80).optional(),
    details: z.boolean().optional().describe('按单笔面积或时间排序，同时返回筛选范围的整体结构'),
  }),
  brochure_and_research_kb: z.strictObject({
    ...toolSchemas.search_knowledge_base.shape, ...toolSchemas.search_research_reports.shape,
    ...toolSchemas.read_knowledge_passage.partial().shape, topics: brochureTopics.removeDefault().optional(), buildingNames,
    query: toolSchemas.search_knowledge_base.shape.query.optional(),
  }),
};
export type BusinessName = keyof typeof businessSchemas;
export const COLLIERS_AI_TOOL_NAMES = Object.keys(businessSchemas) as readonly BusinessName[];
export const BUSINESS_TOOL_COUNT = COLLIERS_AI_TOOL_NAMES.length;
export type ToolName = keyof typeof toolSchemas | 'query_map_selection';
export type ToolInput = Record<string, unknown>;
export type KnowledgeTool = 'search_knowledge_base' | 'read_knowledge_passage' | 'compare_brochure_clauses';
export function isKnowledgeTool(name: string): name is KnowledgeTool {
  return name === 'search_knowledge_base' || name === 'read_knowledge_passage' || name === 'compare_brochure_clauses';
}
