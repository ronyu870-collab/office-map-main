import { isResearchEdition } from '@/src/config/quarterlyResearch';
import { disputedAreas } from './editionReview';
import { readSource, reportedCell, type QuarterSource, type SourceMetric } from './readSource';
import type { CityObservation, EditionReview, OfficialMetric, SubmarketLevel } from './types';

export function officialMetrics(
  { pack, edition }: QuarterSource,
  review: EditionReview,
): OfficialMetric[] {
  if (review.edition !== edition) throw new Error('空置率复核结果与季报期次不一致');
  const reviewed = new Map<string, number | null>();
  for (const area of disputedAreas(edition)) {
    const change = review.vacancyChanges.find(entry => entry.area === area);
    reviewed.set(area, change?.status === 'accepted' ? change.approvedPp : null);
  }
  return pack.metrics.filter(row => row.period === edition).map(row => {
    return {
      period: row.period, area: row.area, source: row.source,
      isCitywide: row.area === '全市',
      isCoreSubmarket: row.area !== '全市' && pack.areas.includes(row.area),
      stock10kSqm: reportedCell(row, 'stock_10k_sqm'),
      rent: reportedCell(row, 'rent'),
      rentQoqPct: reportedCell(row, 'rent_qoq_reported'),
      rentYoyPct: reportedCell(row, 'rent_yoy_reported'),
      vacancy: reportedCell(row, 'vacancy'),
      // 争议原值仅在复核明细中并列，未核定时不向常规指标提供方向或数值。
      vacancyQoqPp: reviewed.has(row.area) ? reviewed.get(row.area) ?? null : reportedCell(row, 'vacancy_qoq_reported'),
      vacancyYoyPp: reportedCell(row, 'vacancy_yoy_reported'),
    };
  });
}

/** 仅接受本期正式水平，输出中没有环比字段。相同数值沿用原表顺序。 */
export function rankSubmarketLevels(
  metrics: readonly OfficialMetric[],
  edition: QuarterSource['edition'],
  direction: 'desc' | 'asc' = 'desc',
  order: readonly string[] = metrics.map(row => row.area),
): SubmarketLevel[] {
  return metrics
    .filter(row => row.period === edition && row.isCoreSubmarket === true && !row.isCitywide && row.area !== '全市')
    .map(({ area, period, vacancy, source }) => ({
      area, period, source, vacancy: Number.isFinite(vacancy) ? vacancy : null,
    }))
    .sort((a, b) => {
      if (a.vacancy === b.vacancy) return order.indexOf(a.area) - order.indexOf(b.area);
      if (a.vacancy == null || b.vacancy == null) return Number(a.vacancy == null) - Number(b.vacancy == null);
      return direction === 'desc' ? b.vacancy - a.vacancy : a.vacancy - b.vacancy;
    })
    .map((row, index) => ({
      ...row,
      rank: row.vacancy == null ? null : index + 1,
      vacancyDisplay: row.vacancy == null ? '—' : row.vacancy.toFixed(1) + '%',
    }));
}

function cityObservation(
  period: string, rows: readonly SourceMetric[], city: QuarterSource['report']['city'],
): CityObservation {
  const row = rows.find(metric => metric.period === period && metric.area === '全市');
  const supply = city.supply ?? null;
  return {
    period,
    rent: reportedCell(row, 'rent'),
    vacancy: reportedCell(row, 'vacancy'),
    stock10kSqm: reportedCell(row, 'stock_10k_sqm'),
    absorption: city.absorption ?? null,
    supply,
    newProjects: city.new_projects ?? null,
    supplyDisplay: supply !== null ? supply + ' 万㎡' : city.new_projects === 0 ? '无新增项目' : '—',
    sourceRefs: row ? [row.source, city.source] : [city.source],
  };
}

export async function buildCityComparison({ edition, pack, report }: QuarterSource) {
  // 已内置的上一季必须取原报告的项目数和面积。更早的季度仅用本期披露的对照字段。
  const previous = isResearchEdition(report.previous_id) ? await readSource(report.previous_id) : undefined;
  const current = cityObservation(edition, pack.metrics, report.city);
  const prior = previous
    ? cityObservation(previous.edition, previous.pack.metrics, previous.report.city)
    : cityObservation(report.previous_id, pack.prior_disclosed, {
      absorption: report.city.absorption_previous, source: report.city.source,
    });
  return {
    current, previous: prior,
    absorptionYtd: report.city.absorption_ytd ?? report.city.absorption_halfyear ?? null,
  };
}
