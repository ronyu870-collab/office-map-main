import { baselineComparator, baselineGrade } from '@/src/lib/buildings/baselineSort';
import { DEFAULT_SYSTEM_CONFIG, quarterlyAnomalies, submarketRank } from '@/src/lib/system-config/defaults';
/** Quarterly reporting only. Never writes back to submissions or historical metrics. */
export interface Period { year: number; quarter: number }
export interface MetricRow {
  id: string | number;
  building_id: string;
  record_year: number;
  record_quarter: number;
  created_at: string;
  updated_at?: string | null;
  total_area?: number | string | null;
  asking_rent?: number | string | null;
  management_fee?: number | string | null;
  face_rent?: number | string | null;
  rent_free_period?: number | string | null;
  net_effective_rent?: number | string | null;
  vacant_area?: number | string | null;
  vacancy_rate?: number | string | null;
  owner_user_id?: string | null;
  owner_user_name?: string | null;
  actual_operator_id?: string | null;
  actual_operator_name?: string | null;
  submission_source?: 'self' | 'admin_override';
  user_id?: string | null;
  user_name?: string | null;
  owner?: string | null;
  property_management?: string | null;
  notes?: string | null;
}
export interface Building {
  id: string;
  name: string;
  grade: string | null;
  submarket: string | null;
  sort_order?: number | null;
  district?: string | null;
  completion_year?: string | null;
  leasable_area?: number | string | null;
  owner?: string | null;
  property_management?: string | null;
  is_active?: boolean | null;
  project_type?: string | null;
  tracking_scope?: string | null;
  quarterly_reporting_enabled?: boolean | null;
}
export interface BuildingAssignmentInput {
  building_id: string;
  user_id: string;
}
export interface User {
  user_id: string;
  chinese_name?: string | null;
  full_name?: string | null;
  is_offboarded?: boolean | null;
}

export function formatUserDisplayName(
  user?: Pick<User, 'chinese_name' | 'full_name' | 'is_offboarded'> | null,
  fallback?: string | null,
): string {
  if (user?.is_offboarded) {
    const label = user.full_name?.trim() || user.chinese_name?.trim() || fallback?.trim() || '';
    return label ? `已离职人员（${label}）` : '已离职人员';
  }
  return user?.chinese_name?.trim() || user?.full_name?.trim() || fallback?.trim() || '';
}

export function createUserNameResolver(users: readonly User[]) {
  const byId = new Map<string, User>();
  const offboardedByName = new Map<string, string>();
  for (const u of users) {
    byId.set(u.user_id, u);
    if (u.is_offboarded) {
      const formatted = formatUserDisplayName(u);
      const cn = u.chinese_name?.trim();
      const en = u.full_name?.trim();
      if (cn) offboardedByName.set(cn, formatted);
      if (en) offboardedByName.set(en, formatted);
    }
  }
  const resolve = (userId?: string | null, rawName?: string | null): string => {
    if (userId) {
      const u = byId.get(userId);
      if (u) return formatUserDisplayName(u, rawName);
    }
    const trimmed = rawName?.trim() || '';
    if (trimmed && offboardedByName.has(trimmed)) {
      return offboardedByName.get(trimmed)!;
    }
    return trimmed;
  };
  const isOffboarded = (userId?: string | null): boolean => Boolean(userId && byId.get(userId)?.is_offboarded);
  return { byId, resolve, isOffboarded };
}
export type Grade = 'A' | 'B' | 'BP';
export const GRADES: { key: Grade; label: string }[] = [
  { key: 'A', label: '甲级写字楼' }, { key: 'B', label: '乙级写字楼' }, { key: 'BP', label: '产业园' },
];
const RAW_GRADE_LABELS: Record<string, string> = {
  P: '超甲级',
  A: '甲级',
  B: '乙级',
  BP: '产业园',
};

export const METHOD_NOTE = '本季按最新提交统计，未提交存量楼宇本季留空不补齐；环比对比上季全部数据，同比对比去年同期。租金按有效面积加权，空置率＝有效空置面积合计÷对应总面积，净吸纳量＝上季空置面积−本季空置面积（按双季均有空置数据的楼宇汇总）。';

export function previousPeriod(p: Period): Period {
  if (!Number.isInteger(p.year) || !Number.isInteger(p.quarter) || p.quarter < 1 || p.quarter > 4) throw new Error('季度无效');
  return p.quarter === 1 ? { year: p.year - 1, quarter: 4 } : { year: p.year, quarter: p.quarter - 1 };
}
export function yoyPeriod(p: Period): Period {
  if (!Number.isInteger(p.year) || !Number.isInteger(p.quarter) || p.quarter < 1 || p.quarter > 4) throw new Error('季度无效');
  return { year: p.year - 1, quarter: p.quarter };
}
export function periodLabel(p: Period) { return `${p.year} Q${p.quarter}`; }
export function finite(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export function gradeOf(value: string | null | undefined): Grade | null {
  return baselineGrade(value);
}
export function rawGradeLabel(value: string | null | undefined): string {
  const normalized = String(value ?? '').trim().toUpperCase();
  if (RAW_GRADE_LABELS[normalized]) return RAW_GRADE_LABELS[normalized];
  const g = baselineGrade(value);
  return g ? RAW_GRADE_LABELS[g] : '未分类';
}
// PostgreSQL timestamps can differ within a millisecond. Do not truncate that ordering.
function timestamp(value: string): [number, string] {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error('提交时间缺失或无效，无法确定最新记录');
  const fraction = (value.match(/:\d{2}\.(\d+)/)?.[1] ?? '').padEnd(9, '0');
  return [Math.floor(ms / 1000), fraction];
}
function compareTime(a: string, b: string): number {
  const aa = timestamp(a), bb = timestamp(b);
  return aa[0] - bb[0] || aa[1].localeCompare(bb[1]);
}
function compareId(a: string | number, b: string | number): number {
  const aa = String(a), bb = String(b);
  if (/^\d+$/.test(aa) && /^\d+$/.test(bb)) return aa.length - bb.length || aa.localeCompare(bb);
  return aa.localeCompare(bb);
}
/** Pick an entire record, across all submitters. Never backfill individual fields. */
export function latestRows(rows: MetricRow[], historical = false): MetricRow[] {
  const winners = new Map<string, MetricRow>();
  for (const row of rows) {
    if (!row.building_id || row.id == null) throw new Error('记录缺少楼宇或记录标识，无法去重');
    const time = historical ? row.updated_at || row.created_at : row.created_at;
    timestamp(time);
    const key = `${row.record_year}:${row.record_quarter}:${row.building_id}`;
    const old = winners.get(key);
    if (!old || (compareTime(time, historical ? old.updated_at || old.created_at : old.created_at) || (!historical && row.updated_at && old.updated_at ? compareTime(row.updated_at, old.updated_at) :
      !historical ? Number(!!row.updated_at) - Number(!!old.updated_at) : 0) || compareId(row.id, old.id)) > 0) winners.set(key, row);
  }
  return [...winners.values()];
}
export interface Evaluation { area: number | null; rent: number | null; vacant: number | null; vacancy: number | null; issues: string[] }
export function evaluate(row?: MetricRow, vacancyUnit: 'percent' | 'ratio' = 'percent', limits = DEFAULT_SYSTEM_CONFIG.anomaly_thresholds): Evaluation {
  if (!row) return { area: null, rent: null, vacant: null, vacancy: null, issues: [] };
  const a = finite(row.total_area), r = finite(row.net_effective_rent), v = finite(row.vacant_area);
  const area = a !== null && a > 0 ? a : null;
  const rent = area !== null && r !== null && r > 0 ? r : null;
  const vacant = area !== null && v !== null && v >= 0 && v <= area ? v : null;
  const vacancy = area !== null && vacant !== null ? vacant / area : null;
  const issues: string[] = [];
  if (area === null) issues.push('总面积缺失或无效');
  if (r === null || r <= 0) issues.push('净有效租金缺失或无效');
  if (v === null || v < 0) issues.push('空置面积缺失或无效');
  else if (area !== null && v > area) issues.push('空置面积超过总面积');
  for (const field of ['asking_rent','face_rent','management_fee','rent_free_period'] as const) {
    const n = finite(row[field]);
    if (row[field] != null && (n === null || n < 0 || (field === 'rent_free_period' && n > 36))) {
      issues.push(field === 'rent_free_period' ? '免租期应为 0 至 36 个月' : '报价、表面租金或物业费无效');
      break;
    }
  }
  const storedRate = finite(row.vacancy_rate);
  // building_metrics stores ratios; quarterly_submissions stores percentages. Never infer units from magnitude.
  const savedRate = storedRate === null ? null : vacancyUnit === 'ratio' ? storedRate * 100 : storedRate;
  if (savedRate === null || savedRate < 0 || savedRate > 100) issues.push('空置率缺失或无效');
  if (vacancy !== null && savedRate !== null && Math.abs(savedRate - vacancy * 100) > limits.vacancy_area_mismatch_pp + 1e-12) issues.push('填报空置率与面积不一致');
  return { area, rent, vacant, vacancy, issues };
}
export function rateChange(current: number | null, previous: number | null): number | null {
  return current !== null && previous !== null && previous > 0 ? (current - previous) / previous : null;
}
export function difference(current: number | null, previous: number | null): number | null {
  return current !== null && previous !== null ? current - previous : null;
}
export interface Detail {
  source: MetricRow; name: string; grade: Grade | null; gradeRaw: string; category: string; submarket: string; submitter: string; operator: string; order: number;
  values: Evaluation; previous?: MetricRow; previousValues: Evaluation; checks: string[]; warnings: string[];
}
export interface StockSummaryRow {
  buildingId: string;
  name: string;
  grade: Grade | null;
  gradeRaw: string;
  category: string;
  submarket: string;
  district: string;
  completionYear: string;
  totalArea: number | null;
  owner: string;
  propertyManagement: string;
  responsible: string;
  order: number;
  submitted: boolean;
  latest?: Detail;
  previous?: MetricRow;
  previousValues: Evaluation;
  checks: string[];
  warnings: string[];
}
export interface Aggregate {
  count: number; rentCount: number; vacancyCount: number;
  totalArea: number | null; vacantArea: number | null;
  rent: number | null; vacancy: number | null;
}
export interface MarketRow {
  name: string;
  current: Aggregate;
  previous: Aggregate;
  yoy: Aggregate;
  trackedCount: number;
  stockArea: number | null;
  netAbsorption: number | null;
  rentChange: number | null;
  vacancyChange: number | null;
  rentYoyChange: number | null;
  vacancyYoyChange: number | null;
  total: boolean;
}
export interface MarketGroup { key: Grade; label: string; rows: MarketRow[] }
export interface Report {
  period: Period;
  previous: Period;
  yoyPeriod: Period;
  capturedAt: string;
  raw: Detail[];
  latest: Detail[];
  stockSummary: StockSummaryRow[];
  prior: Detail[];
  yoy: Detail[];
  markets: MarketGroup[];
  city: MarketRow;
  currentIssueCount: number;
  previousIssueCount: number;
  unclassifiedCount: number;
}
export interface ReportInput {
  period: Period;
  submissions: MetricRow[];
  previousMetrics: MetricRow[];
  yoyMetrics?: MetricRow[];
  buildings: Building[];
  assignments?: BuildingAssignmentInput[];
  users: User[];
  capturedAt: string;
}
function sortDetails(a: Detail, b: Detail, orders: typeof DEFAULT_SYSTEM_CONFIG.submarket_order) {
  const row = (detail: Detail) => ({ ...detail, id: detail.source.building_id, sort_order: detail.order });
  return baselineComparator(orders)(row(a), row(b))
    || compareTime(b.source.created_at, a.source.created_at) || compareId(b.source.id, a.source.id);
}
function sortSummary(a: StockSummaryRow, b: StockSummaryRow, orders: typeof DEFAULT_SYSTEM_CONFIG.submarket_order) {
  const row = (item: StockSummaryRow) => ({ id: item.buildingId, name: item.name, grade: item.grade, submarket: item.submarket, sort_order: item.order });
  return baselineComparator(orders)(row(a), row(b));
}
export function aggregate(rows: Detail[]): Aggregate {
  let totalArea = 0, rentArea = 0, weightedRent = 0, vacantArea = 0, vacancyArea = 0, rentCount = 0, vacancyCount = 0;
  for (const { values: v } of rows) {
    totalArea += v.area ?? 0;
    if (v.area !== null && v.rent !== null) { rentArea += v.area; weightedRent += v.rent * v.area; rentCount++; }
    if (v.area !== null && v.vacant !== null) { vacancyArea += v.area; vacantArea += v.vacant; vacancyCount++; }
  }
  return {
    count: rows.length, rentCount, vacancyCount,
    totalArea: totalArea || null, vacantArea: vacancyCount ? vacantArea : null,
    rent: rentArea > 0 ? weightedRent / rentArea : null,
    vacancy: vacancyArea > 0 ? vacantArea / vacancyArea : null,
  };
}
function isTrackedStockBuilding(b: Building): boolean {
  if (b.is_active === false) return false;
  if (b.project_type != null && b.project_type !== 'stock') return false;
  if (b.tracking_scope != null && b.tracking_scope !== 'tracked') return false;
  if (b.quarterly_reporting_enabled === false) return false;
  return true;
}
function summarizeStock(rows: StockSummaryRow[]) {
  let stockArea = 0;
  let hasArea = false;
  let absorption = 0;
  let absorptionCount = 0;
  for (const row of rows) {
    if (row.totalArea !== null && row.totalArea > 0) {
      stockArea += row.totalArea;
      hasArea = true;
    }
    const currVac = row.latest?.values.vacant ?? null;
    const prevVac = row.previousValues.vacant;
    if (currVac !== null && prevVac !== null) {
      absorption += prevVac - currVac;
      absorptionCount++;
    }
  }
  return {
    trackedCount: rows.length,
    stockArea: hasArea ? stockArea : null,
    netAbsorption: absorptionCount > 0 ? absorption : null,
  };
}
export function buildReport(input: ReportInput, config = DEFAULT_SYSTEM_CONFIG): Report {
  const { submarket_order: orders, anomaly_thresholds: limits } = config;
  const previous = previousPeriod(input.period);
  const yoyTarget = yoyPeriod(input.period);
  const inPeriod = (r: MetricRow, p: Period) => r.record_year === p.year && r.record_quarter === p.quarter;
  const submissions = input.submissions.filter(r => inPeriod(r, input.period));
  const prior = latestRows(input.previousMetrics.filter(r => inPeriod(r, previous)), true);
  const yoyRaw = latestRows((input.yoyMetrics ?? []).filter(r => inPeriod(r, yoyTarget)), true);
  const previousByBuilding = new Map(prior.map(r => [r.building_id, r]));
  const buildingById = new Map(input.buildings.map(b => [b.id, b]));
  const userResolver = createUserNameResolver(input.users);
  const activeAssignedByBuilding = new Map<string, string[]>();
  const offboardedAssignedByBuilding = new Map<string, string[]>();
  for (const a of input.assignments ?? []) {
    if (!a.building_id || !a.user_id) continue;
    const name = userResolver.resolve(a.user_id, a.user_id);
    const targetMap = userResolver.isOffboarded(a.user_id)
      ? offboardedAssignedByBuilding
      : activeAssignedByBuilding;
    const list = targetMap.get(a.building_id) ?? [];
    if (!list.includes(name)) list.push(name);
    targetMap.set(a.building_id, list);
  }
  const detail = (source: MetricRow, compare: boolean, vacancyUnit: 'percent' | 'ratio' = 'percent'): Detail => {
    const b = buildingById.get(source.building_id), grade = gradeOf(b?.grade);
    const values = evaluate(source, vacancyUnit, limits), previousRow = compare ? previousByBuilding.get(source.building_id) : undefined;
    const checks = [...values.issues];
    const previousValues = evaluate(previousRow, 'ratio', limits);
    const rent = rateChange(values.rent, previousValues.rent);
    const vacancy = difference(values.vacancy, previousValues.vacancy);
    const anomalies = quarterlyAnomalies(rent === null ? null : Number((rent * 100).toFixed(10)),
      vacancy === null ? null : Number((vacancy * 100).toFixed(10)), limits);
    if (anomalies.rent) checks.push('租金环比变动达到 ' + limits.rent_qoq_pct + '%');
    if (anomalies.vacancy) checks.push('空置率环比变动达到 ' + limits.vacancy_pp_delta + ' 个百分点');
    const warnings: string[] = [];
    if (anomalies.rent) warnings.push('租金环比 '+formatRate(rent,true));
    if (anomalies.vacancy) warnings.push('空置率变化 '+formatRate(vacancy,true,true)+' 个百分点');
    if (!b) checks.push('楼宇资料缺失');
    else if (!grade) checks.push('楼宇类型未分类');
    if (!b?.submarket?.trim()) checks.push('子市场未分类');
    const submitter =
      userResolver.resolve(source.owner_user_id, source.owner_user_name)
      || (source.submission_source === 'admin_override'
        ? '未分配'
        : userResolver.resolve(source.user_id, source.user_name));
    const operator =
      userResolver.resolve(source.actual_operator_id, source.actual_operator_name)
      || userResolver.resolve(source.user_id, source.user_name);
    return { source, name: b?.name || source.building_id, grade, gradeRaw: rawGradeLabel(b?.grade),
      category: GRADES.find(g => g.key === grade)?.label ?? '未分类',
      submarket: b?.submarket?.trim() || '未分类', submitter, operator,
      warnings,
      order: b?.sort_order ?? 0, values, previous: previousRow, previousValues, checks };
  };
  const latest = latestRows(submissions).map(r => detail(r, true)).sort((a, b) => sortDetails(a, b, orders));
  const raw = submissions.map(r => detail(r, false)).sort((a, b) => sortDetails(a, b, orders));
  const previousDetails = prior.map(r => detail(r, false, 'ratio')).sort((a, b) => sortDetails(a, b, orders));
  const yoyDetails = yoyRaw.map(r => detail(r, false, 'ratio')).sort((a, b) => sortDetails(a, b, orders));

  const latestByBuilding = new Map(latest.map(d => [d.source.building_id, d]));
  const summaryIds = new Set<string>();
  for (const b of input.buildings) {
    if (isTrackedStockBuilding(b)) summaryIds.add(b.id);
  }
  for (const d of latest) summaryIds.add(d.source.building_id);

  const stockSummary: StockSummaryRow[] = [...summaryIds].map(buildingId => {
    const b = buildingById.get(buildingId);
    const currentDetail = latestByBuilding.get(buildingId);
    const prevRow = previousByBuilding.get(buildingId);
    const prevEval = currentDetail ? currentDetail.previousValues : evaluate(prevRow, 'ratio', limits);
    const grade = currentDetail?.grade ?? gradeOf(b?.grade);
    const areaCandidates = [
      finite(currentDetail?.source.total_area),
      finite(prevRow?.total_area),
      finite(b?.leasable_area),
    ];
    const totalArea = areaCandidates.find((n): n is number => n !== null && n > 0) ?? null;
    const activeAssigned = activeAssignedByBuilding.get(buildingId);
    const offboardedAssigned = offboardedAssignedByBuilding.get(buildingId);
    const responsible = activeAssigned?.length
      ? activeAssigned.join('、')
      : offboardedAssigned?.length
        ? offboardedAssigned.join('、')
        : (currentDetail?.submitter || '未分配');
    return {
      buildingId,
      name: currentDetail?.name || b?.name || buildingId,
      grade,
      gradeRaw: currentDetail?.gradeRaw || rawGradeLabel(b?.grade),
      category: GRADES.find(g => g.key === grade)?.label ?? '未分类',
      submarket: currentDetail?.submarket || b?.submarket?.trim() || '未分类',
      district: b?.district?.trim() || '',
      completionYear: b?.completion_year?.trim() || '',
      totalArea,
      owner: currentDetail?.source.owner || b?.owner || prevRow?.owner || '',
      propertyManagement: currentDetail?.source.property_management || b?.property_management || '',
      responsible,
      order: b?.sort_order ?? 0,
      submitted: Boolean(currentDetail),
      latest: currentDetail,
      previous: prevRow,
      previousValues: prevEval,
      checks: currentDetail ? currentDetail.checks : ['本季未提交'],
      warnings: currentDetail?.warnings ?? [],
    };
  }).sort((a, b) => sortSummary(a, b, orders));

  const cityCurrent = aggregate(latest), cityPrevious = aggregate(previousDetails), cityYoy = aggregate(yoyDetails);
  const cityStock = summarizeStock(stockSummary);
  const city: MarketRow = {
    name: '北京整体', total: true,
    current: cityCurrent, previous: cityPrevious, yoy: cityYoy,
    ...cityStock,
    rentChange: rateChange(cityCurrent.rent, cityPrevious.rent),
    vacancyChange: difference(cityCurrent.vacancy, cityPrevious.vacancy),
    rentYoyChange: rateChange(cityCurrent.rent, cityYoy.rent),
    vacancyYoyChange: difference(cityCurrent.vacancy, cityYoy.vacancy),
  };
  const markets = GRADES.map(g => {
    const currentRows = latest.filter(r => r.grade === g.key);
    const previousRows = previousDetails.filter(r => r.grade === g.key);
    const yoyRows = yoyDetails.filter(r => r.grade === g.key);
    const summaryRows = stockSummary.filter(r => r.grade === g.key);
    const names = [...new Set([...summaryRows, ...currentRows, ...previousRows].map(r => r.submarket))]
      .sort((a, b) => submarketRank(g.key, a, orders) - submarketRank(g.key, b, orders) || a.localeCompare(b, 'zh-CN'));
    const row = (name: string, total = false): MarketRow => {
      const current = aggregate(total ? currentRows : currentRows.filter(r => r.submarket === name));
      const baseline = aggregate(total ? previousRows : previousRows.filter(r => r.submarket === name));
      const yoyAgg = aggregate(total ? yoyRows : yoyRows.filter(r => r.submarket === name));
      const stockInfo = summarizeStock(total ? summaryRows : summaryRows.filter(r => r.submarket === name));
      return {
        name, current, previous: baseline, yoy: yoyAgg,
        ...stockInfo,
        rentChange: rateChange(current.rent, baseline.rent),
        vacancyChange: difference(current.vacancy, baseline.vacancy),
        rentYoyChange: rateChange(current.rent, yoyAgg.rent),
        vacancyYoyChange: difference(current.vacancy, yoyAgg.vacancy),
        total,
      };
    };
    // The baseline deliberately includes ALL previous-quarter buildings, not a matched panel.
    return { ...g, rows: [row('整体', true), ...names.map(n => row(n))] };
  });
  return {
    period: input.period, previous, yoyPeriod: yoyTarget, capturedAt: input.capturedAt,
    raw, latest, stockSummary, prior: previousDetails, yoy: yoyDetails, markets, city,
    currentIssueCount: latest.filter(r => r.checks.length).length,
    previousIssueCount: previousDetails.filter(r => r.checks.length).length,
    unclassifiedCount: [...latest, ...previousDetails].filter(r => r.grade === null).length,
  };
}
export function snapshotLabel(iso: string): string {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(iso));
}
export function formatNumber(n: number | null, decimals = 1): string { return n === null ? '—' : n.toLocaleString('zh-CN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }); }
export function formatRate(n: number | null, signed = false, pp = false): string {
  if (n === null) return '—';
  const rounded = Math.round(n * 1000) / 10;
  return `${signed && rounded > 0 ? '+' : ''}${Object.is(rounded, -0) ? '0.0' : rounded.toFixed(1)}${pp ? '' : '%'}`;
}

export interface SupplyProject extends Building {
  buildingId?: string | null;
  launch_year?: string | number | null;
  launch_quarter?: string | null;
  total_area?: MetricRow['total_area'];
  owner?: string | null;
  property_management?: string | null;
  is_entered_market?: boolean | null;
  notes?: string | null;
  quarterly_reporting_enabled?: boolean | null;
}
export interface SupplyAssignment { future_supply_id: string; user_name?: string | null; user_id: string }
export type SupplySubmission = Omit<MetricRow,'building_id'> & { future_supply_id: string };
export interface SupplyRow extends SupplyProject { submission?: MetricRow; responsible: string }

// Earlier exports keep their original rules because stockSummary uses today's building directory.
export function futureSummaryRows({ period, stockSummary }: Pick<Report, 'period' | 'stockSummary'>, rows: SupplyRow[]): SupplyRow[] {
  if (period.year < 2026 || (period.year === 2026 && period.quarter < 4)) return rows;
  const stockIds = new Set(stockSummary.map(row => row.buildingId));
  return rows.filter(row => row.is_entered_market !== true || !row.buildingId || !stockIds.has(row.buildingId));
}

export function futureRows(period: Period, projects: SupplyProject[], submissions: SupplySubmission[], assignments: SupplyAssignment[],
  users: User[], orders = DEFAULT_SYSTEM_CONFIG.submarket_order): SupplyRow[] {
  const current = latestRows(submissions.filter(s => s.record_year === period.year && s.record_quarter === period.quarter)
    .map(s => ({ ...s, building_id: s.future_supply_id })));
  const latest = new Map(current.map(s => [s.building_id, s]));
  const userResolver = createUserNameResolver(users);
  const activeAssigned = new Map<string, string[]>();
  const offboardedAssigned = new Map<string, string[]>();
  for (const a of assignments) {
    if (!a.future_supply_id || !a.user_id) continue;
    const name = userResolver.resolve(a.user_id, a.user_name);
    if (!name) continue;
    const targetMap = userResolver.isOffboarded(a.user_id) ? offboardedAssigned : activeAssigned;
    const list = targetMap.get(a.future_supply_id) ?? [];
    if (!list.includes(name)) list.push(name);
    targetMap.set(a.future_supply_id, list);
  }
  return projects.filter(p => (p.quarterly_reporting_enabled !== false || latest.has(p.id)) && (!p.is_entered_market || latest.has(p.id) ||
    (Number(p.launch_year) === period.year && Number(String(p.launch_quarter ?? '').replace(/^Q/i,'')) === period.quarter)))
    .map(p => {
      const submission = latest.get(p.id);
      const normalizedSubmission = submission
        ? {
            ...submission,
            owner_user_name: userResolver.resolve(submission.owner_user_id, submission.owner_user_name) || submission.owner_user_name,
            actual_operator_name: userResolver.resolve(submission.actual_operator_id, submission.actual_operator_name) || submission.actual_operator_name,
            user_name: userResolver.resolve(submission.user_id, submission.user_name) || submission.user_name,
          }
        : undefined;
      const activeNames = activeAssigned.get(p.id);
      const offboardedNames = offboardedAssigned.get(p.id);
      const fromSubmission = normalizedSubmission
        ? (normalizedSubmission.owner_user_name
          || (normalizedSubmission.submission_source !== 'admin_override' ? normalizedSubmission.user_name : ''))
        : '';
      const responsible = activeNames?.length
        ? activeNames.join('、')
        : offboardedNames?.length
          ? offboardedNames.join('、')
          : (fromSubmission || '未分配');
      return { ...p, submission: normalizedSubmission, responsible };
    }).sort(baselineComparator(orders));
}
