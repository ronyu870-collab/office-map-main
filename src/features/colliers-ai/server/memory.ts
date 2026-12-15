import { getToolName, isToolUIPart, type UIMessage } from 'ai';
import type { EvidenceAccessPolicy } from '@/src/lib/business-core';
import type { DisclosureMode } from './disclosurePolicy';
import type { Turn } from './conversations';
import type { ToolReceipt } from './tools';
import { isKnowledgeTool, type ToolInput, type ToolName } from './tools/schemas';

export type BusinessState = { tool: ToolName; input: ToolInput; mapBound?: true };
export type EvidenceReference = {
  evidenceId: string; digest: string; permissionRevision: string; accessPolicy: EvidenceAccessPolicy;
};

export const businessSourceNames: Partial<Record<ToolName, string>> = {
  building_delivery: '楼宇交付与配套', search_buildings: '楼宇目录与季度指标', rank_buildings: '楼宇排名资料', get_building_profile: '楼宇档案',
  compare_buildings: '楼宇对比资料', query_submarket_profile: '商圈专刊', query_future_supply: '未来供应资料',
  search_research_reports: '研究报告', query_market_metrics: '季度指标库', query_market_trend: '季度指标库',
  query_building_distribution: '季度楼宇分布', query_rent_vacancy_relationship: '同季租金与空置率样本',
  query_lease_expiry_leads: '租约到期线索',
  check_period_coverage: '季度覆盖核查', query_transaction_summary: '租赁成交台账', query_transaction_records: '租赁成交台账',
  query_inventory: '楼层销控', search_vacant_units: '楼层销控', query_floor_info: '楼层资料',
  query_map_selection: '地图选区资料', get_building_assets: '项目资料目录',
  calculate_lease_economics: '租期成本试算',
};

const englishBusinessSourceNames: Partial<Record<ToolName, string>> = {
  building_delivery: 'Building Handover and Amenities', search_buildings: 'Building Directory and Quarterly Metrics',
  rank_buildings: 'Building Rankings', get_building_profile: 'Building Profiles', compare_buildings: 'Building Comparison',
  query_submarket_profile: 'Submarket Profile', query_future_supply: 'Office Supply Pipeline',
  search_research_reports: 'Research Reports', query_market_metrics: 'Quarterly Market Data', query_market_trend: 'Quarterly Market Data',
  query_building_distribution: 'Quarterly Building Distribution',
  query_rent_vacancy_relationship: 'Quarterly Rent and Vacancy Sample', query_lease_expiry_leads: 'Lease Expiry Records',
  check_period_coverage: 'Quarterly Data Coverage', query_transaction_summary: 'Lease Transaction Register',
  query_transaction_records: 'Lease Transaction Register', query_inventory: 'Leasing Availability Schedule',
  search_vacant_units: 'Leasing Availability Schedule', query_floor_info: 'Floor Register',
  query_map_selection: 'Selected Properties', get_building_assets: 'Building Document Register',
  calculate_lease_economics: 'Lease Cost Estimate',
};

export function businessSourceName(tool: ToolName, english = false): string | undefined {
  return (english ? englishBusinessSourceNames : businessSourceNames)[tool];
}

const families: Partial<Record<ToolName, string>> = {
  query_market_metrics: 'market', check_period_coverage: 'market', query_market_trend: 'market',
  query_transaction_summary: 'lease', query_transaction_records: 'lease',
  search_buildings: 'buildings', rank_buildings: 'buildings',
  search_vacant_units: 'vacantUnits',
  query_building_distribution: 'distribution', query_rent_vacancy_relationship: 'relationship',
};
const sharedScope = ['submarkets', 'districts', 'buildingIds', 'grade', 'period'];
const sharedKeys: Record<string, string[]> = {
  market: [...sharedScope, 'metric', 'metrics'], buildings: sharedScope,
  lease: ['source', 'from', 'to', 'submarkets', 'districts', 'buildingIds', 'category', 'industries', 'minArea', 'maxArea', 'direction', 'limit'],
};

export function inheritBusinessState(tool: ToolName, input: ToolInput, prior?: BusinessState): ToolInput {
  const { inherit, reset, ...explicit } = input;
  if (!inherit || !prior || !families[tool] || families[tool] !== families[prior.tool]) return explicit;
  const keys = tool === prior.tool ? Object.keys(prior.input) : sharedKeys[families[tool]];
  const removed = Array.isArray(reset) ? reset : [];
  const inherited = Object.fromEntries(keys.filter(key => Object.hasOwn(prior.input, key) && !removed.includes(key))
    .map(key => [key, prior.input[key]]));
  if (families[tool] === 'lease') delete inherited.source;
  if ('metric' in explicit || 'metrics' in explicit || removed.some(key => key === 'metric' || key === 'metrics')) {
    delete inherited.metric;
    delete inherited.metrics;
  }
  if (tool === 'query_market_trend') {
    delete inherited.period;
    if (Array.isArray(inherited.metrics)) {
      const metrics = [...new Set(inherited.metrics)];
      if (metrics.length > 1) {
        inherited.metrics = metrics;
        delete inherited.metric;
      } else {
        inherited.metric = metrics[0] ?? inherited.metric;
        delete inherited.metrics;
      }
    }
  }
  if (tool === 'query_market_metrics' || tool === 'check_period_coverage') {
    delete inherited.start; delete inherited.end; delete inherited.mode;
  }
  if (Object.hasOwn(explicit, 'submarkets') && !Object.hasOwn(explicit, 'buildingIds')) delete inherited.buildingIds;
  if (Object.hasOwn(explicit, 'districts') && !Object.hasOwn(explicit, 'buildingIds')) delete inherited.buildingIds;
  return { ...inherited, ...explicit };
}

/** History text is retained for conversational continuity. Past tool parts are
 * reconstructed from trusted results for the UI and never copied to provider prompts. */
export function conversationMemory(messages: UIMessage[]) {
  const firstKnowledgeReply = messages.findIndex(message => message.role === 'assistant'
    && message.parts.some(part => {
      if (!isToolUIPart(part)) return false;
      const name = getToolName(part);
      return isKnowledgeTool(name) || name === 'get_building_assets' || name === 'query_inventory';
    }));
  const start = Math.max(0, messages.length - 16);
  return messages.slice(start).flatMap((message, offset) => {
    // A saved reply and its later summaries can quote a passage that did not
    // pass disclosure for this request. Current knowledge tools re-read it instead.
    if (message.role === 'assistant' && (firstKnowledgeReply >= 0 && start + offset >= firstKnowledgeReply
      || message.parts.some(part => isToolUIPart(part) && getToolName(part) === 'search_vacant_units'))) return [];
    const parts = message.parts.filter(part => part.type === 'text');
    return parts.length ? [{ id: message.id, role: message.role, parts }] : [];
  });
}

const filterKeys = new Set([...sharedScope, ...sharedKeys.lease, 'building_id', 'building_ids', 'fields', 'metric', 'metrics',
  'start', 'end', 'periods', 'mode', 'groupBy', 'sort', 'field', 'minArea', 'maxArea', 'minRent', 'maxRent', 'edition', 'reportType',
  'minUnitArea', 'maxUnitArea', 'minFloorVacantArea', 'officeOnly', 'includeUnverified']);
const buildingResultTools = new Set<ToolName>(['search_buildings', 'rank_buildings', 'compare_buildings', 'get_building_profile', 'resolve_entities']);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sourceLimit = 8;

export function citationLabel(name: string) {
  return name.replace(/[〔〕\r\n]/g, ' ').trim().slice(0, 180);
}

function checkedBuildings(receipt: ToolReceipt) {
  if (!buildingResultTools.has(receipt.name) || receipt.name === 'resolve_entities'
    && (receipt.input.kind !== 'building' || !['exact', 'short_name'].includes(String(receipt.result?.parameters.resolution)))) return [];
  return (receipt.result?.table.rows ?? []).slice(0, 12).flatMap(({ entityId, cells }) => uuid.test(entityId) ? [{
    id: entityId, ...(cells.name?.kind === 'text' && { name: cells.name.value.slice(0, 80) }),
  }] : []);
}

export function workingScope(active: BusinessState | undefined) {
  return active && !active.mapBound ? {
    tool: active.tool, filters: Object.fromEntries(Object.entries(active.input).filter(([key]) => filterKeys.has(key))),
  } : undefined;
}

/** Reconstruct only bounded scope and pointers from trusted, restored history. */
export function structuredWorkingState(turns: readonly Turn[], active: BusinessState | undefined,
  disclosure: DisclosureMode, permissionRevision: string, english = false) {
  const scope = workingScope(active);
  if (disclosure === 'strict') return scope ? { scope } : undefined;
  const recent = turns.slice(-4).filter(turn => !turn.businessState?.mapBound);
  const receipts = recent.flatMap(turn => turn.evidence).filter(receipt =>
    !isKnowledgeTool(receipt.name) && receipt.evidence.length > 0
    && receipt.evidence.every(item => item.accessPolicy.permissionRevision === permissionRevision));
  const newest = receipts.slice(-8).reverse();
  const buildings = [...new Map(newest.flatMap(checkedBuildings).map(building => [building.id, building])).values()].slice(0, 12);
  const periods = [...new Map(newest.flatMap(receipt => [receipt.input.period, receipt.input.start, receipt.input.end,
    ...receipt.evidence.slice(0, 3).map(item => item.period)])
    .filter(period => period != null).map(period => [JSON.stringify(period), period])).values()].slice(0, 4);
  const sources = [...new Set(newest.map(receipt => businessSourceName(receipt.name, english)).filter(Boolean))].slice(0, sourceLimit);
  if (!scope && !buildings.length && !periods.length && !sources.length) return undefined;
  return { scope, buildings, periods, sources };
}
