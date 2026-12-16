import type { QueryResult } from '@/src/lib/business-core';
import type { INDUSTRY_OPTIONS } from '@/src/app/lease-submission/schemas/leaseTransactionSchema';
import { englishPitchCopy } from '@/src/lib/pitch-v2/localized-copy';
import { TOOL_LABELS } from '../tool-labels';
import type { Edition } from './commercialExcel';
import { localizeBrochureCharge } from './publicBrochureCharge';

export { commercialUnitLabel } from '../deliveryUnits';

const columns: Record<string, string> = {
  name: 'Building', submarket: 'Submarket', grade: 'Building Grade', period: 'Period', group: 'Group',
  count: 'Count', area: 'Area', areaValidCount: 'Valid Area Records', value: 'Value',
  usedCount: 'Valid Observations', availableCount: 'Available Observations', coverage: 'Coverage',
  denominator: 'Denominator', ask: 'Asking Rent', rent: 'Net Effective Rent', vacancy: 'Vacancy Rate',
  netEffectiveRent: 'Net Effective Rent', totalArea: 'Total Floor Area', vacantArea: 'Vacant Floor Area',
  height: 'Building Height', floors: 'Floor Count', parking: 'Parking Spaces',
  base: 'Base Period', current: 'Current Period', difference: 'Difference', change: 'Change',
  baseUsedCount: 'Base Period Observations', currentUsedCount: 'Current Period Observations',
  baseDenominator: 'Base Period Denominator', currentDenominator: 'Current Period Denominator',
  bin: 'Range', outlier: 'Outlier', joint: 'Observations', rentChange: 'Rent Change', vacancyChange: 'Vacancy Change',
  faceMonthlyRent: 'Face Rent', managementFee: 'Service Charge', rentFreeMonths: 'Rent-Free Period',
  fitoutMonths: 'Additional Rent-Free Fit-Out Period', faceDailyRent: 'Daily Face Rent', paidRent: 'Base Rent Paid',
  totalManagementFee: 'Total Service Charges', fitoutNet: 'Fit-Out Cost Net of Allowance',
  deltaVsFirst: 'Difference vs. Option 1 (Negative = Savings)',
  nextFreeMonthSaving: 'Savings from One Additional Rent-Free Month',
  monthlyAvgOutlay: 'Average Monthly Occupancy Cost', rentFreeSaving: 'Rent-Free and Fit-Out Savings',
  effectiveDiscount: 'Rent-Free Discount', totalTermCost: 'Total Occupancy Cost',
  hvac: 'HVAC and After-Hours Charges', management: 'Service Charges and Coverage', delivery: 'Handover Standard',
  power: 'Power and Backup Supply', fitout: 'Fit-Out Period and Fees', security: 'Security and Access',
  elevator: 'Lifts', tenant: 'Occupier', building: 'Building', industry: 'Industry', expiry: 'Lease Expiry',
  expiryStart: 'Earliest Estimated Expiry', expiryEnd: 'Latest Estimated Expiry',
  detail: 'Sample Details', statistic: 'Statistic', alternatives: 'Verified Alternatives',
};

const literalLabels: Record<string, string> = {
  '方案 / 楼宇': 'Option / Building', '楼层数（来源口径）': 'Floor Count',
  '成交面积': 'Transacted Area', '成交笔数': 'Transaction Count', '净吸纳量': 'Net Absorption',
  '新增供应': 'New Supply', '净高与层高': 'Clear and Floor-to-Floor Heights', '车位与收费': 'Parking and Charges',
  '面积加权净有效租金': 'Area-Weighted Net Effective Rent', '净有效租金': 'Net Effective Rent',
  '空置率': 'Vacancy Rate', '总面积': 'Total Floor Area', '成交记录数': 'Transaction Count',
  '季度': 'Quarter', '子市场': 'Submarket', '成交面积区间': 'Transaction Size Band',
  '季度总面积': 'Quarterly Stock', '季度空置面积': 'Quarterly Vacant Area', '样本说明': 'Sample Notes',
};

const names: Record<string, string> = {
  国贸三期: 'China World Tower A', 北京银泰中心: 'Beijing Yintai Centre', 银泰中心: 'Beijing Yintai Centre',
  '北京 CBD': 'Beijing CBD', 其他: 'Other', 亦庄: 'Yizhuang', 亚奥: 'Asian Olympic Area',
  酒仙桥: 'Jiuxianqiao', '望京-酒仙桥': 'Wangjing–Jiuxianqiao', '望京—酒仙桥': 'Wangjing–Jiuxianqiao',
  奥体: 'Olympic Area', 东二环: 'East Second Ring Road', 西二环: 'West Second Ring Road', 东长安街: 'East Chang’an Avenue',
  甲级: 'Grade A', 超甲级: 'Premium Grade A', 乙级: 'Grade B', 产业园: 'Business Park',
};

const industryLabels = {
  能源化工: 'Energy and Chemicals',
  航空航天: 'Aerospace',
  制造业: 'Manufacturing',
  消费品: 'Consumer Goods',
  批发零售: 'Wholesale and Retail',
  物流运输: 'Logistics and Transportation',
  专业服务: 'Professional Services',
  汽车及零部件: 'Automotive and Parts',
  '酒店/餐饮/休闲娱乐': 'Hospitality, Food Service and Leisure',
  教育培训: 'Education and Training',
  '广告媒体/娱乐出版': 'Advertising, Media, Entertainment and Publishing',
  医疗健康: 'Healthcare',
  金融: 'Financial Services',
  '房地产/建筑工程': 'Real Estate and Construction',
  政府及公用事业: 'Government and Utilities',
  互联网软件与服务: 'Internet Software and Services',
  互联网硬件技术与设备: 'Internet Hardware and Equipment',
  军事工程: 'Defense Engineering',
  农林牧渔: 'Agriculture, Forestry and Fisheries',
} satisfies Record<(typeof INDUSTRY_OPTIONS)[number], string>;

const industryGroups = new Map([
  ...Object.entries(industryLabels),
  ['互联网', 'Internet Services'],
  ['科技', 'Technology'],
  ['科技与研发', 'Technology and R&D'],
  ['信息技术', 'Information Technology'],
  ['TMT', 'TMT'],
  ['金融业', industryLabels.金融],
  ['金融服务', industryLabels.金融],
  ['Finance', industryLabels.金融],
  ['消费零售', 'Consumer Goods and Retail'],
  ['房地产建筑', industryLabels['房地产/建筑工程']],
  ['房地产', 'Real Estate'],
  ['文娱传媒', 'Entertainment and Media'],
  ['物流', 'Logistics'],
]);

const categoryGroups = new Map([
  ['其他', 'Other'], ['其他行业', 'Other Industries'], ['未知', 'Unknown'],
  ['未注明', 'Not Specified'], ['未分类', 'Unclassified'],
]);

const marketGroups = new Map([
  ...Object.entries(names),
  ['CBD', 'CBD'], ['金融街', 'Financial Street'], ['丽泽', 'Lize'], ['中关村', 'Zhongguancun'],
  ['望京', 'Wangjing'], ['燕莎', 'Lufthansa Area'], ['东单', 'Dongdan'],
  ['办公', 'Office'], ['写字楼', 'Office'], ['全部获权样本', 'All Transactions in Scope'],
  ['无有效面积', 'Area Unavailable'], ['季度不确定', 'Quarter Uncertain'],
]);

function translationIndex(labels: ReadonlyMap<string, string>) {
  return new Map([...labels].flatMap(([zh, en]) => [[zh.toLowerCase(), en], [en.toLowerCase(), en]] as const));
}

const industryGroupText = translationIndex(industryGroups);
const categoryGroupText = translationIndex(categoryGroups);
const marketGroupText = translationIndex(marketGroups);

export function commercialGroupLabel(value: string, industry: boolean) {
  const normalized = value.normalize('NFKC').trim().replace(/\s*\/\s*/gu, '/');
  const key = normalized.toLowerCase();
  const known = industryGroupText.get(key) ?? categoryGroupText.get(key);
  if (known || industry) return known;
  if (/^20\d{2}-?Q[1-4]$/u.test(normalized)) return normalized;
  const areaBand = /^((?:\d[\d,]*[–-]<\d[\d,]*|≥\d[\d,]*))\s*m2$/iu.exec(normalized);
  return areaBand ? areaBand[1] + ' m²' : marketGroupText.get(key);
}

const brochureTermFields = new Set(['delivery', 'height', 'parking', 'power', 'fitout', 'security', 'elevator']);

const reportTitles: Record<string, readonly [string, string]> = {
  calculate_lease_economics: ['租期成本比较', 'Lease Economics Comparison'],
  compare_brochure_clauses: ['楼书条款比较', 'Building Brochure Terms Comparison'],
  search_buildings: ['候选楼宇筛选', 'Office Shortlist'],
  rank_buildings: ['候选楼宇比较', 'Office Shortlist Comparison'],
  compare_buildings: ['楼宇比较', 'Building Comparison'],
  lease_deals: ['办公租赁成交', 'Office Leasing Transactions'],
  aggregate_lease_deals: ['办公租赁成交', 'Office Leasing Transactions'],
  lease_expiry: ['租约到期概况', 'Lease Expiry Overview'],
};

export function commercialReportTitle(result: QueryResult, english: boolean) {
  const tool = typeof result.parameters.businessTool === 'string' ? result.parameters.businessTool : result.table.id;
  const specific = reportTitles[tool];
  if (specific) return specific[english ? 1 : 0];
  const englishTitle = /lease|deal|transaction|expir/i.test(tool) ? 'Office Leasing Activity'
    : /trend|time_series|quarter|market|compare_period/i.test(tool) ? 'Office Market Analysis'
      : /buildings|entities|catalog/i.test(tool) ? 'Office Building Comparison' : 'Commercial Real Estate Brief';
  return english ? englishTitle : TOOL_LABELS[tool as keyof typeof TOOL_LABELS] ?? '商办顾问简报';
}

export function commercialColumnLabel(column: { key: string; label: string }, english: boolean) {
  if (column.key === 'deltaVsFirst') {
    return english ? columns.deltaVsFirst : '较首方案差额（负为节省）';
  }
  if (!english) return column.label;
  // The first metric has an unprefixed key. Its label still carries the metric name.
  const field = /^(?:(rent|vacancy|totalArea)_)?(value|usedCount|availableCount|coverage|denominator|base|current|difference|change|(?:base|current)(?:UsedCount|Denominator))$/.exec(column.key);
  if (field) {
    const prefix = /^(面积加权净有效租金|净有效租金|租金|空置率|季度总面积|总面积)/u.exec(column.label)?.[1];
    const metric = prefix ? (prefix === '租金' ? columns.rent : literalLabels[prefix]) : columns[field[1]];
    const quarter = /\d{4}-?Q[1-4]/u.exec(column.label)?.[0];
    const periodValue = field[2] === 'base' || field[2] === 'current';
    if (metric) {
      const detail = field[2] === 'value' || (quarter && periodValue) ? undefined : columns[field[2]];
      return [metric, quarter, detail].filter(Boolean).join(' · ');
    }
    if (quarter && periodValue) return quarter;
  }
  if (!/\p{Script=Han}/u.test(column.label)) return column.label;
  const periodMetric = /^(\d{4})-?Q([1-4])\/(rent|vacancy|totalArea)$/.exec(column.key);
  if (periodMetric) return `Q${periodMetric[2]} ${periodMetric[1]} ${columns[periodMetric[3]]}`;
  const totalTerm = /^(\d+)\s*个月/.exec(column.label);
  if (column.key === 'totalTermCost' && totalTerm) return `${totalTerm[1]}-Month Total Occupancy Cost`;
  return literalLabels[column.label] ?? columns[column.key]
    ?? englishPitchCopy(column.label) ?? 'Measure';
}

function englishPublicQuote(value: string) {
  const match = /^(\d[\d,.]*)\s*元((?:\s*\/\s*(?:平方米|平米|平|m2|月|年|天|日)){0,2})$/i.exec(value.normalize('NFKC'));
  return match && 'CNY ' + match[1] + match[2].replace(/\s+/g, '')
    .replace(/平方米|平米|平|m2/gi, 'm²').replace(/月/g, 'mo').replace(/年/g, 'yr').replace(/天|日/g, 'day');
}

function referencePart(part: string) {
  if (/^(?:模拟|示意|样例)楼书$/.test(part)) return 'Illustrative brochure';
  if (part === '楼书') return 'Building brochure';
  if (part === '物业管理') return 'Property management';
  if (part === '加时空调') return 'After-hours HVAC';
  const position = part.replace(/^(?:第\s*)?([\d–-]+)\s*页$/u, 'p. $1')
    .replace(/^(?:第\s*)?行\s*([\d–-]+)$/u, 'line $1').replace(/^第\s*([\d–-]+)\s*行$/u, 'line $1');
  return names[position] ?? englishPitchCopy(position);
}

function localizedCharge(key: 'management' | 'hvac', value: string) {
  // Internal matrix cells append one or more source labels after the full clause.
  const attributed = /^([\s\S]+?)[（(]([^()（）]+)[）)]$/u.exec(value);
  if (!attributed) return localizeBrochureCharge(key, value);
  const charge = localizeBrochureCharge(key, attributed[1].trim());
  if (!charge) return;
  const labels = [];
  for (const source of attributed[2].split(/[;；]/u)) {
    const parts = source.trim().split(/\s*[·/]\s*/u).map(referencePart);
    if (parts.some(part => !part)) return;
    labels.push(parts.join(' · '));
  }
  return charge + ' (' + labels.join('; ') + ')';
}

export function commercialCellText(value: string, key: string, english: boolean, fallback = '—', edition: Edition = 'client') {
  if (!english) return value;
  const normalized = value.trim();
  if (key === 'ask') return englishPublicQuote(normalized) || englishPitchCopy(normalized, fallback)!;
  if (key === 'management' || key === 'hvac') {
    return localizedCharge(key, normalized) ?? (edition === 'internal' || !/\p{Script=Han}/u.test(normalized) ? value : fallback);
  }
  const originalWhenUntranslated = edition === 'internal' && brochureTermFields.has(key);
  return names[normalized] ?? englishPitchCopy(normalized, originalWhenUntranslated ? value : fallback)!;
}

export function commercialBrochureReference(title: string, location: string | undefined, english: boolean) {
  if (!english) return [title, location].filter(Boolean).join(' · ');
  const englishTitle = title.split(' · ').map(referencePart).filter(Boolean).join(' · ');
  const englishLocation = location?.split(/\s*[·/]\s*/u).map(referencePart).filter(Boolean).join(' · ');
  return [englishTitle || 'Building brochure', englishLocation].filter(Boolean).join(' · ');
}
