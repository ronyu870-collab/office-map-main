import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  accessPolicy, businessIdentity, delivery, latestFormalQuarter, loadDataAuthority, mayReadBusinessEvidence, narrowCatalogScope,
  projectResultRows, queryMarket, queryProject, type BusinessQueryContext, type NumericField, type QueryDelivery, type QueryPlan,
} from '@/src/lib/business-core';
import { businessCapabilities } from '@/src/lib/intelligence/business/research';
import { readAvailablePeriods } from '@/src/lib/business-core/queries/availablePeriods';
import { quarterKey } from '@/src/lib/business-core/queries/contracts';
import { Decimal } from '@/src/lib/business-core/queries/decimal';
import type { ResultCell, ResultTable } from '@/src/lib/business-core/queries/result';
import { resultBarChart } from './barChart';
import { asNumber, exactValue, numberCell, textCell } from './quarterlyAnalysis';
import type { toolSchemas } from './schemas';

type Input = z.infer<typeof toolSchemas.search_vacant_units>;
type Row = ResultTable['rows'][number];
type AreaTotal = { area: Decimal; count: number; sourceIds: Set<string> };
const buildingLimit = 20;
const stackingProbeLimit = 40;
const stackingBatchSize = 5;
const zero = Decimal.zero();
const nonOffice = new Set(['大堂', '商业', '停车']);
const passedReview = new Set(['已核验记录', 'date_confirmed']);
const dateSchema = z.iso.date();
const missing: ResultCell = { kind: 'unknown', state: 'missing', reason: 'business_field_missing', sourceIds: [] };
const columns: ResultTable['columns'] = [
  { key: 'building', label: '楼宇', unit: null },
  { key: 'submarket', label: '子市场', unit: null },
  { key: 'towerFloor', label: '楼座/楼层', unit: null },
  { key: 'unit', label: '单元', unit: null },
  { key: 'unitArea', label: '单元面积', unit: 'm2' },
  { key: 'floorVacantArea', label: '同层空置合计', unit: 'm2' },
  { key: 'referenceRent', label: '楼宇参考租金', unit: 'CNY/m2/month' },
  { key: 'verification', label: '核验状态', unit: null },
  { key: 'sourceDate', label: '来源日期', unit: null },
];

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cellText = (cell?: ResultCell) => cell?.kind === 'text' ? cell.value : '';
const positiveNumber = (cell?: ResultCell) => {
  const value = cell?.kind === 'number' ? exactValue(cell.value) : null;
  return value && value.compare(zero) > 0 ? value : null;
};
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

async function candidateBuildings(context: BusinessQueryContext, scope: QueryPlan['scope'], input: Input,
  actor: Awaited<ReturnType<typeof businessIdentity>>) {
  const authority = await loadDataAuthority(context.client, actor, context.request.signal);
  const fields = (['netEffectiveRent', 'vacantArea'] as const).filter(field =>
    authority.grants.includes('query:quarter') && authority.fields.includes(field));
  const rentCap = Decimal.parse(input.maxRent);
  if (rentCap && !fields.includes('netEffectiveRent')) throw new Error('QUERY_DENIED');

  let period = null;
  if (!input.buildingIds || rentCap || input.sort === 'rent') {
    // A rent ceiling must use the latest formal rent period, even if vacancy
    // has a different reporting calendar. Vacancy alone can still prioritize candidates.
    const periodFields: NumericField[] = rentCap ? ['netEffectiveRent'] : fields;
    for (const field of periodFields) {
      const available = await readAvailablePeriods(context.client, actor, authority, scope, [field], context.request.signal);
      // The single-scope RPC returns the most recent periods even when it caps older history.
      period = latestFormalQuarter(available.periods);
      if (period) break;
    }
  }
  const read = await queryMarket(context, { operation: 'list', scope, period, fields: period ? fields : [] });
  const policy = read.evidence.evidence[0].accessPolicy;
  if (policy.permissionRevision !== authority.permissionRevision || policy.policyVersion !== authority.policyVersion) {
    throw new Error('QUERY_DENIED');
  }
  const missingRent: Row[] = [];
  const ranked = read.result.table.rows.flatMap(row => {
    const rent = positiveNumber(row.cells.netEffectiveRent);
    if (rentCap && !rent) {
      missingRent.push(row);
      return [];
    }
    if (rentCap && rent && rent.compare(rentCap) > 0) return [];
    return [{ row, hasVacancy: !!positiveNumber(row.cells.vacantArea) }];
  }).sort((a, b) => Number(b.hasVacancy) - Number(a.hasVacancy) || compareText(a.row.entityId, b.row.entityId));
  const sampleNames = missingRent.sort((a, b) => compareText(a.entityId, b.entityId)).slice(0, 3)
    .map(row => cellText(row.cells.name)).filter(Boolean);
  return {
    read, period, showRent: !!period && fields.includes('netEffectiveRent'), authority,
    noFormalRentPeriod: !!rentCap && !period,
    rentCoverage: { missingRentCount: missingRent.length, sampleNames },
    candidates: new Map(ranked.map(({ row }) => [row.entityId, row.cells])),
  };
}

async function readStacking(context: BusinessQueryContext, ids: string[], limit = buildingLimit) {
  const read = (buildingIds: string[]) => queryProject(context, { tool: 'query_stacking_plan', buildingIds });
  const batches: QueryDelivery[] = [];
  const authorizedIds: string[] = [];
  let denied = 0;
  let checked = 0;
  let deniedSinceLastRead = false;

  function checkPolicy(batch: QueryDelivery) {
    const first = batches[0]?.evidence.evidence[0].accessPolicy;
    const policy = batch.evidence.evidence[0].accessPolicy;
    if (first && (first.permissionRevision !== policy.permissionRevision || first.policyVersion !== policy.policyVersion
      || first.exportAllowedAtRead !== policy.exportAllowedAtRead)) throw new Error('QUERY_DENIED');
  }

  async function probe(buildingIds: string[]) {
    let batch: QueryDelivery;
    try {
      batch = await read(buildingIds);
    } catch (error) {
      if (error instanceof Error && error.message === 'QUERY_DENIED') {
        if (buildingIds.length === 1) {
          denied += 1;
          deniedSinceLastRead = true;
          return;
        }
        const middle = Math.floor(buildingIds.length / 2);
        await probe(buildingIds.slice(0, middle));
        await probe(buildingIds.slice(middle));
        return;
      }
      if (error instanceof Error && error.message === 'BUSINESS_SCOPE_TOO_LARGE' && buildingIds.length > stackingBatchSize) {
        for (let offset = 0; offset < buildingIds.length; offset += stackingBatchSize) {
          await probe(buildingIds.slice(offset, offset + stackingBatchSize));
        }
        return;
      }
      throw error;
    }
    checkPolicy(batch);
    batches.push(batch);
    authorizedIds.push(...buildingIds);
    deniedSinceLastRead = false;
  }

  const probeEnd = Math.min(ids.length, stackingProbeLimit);
  while (checked < probeEnd && authorizedIds.length < limit) {
    const end = Math.min(checked + limit - authorizedIds.length, probeEnd);
    await probe(ids.slice(checked, end));
    checked = end;
  }
  // Denied RPC responses do not carry a revision. Recheck a successful scope
  // if a denial came later, so a mid-read revocation cannot leave stale grants.
  if (deniedSinceLastRead && authorizedIds.length) checkPolicy(await read([authorizedIds[0]]));
  return { batches, authorizedIds, checked, denied };
}

function sourceReviewIssue(review: ResultCell, date: ResultCell, label: string) {
  const status = cellText(review);
  const reviewIssue = !passedReview.has(status) && (status === '审核拒绝' || status === '等待资料日期'
    ? label + status : label + '审核状态未确认');
  const dateText = cellText(date);
  const dateIssue = !dateSchema.safeParse(dateText).success
    && (dateText ? label + '日期无效' : label + '缺日期');
  return [reviewIssue, dateIssue].filter(Boolean);
}

function addArea(totals: Map<string, AreaTotal>, key: string, area: Decimal | null, sourceIds: readonly string[]) {
  const total = totals.get(key) ?? { area: zero, count: 0, sourceIds: new Set<string>() };
  if (area) {
    total.area = total.area.add(area);
    total.count += 1;
    for (const id of sourceIds) total.sourceIds.add(id);
  }
  totals.set(key, total);
  return total;
}

const areaCell = (total: AreaTotal) => total.count
  ? numberCell(asNumber(total.area), [...total.sourceIds].sort())
  : missing;

function matchesBound(area: Decimal | null, bound: Decimal | null, comparison: 'min' | 'max') {
  if (!bound) return true;
  return area !== null && area.compare(bound) * (comparison === 'min' ? 1 : -1) >= 0;
}

function compareCells(a: ResultCell, b: ResultCell, descending: boolean) {
  if (a.kind === 'unknown' || b.kind === 'unknown') return Number(a.kind === 'unknown') - Number(b.kind === 'unknown');
  const comparison = a.kind === 'number' && b.kind === 'number'
    ? exactValue(a.value).compare(exactValue(b.value))
    : compareText(cellText(a), cellText(b));
  return descending ? -comparison : comparison;
}

export async function readVacantUnits(context: BusinessQueryContext, requestedScope: QueryPlan['scope'], input: Input) {
  const { officeOnly = true, includeUnverified = false, limit = 30, direction = 'desc' } = input;
  const actor = await businessIdentity(context);
  const capabilities = await businessCapabilities(context.client, actor, context.request.signal);
  if (!('modules' in capabilities) || !capabilities.modules.includes('stacking')) throw new Error('QUERY_DENIED');
  const scope = await narrowCatalogScope(context, requestedScope, input);
  if (!scope) throw new Error('EMPTY_SCOPE');
  const { candidates, read, period, showRent, authority, noFormalRentPeriod, rentCoverage } = await candidateBuildings(context, scope, input, actor);
  const { batches, authorizedIds, checked, denied } = await readStacking(context, [...candidates.keys()]);
  if (input.buildingIds && !authorizedIds.length) {
    // Verify explicitly requested catalog buildings excluded by the rent screen
    // before reporting an empty result. Their records never enter the result.
    const excludedIds = read.result.table.rows.map(row => row.entityId).filter(id => !candidates.has(id));
    const excluded = await readStacking(context, excludedIds, 1);
    if (!excluded.authorizedIds.length) throw new Error('QUERY_DENIED');
  }
  if (noFormalRentPeriod) throw new Error('NO_FORMAL_PERIOD');
  const primary = batches[0]?.evidence.evidence[0];
  await mayReadBusinessEvidence(context, authority.permissionRevision);

  const allowedBuildings = new Set(authorizedIds);
  const sources = new Map(read.result.sources.map(source => [source.id, source]));
  const floors = new Map<string, AreaTotal>();
  const units = batches.flatMap(({ result }) => {
    const stackingSources = new Map(result.sources.map(source => [source.id, source]));
    for (const [id, source] of stackingSources) sources.set(id, source);
    return result.table.rows.flatMap(({ entityId, cells }) => {
      if (cellText(cells.status) !== '空置（来源记录）' || (officeOnly && nonOffice.has(cellText(cells.use)))) return [];
      const issues = [
        ...(cellText(cells.verification) === '已核验记录' ? [] : ['单元未核验']),
        ...sourceReviewIssue(cells.review, cells.sourceDate, '单元来源'),
        ...sourceReviewIssue(cells.floorReview, cells.floorSourceDate, '楼层来源'),
      ];
      if (!includeUnverified && issues.length) return [];
      const building = cells.building;
      const buildingId = stackingSources.get(building?.sourceIds[0])?.entityId;
      const catalog = buildingId && candidates.get(buildingId);
      if (!buildingId || !allowedBuildings.has(buildingId) || !catalog || building.kind !== 'text') throw new Error('QUERY_DENIED');
      const tower = cellText(cells.towerCode) || cellText(cells.tower);
      const floor = cellText(cells.floor);
      const sourceDate = cellText(cells.sourceDate);
      const floorKey = JSON.stringify(tower && floor && dateSchema.safeParse(sourceDate).success
        ? [buildingId, tower, floor, sourceDate] : [entityId]);
      const area = positiveNumber(cells.unitArea);
      const floorTotal = addArea(floors, floorKey, area, cells.unitArea.sourceIds);
      const label = [cellText(cells.tower) || tower, floor].filter(Boolean).join(' / ');
      const verificationSources = [cells.verification, cells.review, cells.sourceDate, cells.floorReview, cells.floorSourceDate]
        .flatMap(cell => cell.sourceIds);
      const verification = textCell(issues.length ? issues.join(' · ') : '已核验记录', verificationSources);
      return [{
        entityId, buildingId, area, floorKey, floorTotal, cells: {
          building, submarket: catalog.submarket ?? missing,
          towerFloor: label ? textCell(label, [...cells.tower.sourceIds, ...cells.towerCode.sourceIds, ...cells.floor.sourceIds]) : missing,
          unit: cells.unit, unitArea: area || cells.unitArea.kind === 'unknown' ? cells.unitArea
            : { kind: 'unknown', state: 'invalid', reason: 'business_numeric_domain_invalid', sourceIds: cells.unitArea.sourceIds } satisfies ResultCell,
          referenceRent: catalog.netEffectiveRent?.kind === 'number' ? catalog.netEffectiveRent : missing,
          verification, sourceDate: cells.sourceDate,
        },
      }];
    });
  });

  const minUnit = Decimal.parse(input.minUnitArea);
  const maxUnit = Decimal.parse(input.maxUnitArea);
  const minFloor = Decimal.parse(input.minFloorVacantArea);
  const floorCells = new Map([...floors].map(([key, sum]) => [key, areaCell(sum)]));
  const sort = input.sort === 'rent' ? 'referenceRent' : input.sort ?? (minFloor ? 'floorVacantArea' : 'unitArea');
  // The same-floor sum uses all eligible units before applying single-unit size and display limits.
  const matches = units.filter(({ area, floorTotal }) => matchesBound(area, minUnit, 'min') && matchesBound(area, maxUnit, 'max')
    && matchesBound(floorTotal.count ? floorTotal.area : null, minFloor, 'min'))
    .map(unit => ({ ...unit, cells: { ...unit.cells, floorVacantArea: floorCells.get(unit.floorKey)! } }))
    .sort((a, b) => compareCells(a.cells[sort], b.cells[sort], direction === 'desc')
      || compareCells(a.cells.unitArea, b.cells.unitArea, true)
      || compareText(a.buildingId, b.buildingId) || compareText(a.entityId, b.entityId));

  const buildingNames = new Map(matches.map(({ buildingId, cells }) => [buildingId, cells.building]));
  const buildings = [...buildingNames].map(([buildingId, name]) => ({ buildingId, name: name.value }));
  const totals = new Map<string, AreaTotal>();
  for (const { buildingId, area, cells } of matches) addArea(totals, buildingId, area, cells.unitArea.sourceIds);
  const buildingTotals = [...totals].sort(([a, x], [b, y]) => y.area.compare(x.area) || compareText(a, b))
    .map(([entityId, sum]) => ({ entityId, cells: { name: buildingNames.get(entityId)!, area: areaCell(sum) } }));
  const visible = matches.slice(0, limit);
  const rows: Row[] = visible.map(({ entityId, buildingId, cells: { referenceRent, ...cells } }) =>
    ({ entityId, buildingId, cells: showRent ? { ...cells, referenceRent } : cells }));
  const base = batches[0]?.result ?? read.result;
  const result = {
    ...base, dataVersion: hash([read.result.dataVersion, ...batches.map(batch => batch.result.dataVersion)]),
    scopeFingerprint: hash([read.result.scopeFingerprint, input, authorizedIds]),
    parameters: {
      dataDomain: 'business-research/1', businessTool: 'search_vacant_units', scope, period, buildingTotals,
      ...(input.maxRent !== undefined && { rentCoverage }),
      floorUnitCounts: Object.fromEntries(visible.map(({ entityId, floorTotal }) => [entityId, floorTotal.count])),
      businessBindings: batches.flatMap(batch => batch.result.parameters.businessBindings ?? []),
    },
    limitations: [
      '仅反映获权楼宇来源快照中的空置单元，非实时可租状态。',
      '同层空置合计仅汇总同楼座、同楼层且相同来源日期（业务时点一致）的空置单元登记面积。不同日期或缺失来源日期的单元不跨时点合并。相邻、重叠及连续可租须向业主核实。',
      ...(showRent ? ['参考租金为楼宇最新正式季度净有效租金口径，并非具体单元报价。'] : []),
      ...(includeUnverified ? ['已纳入未核验或来源审核未通过的记录，须核对原件及业主确认日期。'] : []),
      ...(period && rentCoverage.missingRentCount ? [
        `按 ${quarterKey(period).replace('-Q', 'Q')} 正式季度净有效租金初筛，另有 ${rentCoverage.missingRentCount} 栋获权楼宇当季缺少正式租金记录未参与预算筛选，不代表超预算，可指定楼宇单独核查。`
        + (rentCoverage.sampleNames.length ? `目录楼宇示例：${rentCoverage.sampleNames.join('、')}。` : ''),
      ] : []),
      ...(denied ? ['部分目录楼宇未纳入本次销控授权范围。'] : []),
      ...(candidates.size > checked ? [
        `单次跨楼销控检索最多覆盖 20 栋楼宇。本次已核查前 ${checked} 栋（共 ${candidates.size} 栋获权目录楼宇），其中 ${authorizedIds.length} 栋纳入销控检索。如需排查其余楼宇请缩小范围或指定楼宇。`,
      ] : []),
      ...(matches.length > limit ? [`共匹配 ${matches.length} 个单元，表格列示前 ${limit} 个，楼宇合计按全部匹配单元计算。`] : []),
    ],
    table: { id: 'search_vacant_units', columns: columns.filter(column => showRent || column.key !== 'referenceRent'), rows },
    sources: [...sources.values()],
  };
  const chartTable = { id: 'vacant_units_by_building', columns: [
    { key: 'name', label: '楼宇', unit: null }, { key: 'area', label: '匹配单元合计面积', unit: 'm2' },
  ], rows: buildingTotals };
  const chart = resultBarChart(projectResultRows({ ...result, table: chartTable }, buildingTotals),
    'area', 'horizontal', '各楼宇匹配空置单元合计面积（㎡）');
  const bound = projectResultRows(result, [...rows, ...buildingTotals]);
  const policy = primary?.accessPolicy ?? accessPolicy(actor, { ...authority, classification: 'restricted', exportAllowedAtRead: false });
  return {
    ...delivery({ ...result, sources: bound.sources }, policy, {
      sourceType: primary?.sourceType ?? 'search-vacant-units', observedAt: null, period, metric: 'search_vacant_units',
    }),
    buildings, chart,
    chartUnavailable: buildings.length >= 2 && !chart ? '匹配单元缺少有效登记面积，无法绘制楼宇对比。' : undefined,
  };
}
