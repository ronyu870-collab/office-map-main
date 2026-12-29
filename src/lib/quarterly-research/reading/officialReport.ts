import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ResearchEdition } from '@/src/config/quarterlyResearch';
import { parseCell, readFocusProjects, readSource, type QuarterSource } from './readSource';
import { buildCityComparison, officialMetrics, rankSubmarketLevels } from './comparison';
import { resolveEditionReview } from './editionReview';
import { resolveForecastPeriods } from './forecast';
import type { OfficialReport } from './types';

const focusIndustries = ['互联网科技', '金融', '专业服务'] as const;

function buildIndustry({ edition, pack: { industry }, report }: QuarterSource): OfficialReport['industry'] {
  const items = industry.items.filter(item => item.status === 'reported').map(({ name, value }) => ({ name, value }));
  const selected = focusIndustries.map(name => {
    const hits = items.filter(item => item.name === name);
    return { name, value: hits.length === 1 ? hits[0].value : null };
  });
  const selectedTotal = selected.reduce<number | null>((sum, { value }) =>
    sum === null || value === null ? null : sum + value, 0);
  const period = industry.period.replace(/^(\d{4})H1$/, '$1年上半年').replace(/^(\d{4})年/, '$1 年');
  return {
    id: edition + '/industry', title: period + '累计成交面积占比',
    data: { items, selected, selectedTotal },
    provenance: {
      edition, status: 'reported', review: 'accepted', observationPeriod: industry.period,
      comparisonPeriod: null, periodKind: 'year_to_date', unit: '%',
      scopeStatement: industry.basis, sourceLabel: report.source_label,
      sourceRefs: [industry.source], limitations: [],
    },
    outputs: ['reading', 'print', 'pitch'],
  };
}

function buildGradeB({ edition, report }: QuarterSource): OfficialReport['gradeB'] {
  const { rows, source } = report.grade_b;
  return {
    id: edition + '/grade-b', title: '乙级写字楼市场',
    data: {
      rows: rows.map(([area, stock, rent, rentQoq, rentYoy, vacancy, vacancyQoq, vacancyYoy]) => ({
        area, stock10kSqm: parseCell(stock), rent: parseCell(rent), vacancy: parseCell(vacancy),
        reportedRentQoqPct: parseCell(rentQoq), reportedRentYoyPct: parseCell(rentYoy),
        reportedVacancyQoqPp: parseCell(vacancyQoq), reportedVacancyYoyPp: parseCell(vacancyYoy),
      })),
      columns: [
        '区域', '存量（万㎡）', '租金（元/㎡/月）', '租金环比（%）', '租金同比（%）',
        '空置率（%）', '空置率环比（百分点）', '空置率同比（百分点）',
      ],
    },
    provenance: {
      edition, status: 'reported', review: 'not_comparable', observationPeriod: edition,
      comparisonPeriod: null, periodKind: 'quarter', unit: '万㎡、元/㎡/月、%、百分点',
      scopeStatement: '乙级写字楼统计范围本季有所调整，表中变化为报告原列值。',
      limitations: ['不能据此判断同一样本的变化。其他子市场未列示。'],
      sourceLabel: report.source_label, sourceRefs: [source],
    },
    outputs: ['reading', 'print'],
  };
}

function canalDetails({ report: { canal } }: QuarterSource) {
  const observationPeriod = canal.observation_period ?? null;
  const asOf = observationPeriod?.replace(/^(\d{4})Q([1-4])末$/, (_, year: string, quarter: string) =>
    year + ' 年第' + '一二三四'[Number(quarter) - 1] + '季度末');
  const facts = [
    canal.stock != null && '已交付且可租赁办公面积 ' + canal.stock + ' 万㎡',
    canal.rent_daily != null && '平均成交价格 ' + canal.rent_daily + ' 元/㎡/天',
    canal.vacancy != null && '空置率 ' + canal.vacancy + '%',
  ].filter(Boolean);
  return {
    observationPeriod,
    deliveredLeasableOfficeArea10kSqm: canal.stock ?? null,
    averageTransactionPricePerSqmDay: canal.rent_daily ?? null,
    vacancy: canal.vacancy ?? null,
    summary: facts.length ? (asOf ? '截至 ' + asOf + '，' : '') + facts.join('，') + '。' : '—',
  };
}

export async function buildOfficialReport(
  edition: ResearchEdition, client: SupabaseClient | null = null,
): Promise<OfficialReport> {
  const source = await readSource(edition);
  const { pack, report } = source;
  const review = resolveEditionReview(source);
  const metrics = officialMetrics(source, review);
  const [cityComparison, projects] = await Promise.all([
    buildCityComparison(source),
    readFocusProjects(source, client),
  ]);
  const { stock } = report;
  return {
    edition, title: pack.title, scope: pack.scope, sourceLabel: report.source_label,
    coreAreas: pack.areas,
    defaultRegions: [...new Set(pack.default_regions.filter(area => pack.areas.includes(area)))].slice(0, 2),
    rentDefinition: pack.unit_notes.rent,
    review, metrics,
    submarketLevels: rankSubmarketLevels(metrics, edition, 'desc', pack.areas),
    cityComparison,
    regionalAbsorption: {
      period: edition, unit: '千㎡',
      rows: [...pack.areas, '其他'].map(area => {
        const matches = report.demand_comparison?.q2?.filter(([name]) => name === area);
        return { area, value: matches?.length === 1 ? matches[0][1] : null };
      }),
    },
    stock: {
      source: stock.source, unit: '万㎡', total: stock.total ?? null,
      gradeA: stock.grade_a ?? null, premium: stock.premium ?? null, regular: stock.regular ?? null,
      gradeB: stock.grade_b ?? null, gradeAIncludesPremium: true, note: '甲级已包含超甲级。',
    },
    gradeB: buildGradeB(source),
    industry: buildIndustry(source),
    forecast: resolveForecastPeriods(source, review),
    projects: { ...projects, canal: { ...projects.canal, ...canalDetails(source) } },
    macro: {
      source: report.macro.source,
      items: report.macro.items.map(([indicator, value, change, observationPeriod]) => ({
        indicator, value, change, observationPeriod,
      })),
    },
  };
}
