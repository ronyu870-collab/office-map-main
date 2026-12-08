export const TOOL_LABELS: Readonly<Record<string, string>> = {
  query_map_selection: '地图所选楼宇',
  search_knowledge_base: '知识库引用',
  compare_brochure_clauses: '楼书条款对比',
  read_knowledge_passage: '原文片段',
  resolve_entities: '实体识别',
  search_buildings: '楼宇筛选',
  get_building_profile: '楼宇档案',
  compare_buildings: '多楼行情对比',
  query_submarket_profile: '商圈专刊与画像',
  query_future_supply: '未来办公供应',
  search_research_reports: '研究报告检索',
  rank_buildings: '楼宇排名',
  query_market_metrics: '季度行情',
  query_market_trend: '市场趋势',
  query_building_distribution: '楼宇分布与分位',
  query_rent_vacancy_relationship: '租金与空置率关系',
  query_lease_expiry_leads: '租约到期线索',
  check_period_coverage: '季度覆盖核查',
  query_transaction_summary: '租赁成交汇总',
  query_transaction_records: '单笔租赁成交',
  query_inventory: '可租房源与销控',
  search_vacant_units: '跨楼空置房源检索',
  query_floor_info: '楼层与单元分布',
  get_building_assets: '楼宇项目资料',
  calculate_lease_economics: '租期成本与 TCO 试算',
};

export const TOOL_GROUPS = [
  { label: '楼宇与选址检索', tools: ['query_map_selection', 'resolve_entities', 'search_buildings', 'get_building_profile',
    'compare_buildings', 'rank_buildings', 'query_inventory', 'search_vacant_units', 'query_floor_info', 'get_building_assets'] },
  { label: '市场行情与趋势', tools: ['query_submarket_profile', 'query_future_supply', 'query_market_metrics',
    'query_market_trend', 'query_building_distribution', 'query_rent_vacancy_relationship', 'check_period_coverage'] },
  { label: '成交与商机线索', tools: ['query_transaction_summary', 'query_transaction_records', 'query_lease_expiry_leads'] },
  { label: '资料研报与报价试算', tools: ['search_research_reports', 'search_knowledge_base', 'compare_brochure_clauses',
    'read_knowledge_passage', 'calculate_lease_economics'] },
] as const;

export const COLLIERS_AI_TOOL_NAMES: readonly string[] = Object.keys(TOOL_LABELS);

/** Tools whose outputs contain tenant-level, unit-level, or internal operational records not eligible for client-ready export. */
export const INTERNAL_ONLY_EXPORT_TOOLS: ReadonlySet<string> = new Set([
  'query_transaction_records',
  'query_lease_expiry_leads',
  'query_stacking_plan',
  'query_inventory',
  'search_vacant_units',
  'query_floor_info',
]);
