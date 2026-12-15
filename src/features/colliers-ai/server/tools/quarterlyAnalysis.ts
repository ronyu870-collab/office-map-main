import 'server-only';
import type { z } from 'zod';
import { delivery, queryMarket, type BusinessQueryContext, type QueryDelivery, type QueryPlan } from '@/src/lib/business-core';
import { buildResultChart, type ResultChart } from '@/src/lib/shared-intelligence/delivery/query-results/charts';
import { quarterKey, type NumericOutput } from '@/src/lib/business-core/queries/contracts';
import { resultViewSchema } from '@/src/lib/shared-intelligence/delivery/query-results/presentation';
import { Decimal } from '@/src/lib/business-core/queries/decimal';
import { type7, type DistributionAnalysis } from '@/src/lib/business-core/queries/distribution';
import type { ResultCell, ResultTable } from '@/src/lib/business-core/queries/result';
import type { rentVacancyRelationship } from '@/src/lib/business-core/queries/relationship';
import type { toolSchemas } from './schemas';

export const textCell = (value: string, sourceIds: readonly string[] = []): ResultCell => ({ kind: 'text', value, sourceIds });
export const numberCell = (value: NumericOutput | null | undefined, sourceIds: readonly string[] = [], reason = 'no_valid_sample'): ResultCell =>
  value == null ? { kind: 'unknown', state: 'missing', reason, sourceIds } : { kind: 'number', value, sourceIds };
export const exactValue = (value: NumericOutput) => Decimal.fraction(BigInt(value.exact.numerator), BigInt(value.exact.denominator));
export const asNumber = (value: Decimal): NumericOutput => ({ exact: value.exact(), numeric: value.toNumber() });
const count = (value: number) => asNumber(Decimal.parse(value)!);

function withTable(read: QueryDelivery, table: ResultTable, notes: string[], chart?: ResultChart) {
  const primary = read.evidence.evidence[0];
  return {
    ...delivery({ ...read.result, parameters: { ...read.result.parameters, conversationSummary: table },
      limitations: [...read.result.limitations, ...notes] }, primary.accessPolicy, primary),
    summaryTable: table,
    ...(chart && { chart }),
  };
}

export async function readBuildingDistribution(context: BusinessQueryContext, scope: QueryPlan['scope'],
  input: z.infer<typeof toolSchemas.query_building_distribution>) {
  const read = await queryMarket(context, { operation: 'distribution', scope, period: input.period, measure: input.metric });
  const analysis = read.result.analysis as DistributionAnalysis;
  const { table, sources } = read.result;
  const { stats, observations, coverage } = analysis;
  const refs = sources.map(source => source.id);
  const requested = input.building_id?.toLowerCase();
  const p = [stats?.q1, stats?.median, stats?.q3, analysis.p90];
  const tiers = ['P25及以下', 'P25–P50', 'P50–P75', 'P75–P90', '高于P90'];
  const byId = new Map(table.rows.map(row => [row.entityId, row]));
  const ranked = observations.filter(row => row.entityId === requested || row.outlier === true).map(observation => {
    const { entityId, value, sourceIds } = observation;
    const row = byId.get(entityId)!;
    const threshold = p.findIndex(point => point && value && exactValue(value).compare(exactValue(point)) <= 0);
    return { entityId, cells: { name: row.cells.name, value: row.cells.value,
      detail: textCell([value && tiers[threshold < 0 ? 4 : threshold], observation.outlier && 'IQR离群',
        entityId === requested && !value && '所查楼宇无有效指标'].filter(Boolean).join(' · '), sourceIds),
    } };
  });
  const summaries = ['P25', 'P50', 'P75', 'P90'].map((name, index) => ({
    entityId: 'distribution/' + name, cells: { name: textCell(name), value: numberCell(p[index], refs),
      detail: textCell(index === 0 ? `有效样本 ${coverage.valid} / ${coverage.total} 栋` : '') },
  }));
  const rows = [...summaries, ...ranked.sort((a, b) => Number(b.entityId === requested) - Number(a.entityId === requested))];
  let chart: ResultChart | undefined;
  if (coverage.valid >= 2) {
    try {
      chart = buildResultChart(resultViewSchema.parse(read.result), {
        kind: 'histogram',
        title: `${quarterKey(input.period)} ${input.metric === 'vacancy' ? '空置率' : '净有效租金'}分布直方图`,
      });
    } catch {
      chart = undefined;
    }
  }
  return withTable(read, { ...table, columns: [table.columns[0], table.columns[1], { key: 'detail', label: '样本及分位梯队', unit: null }],
    rows: coverage.total || requested ? rows : [] }, [
    ...(requested && !ranked.some(row => row.entityId === requested) ? ['指定楼宇未出现在本次获权范围。'] : []),
    ...(coverage.valid < 4 ? ['有效样本不足四栋，无法判定离群。'] : []),
  ], chart);
}

export async function readRentVacancyRelationship(context: BusinessQueryContext, scope: QueryPlan['scope'],
  input: z.infer<typeof toolSchemas.query_rent_vacancy_relationship>) {
  const read = await queryMarket(context, { operation: 'relationship', scope, period: input.period });
  const { table, sources } = read.result;
  const { correlation, coverage } = read.result.analysis as ReturnType<typeof rentVacancyRelationship>;
  const joint = table.rows.flatMap(row => row.cells.rent.kind === 'number' && row.cells.vacancy.kind === 'number'
    ? [{ row, rent: exactValue(row.cells.rent.value), vacancy: exactValue(row.cells.vacancy.value) }] : []);
  const compare = (a: Decimal, b: Decimal) => a.compare(b);
  const outliers = joint.length < 3 ? [] : (() => {
    const rentMedian = type7(joint.map(point => point.rent).sort(compare), 50);
    const vacancyMedian = type7(joint.map(point => point.vacancy).sort(compare), 50);
    return joint.flatMap(({ row, rent, vacancy }) => {
      const side = rent.compare(rentMedian);
      if (!side || side !== vacancy.compare(vacancyMedian)) return [];
      const sourceIds = [...new Set([...row.cells.rent.sourceIds, ...row.cells.vacancy.sourceIds])];
      return [{ ...row, cells: { ...row.cells, joint: textCell(side > 0 ? '高租金、高空置' : '低租金、低空置', sourceIds),
        statistic: textCell('') } }];
    });
  })();
  const refs = sources.map(source => source.id);
  const coefficient = correlation.value === null ? null : asNumber(Decimal.parse(correlation.value)!);
  const summary = [{ label: 'Pearson r（近似）', value: coefficient,
    detail: correlation.unavailableReason === 'constant_variable' ? '至少一项指标恒定'
      : correlation.unavailableReason ? '联合有效样本不足三栋' : '' },
  ...([
    ['联合有效楼宇数', coverage.jointValid], ['候选楼宇数', coverage.candidates],
    ['租金有效楼宇数', coverage.rentValid], ['空置率有效楼宇数', coverage.vacancyValid],
  ] as const).map(([label, n]) => ({ label, value: count(n), detail: '' }))].map(({ label, value, detail }, index) => ({
    entityId: 'relationship/' + index,
    cells: { name: textCell(label), rent: textCell(''), vacancy: textCell(''), joint: textCell(detail),
      statistic: numberCell(value, refs) },
  }));
  let chart: ResultChart | undefined;
  if (coverage.jointValid >= 2) {
    try {
      chart = buildResultChart(resultViewSchema.parse(read.result), {
        kind: 'scatter',
        x: 'rent',
        y: 'vacancy',
        title: `${quarterKey(input.period)} 租金与空置率四象限分布`,
      });
    } catch {
      chart = undefined;
    }
  }
  return withTable(read, { ...table, columns: [...table.columns.slice(0, 3), { key: 'joint', label: '样本说明', unit: null },
    { key: 'statistic', label: '统计结果', unit: null }], rows: coverage.candidates ? [...summary, ...outliers] : [] },
  ['背离样本按联合有效楼宇的租金和空置率中位数识别，两项均高或均低者列出。'], chart);
}
