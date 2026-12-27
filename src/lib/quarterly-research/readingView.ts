import { z } from 'zod';
import type { ResearchEditionId } from '@/src/config/quarterlyResearch';
import type { QuarterlyFlagshipPayload } from './flagshipTypes';
import { formatVacancyChange } from './formatVacancyChange';

export const historyModes = ['reported', 'city', 'multiples'] as const;
export function defaultHistoryMode(params: URLSearchParams): (typeof historyModes)[number] {
  // Previously published chart links used the city timeline without an explicit mode.
  const chart = params.get('chart');
  if (chart === 'regional') return 'multiples';
  if (chart === 'supply' || chart === 'rent-vacancy' || params.has('point')) return 'city';
  return 'reported';
}

export function reportedCityComparison(payload: QuarterlyFlagshipPayload<ResearchEditionId>) {
  const reported = payload.history.citySeries.filter(point => point.status === 'reported');
  const prior = reported.find(point => point.period === payload.previousId);
  const current = reported.find(point => point.period === payload.edition);
  const city = payload.citySummary;
  return [
    { period: payload.previousId, label: payload.previousShortTitle, supply: prior?.supply ?? null,
      absorption: city.absorptionPrevious ?? prior?.absorption ?? null, rent: city.priorRent, vacancy: city.priorVacancy },
    { period: payload.edition, label: payload.shortTitle, supply: city.supply ?? current?.supply ?? null,
      absorption: city.absorption ?? current?.absorption ?? null, rent: city.rent, vacancy: city.vacancy },
  ];
}

export function reportedVacancyChanges(payload: QuarterlyFlagshipPayload<ResearchEditionId>) {
  return payload.metrics.filter(row => row.isCoreSubmarket).map(row => {
    const vacDeltaText = formatVacancyChange(row.vacancyQoqReported, 'number');
    const numeric = /^[+-]?\d+(?:\.\d+)?$/.test(vacDeltaText) ? Number(vacDeltaText) : null;
    return { area: row.area, vacDelta: numeric, vacDeltaText, source: row.source };
  }).sort((a, b) => (b.vacDelta ?? -Infinity) - (a.vacDelta ?? -Infinity));
}


export const quadrantAreas = [
  '全市',
  'CBD',
  '东城商务区',
  '金融街',
  '燕莎',
  '中关村',
  '望京-酒仙桥',
  '亚奥',
  '丽泽',
] as const;
export const sectionNames: Record<string, string> = {
  'scene-overview': '全市季度摘要',
  'scene-history': '历史走势',
  'scene-spatial': '子市场分布',
  'scene-matrix': '租金与空置率对比',
  'scene-outlook': '未来供应与需求',
  'scene-appendix': '来源与口径',
  cover: '报告封面',
  overview: '全市季度摘要',
  time: '历史走势',
  history: '历史走势',
  't-demand': '供需走势',
  't-vacancy': '空置率走势',
  't-rent': '租金走势',
  't-regions': '区域走势',
  't-outlook': '供应展望',
  space: '子市场分布',
  ranking: '分区排名',
  scatter: '租金与空置率矩阵',
  compare: '区域比较',
  'compare-time': '区域历史比较',
  forecast: '未来供应',
  topics: '成交需求',
  leed: '绿色认证',
  projects: '重点项目',
  transit: '轨道交通',
  macro: '宏观经济',
  gradeb: '乙级市场',
  library: '资料索引',
  conclusion: '市场结论',
  stock: '存量结构',
  demand: '成交需求',
};
const choice =
  (...values: string[]) =>
  (value: string) =>
    values.includes(value);
const identifier = (value: string) => /^[\p{L}\d _.-]{1,64}$/u.test(value);
const flag = choice('0', '1');
const metric = choice('rent', 'vacancy', 'stock');
const area = choice(...quadrantAreas);
const quarter = (value: string) => /^20\d{2}Q[1-4]$/.test(value);
const validators: Record<string, (value: string) => boolean> = {
  chart: choice('supply', 'rent-vacancy', 'regional', 'industry', 'forecast', 'projects'),
  area,
  peer: area,
  metric,
  prior: flag,
  mode: choice(...historyModes),
  historyMetric: metric,
  unified: flag,
  point: quarter,
  table: flag,
  tab: choice('gradeA', 'gradeB', 'stock'),
  sort: choice('default', 'rent', 'stock', 'vacancy'),
  dir: choice('asc', 'desc'),
  trajectory: flag,
  scope: choice('a', 'ab'),
  zone: choice('cbd', 'lize', 'canal'),
  share: identifier,
  project: identifier,
  appendix: flag,
  a: area,
  b: area,
  at: quarter,
  pin: flag,
  topic: choice('industry', 'leed', 'projects'),
  back: identifier,
  dataset: choice('reported', 'history'),
  tools: flag,
  comparison: choice('none', 'quarter', 'year'),
  baseline: choice('quarter', 'year'),
  quadrant: choice('none', 'lh', 'hh', 'll', 'hl'),
  cutRent: (v) => /^\d{1,4}(\.\d{1,2})?$/.test(v),
  cutVac: (v) => /^\d{1,3}(\.\d{1,2})?$/.test(v),
  outlook: choice('rent', 'vacancy', 'supply'),
  stockView: choice('area', 'grade'),
  leed: choice('premium', 'vacancy'),
  demand: choice('q1', 'q2'),
  supplyCompare: flag,
  projectIndex: (v) => /^\d{1,2}$/.test(v),
  leedArea: area,
  rail: identifier,
  focus: identifier,
  focusMode: identifier,
  focusMetric: identifier,
  focusExt: identifier,
  focusContext: identifier,
  readingFrom: identifier,
};
export const validSection = (value: string) => Object.hasOwn(sectionNames, value);
export function cleanResearchFilters(params: URLSearchParams) {
  const clean: Record<string, string> = {};
  for (const [key, validate] of Object.entries(validators)) {
    const value = params.get(key);
    if (value && validate(value)) clean[key] = value;
  }
  return clean;
}
const legacyResearchViewSchema = z.strictObject({
  reader: z.enum(['classic', 'flagship']),
  section: z.string().refine(validSection),
  filters: z
    .record(z.string(), z.string())
    .refine((filters) =>
      Object.entries(filters).every(
        ([key, value]) => Object.hasOwn(validators, key) && validators[key](value),
      ),
    ),
});
// 新刊只引用一幅图。章节、图名与可传筛选共同构成白名单，不能复用旧版历史参数。
export const publicationUnits = {
  'current-supply': { section: 'scene-overview', label: '本季新增供应与净吸纳量', filters: [] },
  supply: { section: 'scene-history', label: '两期新增供应与净吸纳量', filters: [] },
  'rent-vacancy': { section: 'scene-history', label: '两期净有效租金与空置率', filters: [] },
  vacancy: { section: 'scene-spatial', label: '八区当季空置率', filters: ['area'] },
  absorption: { section: 'scene-spatial', label: '八区净吸纳量', filters: ['area'] },
  scatter: { section: 'scene-matrix', label: '八区净有效租金与空置率', filters: ['area', 'peer'] },
  industry: { section: 'scene-outlook', label: '成交行业', filters: [] },
  forecast: { section: 'scene-outlook', label: '新增供应预测', filters: ['scope'] },
} as const;
export type PublicationUnit = keyof typeof publicationUnits;
const publicationViewSchema = z.strictObject({
  reader: z.literal('publication'),
  section: z.string(),
  unit: z.enum(Object.keys(publicationUnits) as PublicationUnit[]),
  filters: z.record(z.string(), z.string()),
}).refine(({ section, unit, filters }) => {
  const item = publicationUnits[unit];
  const allowed: readonly string[] = item.filters;
  return item.section === section && Object.entries(filters).every(([key, value]) =>
    allowed.includes(key) && (key === 'scope' ? validators.scope(value) : area(value) && value !== '全市'))
    && (!filters.peer || !!filters.area && filters.area !== filters.peer);
}).transform(view => ({
  ...view,
  filters: Object.fromEntries(publicationUnits[view.unit].filters
    .filter(key => view.filters[key]).map(key => [key, view.filters[key]])),
}));
export const researchViewSchema = z.union([legacyResearchViewSchema, publicationViewSchema]);
export type ResearchView = z.infer<typeof researchViewSchema>;
export type PublicationView = z.infer<typeof publicationViewSchema>;

export function publicationView(unit: PublicationUnit, filters: Record<string, string> = {}): PublicationView {
  return publicationViewSchema.parse({ reader: 'publication', section: publicationUnits[unit].section, unit, filters });
}

export function publicationSourceLabel(edition: string, view: PublicationView) {
  const scope = view.unit === 'forecast' ? (view.filters.scope === 'ab' ? '甲乙级合计' : '甲级') : '';
  return ['高力国际《北京写字楼市场研究报告》', edition.replace('Q', '-Q'),
    scope + publicationUnits[view.unit].label].join(' · ');
}

export function researchView(reader: ResearchView['reader'], search: string): ResearchView {
  if (reader === 'publication') {
    const params = /^(?:\/|https?:\/\/)/.test(search)
      ? new URL(search, 'https://reader.invalid').searchParams : new URLSearchParams(search);
    // unit 是单图的唯一标识。旧阅读定位参数 chart 不得覆盖它，也不进入筛选和指纹。
    params.delete('chart');
    if (new Set(params.keys()).size !== params.size) throw new Error('季报引用参数重复');
    const section = params.get('section');
    const unit = params.get('unit');
    const filters = Object.fromEntries([...params].filter(([key]) => !['edition', 'unit', 'section'].includes(key)));
    return publicationViewSchema.parse({ reader, section, unit, filters });
  }
  const params = new URLSearchParams(search);
  const section = params.get('section') || '';
  const active = validSection(section) ? section : reader === 'classic' ? 'cover' : 'scene-overview';
  const filters = cleanResearchFilters(
    reader === 'classic' ? new URLSearchParams(params.get('view') || '') : params,
  );
  const currentKeys: Record<string, string[]> = {
    'scene-overview': ['prior'],
    'scene-history': ['area', 'mode', 'historyMetric', 'unified', 'point', 'chart'],
    'scene-spatial': ['area', 'metric', 'prior', 'table', 'tab', 'sort', 'dir'],
    'scene-matrix': ['area', 'peer', 'trajectory'],
    'scene-outlook': ['chart', 'scope', 'zone', 'share', 'project', 'appendix'],
    'scene-appendix': ['appendix'],
  };
  const relevant = currentKeys[active];
  if (reader === 'flagship' && relevant) {
    for (const key of Object.keys(filters)) if (!relevant.includes(key)) delete filters[key];
    const charts =
      active === 'scene-history'
        ? ['supply', 'rent-vacancy', 'regional']
        : ['industry', 'forecast', 'projects'];
    if (!charts.includes(filters.chart)) delete filters.chart;
    if (active === 'scene-history') {
      filters.mode ??= defaultHistoryMode(params);
      if (filters.mode === 'reported') {
        delete filters.point;
        delete filters.historyMetric;
        delete filters.unified;
        if (filters.chart === 'rent-vacancy') delete filters.chart;
      }
    }
  }
  return { reader, section: active, filters };
}

const filterLabels: Record<string, string> = {
  chart: '图表',
  area: '区域',
  a: '区域',
  peer: '对照',
  b: '对照',
  metric: '指标',
  historyMetric: '趋势指标',
  point: '观察期',
  at: '观察期',
  mode: '趋势范围',
  scope: '供应范围',
  zone: '项目地区',
  prior: '上期对照',
  trajectory: '历史轨迹',
  comparison: '比较',
  quadrant: '象限',
  cutRent: '租金分界',
  cutVac: '空置率分界',
  share: '供应占比',
  project: '选定项目',
  tab: '数据表',
};
const valueLabels: Record<string, string> = {
  supply: '供应与吸纳',
  'rent-vacancy': '租金与空置率',
  regional: '子市场趋势',
  industry: '行业需求',
  forecast: '未来供应',
  projects: '重点项目',
  rent: '净有效租金',
  vacancy: '空置率',
  stock: '存量',
  reported: '本期披露',
  city: '全市',
  multiples: '分区',
  a: '甲级',
  ab: '甲乙级',
  cbd: 'CBD',
  lize: '丽泽',
  canal: '通州运河',
  gradeA: '甲级',
  gradeB: '乙级',
  '1': '开启',
  '0': '关闭',
  quarter: '环比',
  year: '同比',
  lh: '低租金高空置',
  hh: '高租金高空置',
  ll: '低租金低空置',
  hl: '高租金低空置',
};
export function describeResearchView(view: ResearchView) {
  if (view.reader === 'publication') {
    const { area, peer, scope } = view.filters;
    return [publicationUnits[view.unit].label, area, peer && '对照' + peer,
      scope && (scope === 'ab' ? '甲乙级合计' : '甲级')].filter(Boolean).join(' · ');
  }
  const legacyTime = view.reader === 'classic' && view.section.startsWith('t-');
  return Object.entries(filterLabels)
    .flatMap(([key, label]) => {
      if (legacyTime && ['a', 'b', 'metric'].includes(key) && view.section !== 't-regions') return [];
      if (
        view.reader === 'flagship' &&
        view.section === 'scene-history' &&
        key === 'area' &&
        view.filters.mode !== 'multiples' &&
        !(view.filters.mode === 'reported' && view.filters.chart === 'regional')
      )
        return [];
      const value = view.filters[key];
      let description = valueLabels[value] ?? value;
      if (view.filters.mode === 'reported' && key === 'chart') {
        description = value === 'regional' ? '子市场空置率环比' : '全市供需与租空对照';
      }
      return value && value !== 'none' ? [label + '：' + description] : [];
    })
    .join(' · ');
}

export function quarterlyReadingHref(edition: string, view: ResearchView) {
  const params = new URLSearchParams({ edition, section: view.section });
  if (view.reader === 'publication') {
    const { unit, filters } = publicationViewSchema.parse(view);
    params.set('unit', unit);
    for (const [key, value] of Object.entries(filters)) params.set(key, value);
    return '/quarterly-research/v3?' + params;
  }
  if (view.reader === 'flagship') {
    for (const [key, value] of Object.entries(view.filters)) params.set(key, value);
  } else if (Object.keys(view.filters).length)
    params.set('view', new URLSearchParams(view.filters).toString());
  return '/quarterly-research' + (view.reader === 'flagship' ? '/v2' : '') + '?' + params;
}
