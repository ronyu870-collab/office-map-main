import 'server-only';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  accessPolicy, delivery, type BusinessQueryContext, type QueryResult,
} from '@/src/lib/business-core';
import type { SourceRef } from '@/src/lib/business-core/queries/contracts';
import { Decimal } from '@/src/lib/business-core/queries/decimal';
import { resultBarChart } from './barChart';
import { readDigest, requireCatalog } from './project';
import { asNumber, numberCell } from './quarterlyAnalysis';
import type { toolSchemas } from './schemas';

const DAYS_PER_RENT_MONTH = Decimal.fraction(BigInt(365), BigInt(12));
const ONE = Decimal.fraction(BigInt(1), BigInt(1));
const HUNDRED = Decimal.fraction(BigInt(100), BigInt(1));
const ECONOMICS_REGISTRY = 'colliers-ai-economics/1';
const DELTA_LABEL = '较首方案差额（负为节省）';

/** Compare receipts across the label change without editing signed result data. */
export function normalizeHistoricalLeaseEconomicsLabel<T extends Pick<QueryResult, 'registryVersion' | 'table'>>(result: T): T {
  if (result.registryVersion !== ECONOMICS_REGISTRY || result.table.id !== 'calculate_lease_economics') return result;
  const columns = result.table.columns.map(column =>
    column.key === 'deltaVsFirst' && column.label === '较首方案多支出' ? { ...column, label: DELTA_LABEL } : column);
  return { ...result, table: { ...result.table, columns } };
}

function toDecimal(value: number): Decimal {
  // Use full JS number string (never silently rounding inputs); reject scientific notation outside Decimal.parse if invalid.
  const text = Number.isFinite(value) ? value.toString() : '';
  const parsed = Decimal.parse(text);
  if (!parsed) throw new Error('INVALID_INPUT');
  return parsed;
}

/** Deterministic exact-fraction lease economics & TCO calculator. Zero floating-point drift. */
export async function calculateLeaseEconomics(
  context: BusinessQueryContext,
  input: z.infer<typeof toolSchemas.calculate_lease_economics>,
) {
  const { actor, authority } = await requireCatalog(context);
  const area = toDecimal(input.areaSqm);
  const termMonths = input.termMonths;
  const termDecimal = Decimal.fraction(BigInt(termMonths), BigInt(1));
  const areaTerm = area.multiply(termDecimal);
  const sources: SourceRef[] = [];

  const registerSource = (entityId: string, field: string, rawValue: string | number, unit: string) => {
    const id = 'calc:' + readDigest([entityId, field, rawValue, unit]);
    sources.push({
      id,
      table: 'lease_economics_input',
      recordId: entityId,
      field,
      entityId,
      recordVersion: 'calculator/1',
      rawValue,
      unit,
      period: null,
      recordedAt: null,
      businessAsOf: null,
      verification: 'database_only',
      original: null,
    });
    return id;
  };

  let baseline: Decimal | undefined;
  const rows = input.options.map((option, index) => {
    const entityId = `option-${index + 1}`;
    const faceMonthly = option.monthlyRentPerSqm !== undefined
      ? toDecimal(option.monthlyRentPerSqm)
      : toDecimal(option.dailyRentPerSqm!).multiply(DAYS_PER_RENT_MONTH);
    const mgmtFee = toDecimal(option.managementFeePerSqmMonth ?? 0);
    const rentFree = toDecimal(option.rentFreeMonths ?? 0);
    const fitoutMonths = toDecimal(option.fitoutMonths ?? 0);
    const unpaid = rentFree.add(fitoutMonths);
    let nextFreeMonthSaving = Decimal.zero();
    const escalationPct = option.annualEscalationPct ?? 0;
    const tiAllowance = toDecimal(option.fitoutAllowanceTotal ?? 0);
    const tiCost = toDecimal(option.fitoutCostTotal ?? 0);

    const annualFactor = ONE.add(toDecimal(escalationPct).divide(HUNDRED));

    let grossBaseRent = Decimal.zero();
    let paidBaseRent = Decimal.zero();
    let currentFactor = ONE;
    for (let month = 0; month < termMonths; month++) {
      if (month > 0 && month % 12 === 0) currentFactor = currentFactor.multiply(annualFactor);
      const monthGross = faceMonthly.multiply(currentFactor).multiply(area);
      grossBaseRent = grossBaseRent.add(monthGross);
      const remaining = unpaid.subtract(toDecimal(month));
      if (remaining.compare(ONE) >= 0) continue;
      const paidPart = remaining.compare(Decimal.zero()) > 0 ? ONE.subtract(remaining) : ONE;
      const paid = monthGross.multiply(paidPart);
      paidBaseRent = paidBaseRent.add(paid);
      if (remaining.compare(Decimal.zero()) >= 0) nextFreeMonthSaving = nextFreeMonthSaving.add(paid);
      else if (remaining.compare(ONE.multiply(toDecimal(-1))) > 0) {
        nextFreeMonthSaving = nextFreeMonthSaving.add(monthGross.multiply(ONE.add(remaining)));
      }
    }

    const rentFreeSaving = grossBaseRent.subtract(paidBaseRent);
    const totalMgmt = mgmtFee.multiply(areaTerm);
    const netTco = paidBaseRent.add(totalMgmt).add(tiCost).subtract(tiAllowance);
    baseline ??= netTco;
    const netEffectiveRent = paidBaseRent.subtract(tiAllowance).divide(areaTerm);
    const monthlyAvgOutlay = netTco.divide(termDecimal);
    const faceRentPctSaving = grossBaseRent.compare(Decimal.zero()) > 0
      ? rentFreeSaving.divide(grossBaseRent)
      : Decimal.zero();

    const nameSource = registerSource(entityId, 'label', option.label, 'text');
    const rentSource = registerSource(
      entityId,
      option.monthlyRentPerSqm !== undefined ? 'monthlyRentPerSqm' : 'dailyRentPerSqm',
      option.monthlyRentPerSqm ?? option.dailyRentPerSqm!,
      option.monthlyRentPerSqm !== undefined ? 'CNY/m2/month' : 'CNY/m2/day',
    );
    const paramSource = registerSource(
      entityId,
      'terms',
      `${input.areaSqm}m2/${termMonths}m/rf${option.rentFreeMonths ?? 0}/fitout${option.fitoutMonths ?? 0}/mgmt${option.managementFeePerSqmMonth ?? 0}/esc${escalationPct}%/ti+${option.fitoutCostTotal ?? 0}-${option.fitoutAllowanceTotal ?? 0}`,
      'text',
    );
    const calcSources = [rentSource, paramSource];

    return {
      entityId,
      cells: {
        name: { kind: 'text' as const, value: option.label, sourceIds: [nameSource] },
        faceMonthlyRent: numberCell(asNumber(faceMonthly), calcSources),
        netEffectiveRent: numberCell(asNumber(netEffectiveRent), calcSources),
        managementFee: numberCell(asNumber(mgmtFee), calcSources),
        rentFreeMonths: numberCell(asNumber(rentFree), calcSources),
        fitoutMonths: numberCell(asNumber(fitoutMonths), calcSources),
        faceDailyRent: numberCell(asNumber(faceMonthly.divide(DAYS_PER_RENT_MONTH)), calcSources),
        paidRent: numberCell(asNumber(paidBaseRent), calcSources),
        totalManagementFee: numberCell(asNumber(totalMgmt), calcSources),
        fitoutNet: numberCell(asNumber(tiCost.subtract(tiAllowance)), calcSources),
        deltaVsFirst: numberCell(asNumber(netTco.subtract(baseline)), calcSources),
        nextFreeMonthSaving: numberCell(asNumber(nextFreeMonthSaving), calcSources),
        monthlyAvgOutlay: numberCell(asNumber(monthlyAvgOutlay), calcSources),
        rentFreeSaving: numberCell(asNumber(rentFreeSaving), calcSources),
        effectiveDiscount: numberCell(asNumber(faceRentPctSaving), calcSources),
        totalTermCost: numberCell(asNumber(netTco), calcSources),
      },
    };
  });

  const columns: QueryResult['table']['columns'] = [
    { key: 'name', label: '方案 / 楼宇', unit: null },
    { key: 'faceMonthlyRent', label: '表观月租金', unit: 'CNY/m2/month' },
    { key: 'netEffectiveRent', label: '折算净有效租金', unit: 'CNY/m2/month' },
    { key: 'managementFee', label: '物业费', unit: 'CNY/m2/month' },
    { key: 'rentFreeMonths', label: '免租期', unit: 'month' },
    { key: 'fitoutMonths', label: '另计免租装修期', unit: 'month' },
    { key: 'faceDailyRent', label: '表观日租金', unit: 'CNY/m2/day' },
    { key: 'paidRent', label: '实付基本租金', unit: 'CNY' },
    { key: 'totalManagementFee', label: '全期物业费', unit: 'CNY' },
    { key: 'fitoutNet', label: '装修支出减补贴', unit: 'CNY' },
    { key: 'deltaVsFirst', label: DELTA_LABEL, unit: 'CNY' },
    { key: 'nextFreeMonthSaving', label: '另争取一个月免租可省（以剩余租期为限）', unit: 'CNY' },
    { key: 'monthlyAvgOutlay', label: '月均综合支出', unit: 'CNY/month' },
    { key: 'rentFreeSaving', label: '免租与装修期合计节省', unit: 'CNY' },
    { key: 'effectiveDiscount', label: '免租折让幅度', unit: 'ratio' },
    { key: 'totalTermCost', label: `${termMonths} 个月净总成本（TCO）`, unit: 'CNY' },
  ];

  const limitations = [
    `试算条件：面积 ${input.areaSqm.toLocaleString('zh-CN')} ㎡，租期 ${termMonths} 个月；日租金按 365/12 折算月租金，免租期与另计的免租装修期不重叠，均计入租期首段且免租期内物业费照常计提。`,
    '折算净有效租金按「实付基本租金 − 业主装补」在全租期摊销计算（不含物业费）；净总成本（TCO）包含实付基本租金、全期物业费、租户自付装修改造费并扣减业主装补。',
  ];

  const result: QueryResult = {
    resultId: randomUUID(),
    snapshotId: randomUUID(),
    createdAt: new Date().toISOString(),
    dataVersion: readDigest(input),
    scopeFingerprint: readDigest(['calculate_lease_economics', input, authority.permissionRevision]),
    registryVersion: ECONOMICS_REGISTRY,
    operation: 'list',
    analysis: null,
    parameters: {
      businessTool: 'calculate_lease_economics',
      areaSqm: input.areaSqm,
      termMonths,
      optionCount: rows.length,
    },
    table: { id: 'calculate_lease_economics', columns, rows },
    sources,
    limitations,
  };

  const charts = rows.length >= 2
    ? [
        resultBarChart(result, 'totalTermCost', 'horizontal', `${termMonths} 个月净总成本对比（${input.areaSqm.toLocaleString('zh-CN')} ㎡）`),
        resultBarChart(result, 'netEffectiveRent', 'horizontal', `折算净有效租金对比（${termMonths} 个月租期）`),
      ].filter((chart): chart is NonNullable<typeof chart> => Boolean(chart))
    : [];

  if (charts.length) {
    const rent = resultBarChart(result, 'paidRent', 'horizontal', '实付租金');
    const fees = resultBarChart(result, 'totalManagementFee', 'horizontal', '全期物业费');
    if (rent && fees) charts.push({ ...rent, title: termMonths + ' 个月租金与物业费', yLabel: '支出构成',
      series: [{ key: 'paidRent', label: '实付租金', points: rent.points },
        { key: 'totalManagementFee', label: '全期物业费', points: fees.points }] });
  }

  const policy = accessPolicy(actor, {
    ...authority,
    classification: 'internal',
    exportAllowedAtRead: authority.grants.includes('export:internal'),
  });

  return {
    ...delivery(result, policy, {
      sourceType: 'calculate_lease_economics',
      observedAt: null,
      period: null,
      metric: 'calculate_lease_economics',
    }),
    ...(charts[0] && { chart: charts[0] }),
    ...(charts.length > 1 && { charts }),
  };
}
