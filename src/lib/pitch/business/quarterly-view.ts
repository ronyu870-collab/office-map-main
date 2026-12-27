import { randomUUID } from 'node:crypto';
import { loadDataAuthority } from '@/src/lib/business-core/authority/serverAuthority';
import { buildOfficialReport } from '@/src/lib/quarterly-research/reading/officialReport';
import type { OfficialReport } from '@/src/lib/quarterly-research/reading/types';
import { canReadQuarterlyResearch, isResearchEdition } from '@/src/config/quarterlyResearch';
import {
  loadClassicResearchDetails,
  loadQuarterlyFlagshipPayload,
} from '@/src/lib/quarterly-research/flagshipAdapter';
import {
  describeResearchView,
  reportedCityComparison,
  reportedVacancyChanges,
  sectionNames,
  researchViewSchema,
  publicationSourceLabel,
  publicationUnits,
  type PublicationView,
  type ResearchView,
} from '@/src/lib/quarterly-research/readingView';
import { slideContentSchema, type SlideContent } from '../contracts/content';
import { digest, type PitchContext } from '../../pitch-shared/data/store';
import type { QuarterlyFlagshipPayload } from '@/src/lib/quarterly-research/flagshipTypes';

type Table = { columns: string[]; rows: (string | number | null)[][]; source: string; note?: string };
function metricRows(payload: QuarterlyFlagshipPayload, view: ResearchView) {
  const at = view.filters.at;
  return at && at !== payload.edition
    ? payload.priorDisclosed.filter((r) => r.period === at)
    : payload.metrics;
}
function chartTable(payload: QuarterlyFlagshipPayload, view: ResearchView): Table {
  const f = view.filters;
  const area = f.area ?? f.a ?? 'CBD',
    peer = f.peer ?? f.b ?? '全市';
  const is = (...ids: string[]) => ids.includes(view.section);
  const history =
    is('scene-history', 'time', 'history', 't-demand', 't-rent', 't-vacancy', 't-regions', 'compare-time') ||
    f.dataset === 'history';
  if (view.reader === 'flagship' && is('scene-history') && f.mode === 'reported') {
    if (f.chart === 'regional') {
      const changes = reportedVacancyChanges(payload);
      return {
        columns: ['子市场', '空置率环比（个百分点）'],
        rows: changes.map(row => [row.area, row.vacDelta]),
        source: [...new Set(changes.map(row => row.source).filter(Boolean))].join('、') || payload.sourceLabel,
      };
    }
    return {
      columns: ['观察期', '新增供应（万㎡）', '净吸纳量（万㎡）', '净有效租金（元/㎡/月）', '空置率（%）'],
      rows: reportedCityComparison(payload).map(row => [row.period, row.supply, row.absorption, row.rent, row.vacancy]),
      source: [...new Set([
        payload.citySummary.source,
        ...(!f.chart ? reportedVacancyChanges(payload).map(row => row.source) : []),
      ].filter(Boolean))].join('、') || payload.sourceLabel,
    };
  }
  if (history) {
    const regional =
      f.mode === 'multiples' || is('t-regions', 'compare-time', 'space', 'ranking', 'scatter', 'compare');
    const names = regional ? [...new Set([area, peer])] : ['全市'];
    const point = f.point || f.at || payload.edition;
    const series = names.flatMap((name) =>
      (name === '全市' ? payload.history.citySeries : payload.history.submarketSeries[name] || []).filter(
        (row) => row.period === point && row.status === 'reported',
      ),
    );
    return {
      columns: [
        '观察期',
        '区域',
        '净有效租金（元/㎡/月）',
        '空置率（%）',
        '新增供应（万㎡）',
        '净吸纳量（万㎡）',
      ],
      rows: series.map((r) => [r.period, r.area, r.rent, r.vacancy, r.supply, r.absorption]),
      source: payload.sourceLabel,
      note: series.length
        ? payload.history.provenanceNote
        : point + ' 为示意时点或缺少正式披露；不作为正式数值引用。',
    };
  }
  if (is('forecast', 't-outlook', 'scene-outlook') && f.chart !== 'industry' && f.chart !== 'projects') {
    const combined = f.scope === 'ab';
    const share =
      f.share &&
      (combined ? payload.forecast.sharesAB : payload.forecast.sharesA).find((row) => row.area === f.share);
    return share
      ? {
          columns: ['子市场', '预测供应占比（%）'],
          rows: [[share.area, share.pct]],
          source: payload.forecast.source,
          note: payload.forecast.note,
        }
      : {
          columns: ['年份', combined ? '甲乙级供应预测（万㎡）' : '甲级供应预测（万㎡）'],
          rows: payload.forecast.years.map((year, i) => [
            year,
            (combined ? payload.forecast.seriesAB : payload.forecast.seriesA)[i] ?? null,
          ]),
          source: payload.forecast.source,
          note: payload.forecast.note,
        };
  }
  if (is('topics', 'demand') || f.chart === 'industry')
    return {
      columns: ['行业', '成交面积占比（%）'],
      rows: payload.industry.items.map((i) => [i.name, i.value]),
      source: payload.industry.source,
      note: payload.industry.scopeNote,
    };
  if (is('projects') || f.chart === 'projects') {
    const zone = f.zone === 'lize' ? 'lize' : f.zone === 'canal' ? 'canal' : 'cbd',
      data = payload.projects[zone];
    return {
      columns: ['项目', '预计交付'],
      rows: data.items.filter((i) => !f.project || i.id === f.project).map((i) => [i.name, i.deliveryYear]),
      source: data.source,
      note: data.note,
    };
  }
  if (is('macro', 'scene-appendix'))
    return {
      columns: ['指标', '数值', '观察期'],
      rows: payload.macro.items.map((i) => [i.indicator, i.value, i.period]),
      source: payload.macro.source,
    };
  if (is('gradeb') || (is('scene-spatial') && f.table === '1' && f.tab === 'gradeB'))
    return {
      columns: payload.gradeB.headers,
      rows: payload.gradeB.rows,
      source: payload.gradeB.source,
      note: payload.gradeB.note,
    };
  if (is('stock') || (is('scene-spatial') && f.table === '1' && f.tab === 'stock'))
    return {
      columns: ['区域', '存量占比（%）'],
      rows: payload.stock.shares.map((i) => [i.area, i.sharePct]),
      source: payload.stock.source,
      note: payload.stock.note,
    };
  if (is('library') || (is('scene-spatial') && f.table === '1')) {
    const rows = [...metricRows(payload, view)],
      sort = f.sort;
    if (sort === 'rent' || sort === 'stock' || sort === 'vacancy') {
      const value = (r: (typeof rows)[number]) => (sort === 'stock' ? r.stock10kSqm : r[sort]) ?? -Infinity;
      rows.sort(
        (a, b) =>
          Number(b.isCitywide) - Number(a.isCitywide) || (f.dir === 'asc' ? 1 : -1) * (value(a) - value(b)),
      );
    }
    return {
      columns: ['区域', '净有效租金（元/㎡/月）', '空置率（%）', '存量（万㎡）'],
      rows: rows.map((r) => [r.area, r.rent, r.vacancy, r.stock10kSqm]),
      source: [...new Set(rows.map((r) => r.source))].filter(Boolean).join('、') || payload.sourceLabel,
    };
  }
  if (
    is(
      'space',
      'ranking',
      'scatter',
      'compare',
      'scene-spatial',
      'scene-matrix',
      'cover',
      'overview',
      'scene-overview',
    )
  ) {
    const overview = is('cover', 'overview', 'scene-overview');
    const availableRows = metricRows(payload, view);
    const rows = availableRows.filter((row) =>
      overview ? row.isCitywide : row.area === area || row.area === peer,
    );
    const prior = f.prior === '1' || f.comparison === 'quarter' || f.trajectory === '1';
    return {
      columns: ['观察期', '区域', '净有效租金（元/㎡/月）', '空置率（%）', '存量（万㎡）'],
      rows: rows.flatMap((r) => [
        [r.period, r.area, r.rent, r.vacancy, r.stock10kSqm],
        ...(prior ? [[payload.previousId, r.area, r.priorRent, r.priorVacancy, r.priorStock10kSqm]] : []),
      ]),
      source: [...new Set(rows.map((r) => r.source).filter(Boolean))].join('、') || payload.sourceLabel,
    };
  }
  if (is('conclusion')) {
    return {
      columns: [],
      rows: [],
      source: payload.sourceLabel,
      note: [
        payload.conclusions.headline,
        payload.conclusions.analysis,
        ...payload.conclusions.threePoints.map((point) => point.label + '：' + point.text),
      ]
        .filter(Boolean)
        .join('。'),
    };
  }
  return {
    columns: [],
    rows: [],
    source: payload.sourceLabel,
    note: '本章节引用原报告位置；其图像与叙述未作为统计数值转录。',
  };
}

type Chart = Omit<Extract<SlideContent['blocks'][number], { kind: 'chart' }>, 'kind' | 'sourceIds'>;
type Figure = { title: string; chart: Chart; note?: string };

function chartFigures(p: QuarterlyFlagshipPayload, view: ResearchView): Figure[] {
  const f = view.filters,
    section = view.section;
  const history = [
    'scene-history',
    'time',
    'history',
    't-demand',
    't-rent',
    't-vacancy',
    't-regions',
    'compare-time',
  ].includes(section);
  const metric = (f.historyMetric || f.metric) === 'rent' ? 'rent' : 'vacancy';
  const names = { rent: '净有效租金', vacancy: '空置率', stock: '存量' };
  const units = { rent: '元/㎡/月', vacancy: '%', stock: '万㎡' };
  const area = f.area || f.a || 'CBD';
  if (view.reader === 'flagship' && section === 'scene-history' && f.mode === 'reported') {
    const figures: Figure[] = [];
    if (f.chart !== 'regional') {
      const rows = reportedCityComparison(p);
      figures.push({
        title: '全市甲级新增供应与净吸纳量',
        chart: {
          chartType: 'column',
          categories: rows.map(row => row.period),
          series: [
            { name: '新增供应', unit: '万㎡', values: rows.map(row => row.supply) },
            { name: '净吸纳量', unit: '万㎡', values: rows.map(row => row.absorption) },
          ],
        },
      });
    }
    if (f.chart !== 'supply') {
      const changes = reportedVacancyChanges(p);
      const selected = changes.findIndex(row => row.area === area);
      if (changes.some(row => row.vacDelta !== null)) figures.push({
        title: '子市场空置率环比变化',
        chart: {
          chartType: 'column',
          categories: changes.map(row => row.area),
          series: [{ name: '空置率环比变化', unit: '个百分点', values: changes.map(row => row.vacDelta) }],
          ...(selected >= 0 ? { emphasis: { kind: 'target', category: selected } as const } : {}),
        },
      });
    }
    return figures;
  }
  if (history) {
    const periods = p.history.citySeries.filter((row) => row.status === 'reported').map((row) => row.period);
    if (!periods.length) return [];
    const note =
      '原图时间范围 ' +
      p.history.periods[0] +
      '—' +
      p.history.historyEnd +
      '。正式披露从 ' +
      periods[0] +
      ' 起；此前的示意点不参与统计。';
    const regional = f.mode === 'multiples' || ['t-regions', 'compare-time'].includes(section);
    if (regional) {
      const regions =
        f.mode === 'multiples'
          ? f.chart === 'regional'
            ? [area]
            : p.coreAreas
          : [area, f.b || 'CBD'].filter((v, i, a) => a.indexOf(v) === i);
      return regions
        .map((name) => {
          const rows = name === '全市' ? p.history.citySeries : p.history.submarketSeries[name] || [];
          return {
            title: name + ' · ' + names[metric] + '走势',
            note,
            chart: {
              chartType: 'line',
              categories: periods,
              series: [
                {
                  name: names[metric],
                  unit: units[metric],
                  values: periods.map(
                    (t) => rows.find((r) => r.period === t && r.status === 'reported')?.[metric] ?? null,
                  ),
                },
              ],
            } satisfies Chart,
          };
        })
        .filter((figure) => figure.chart.series[0].values.some((value) => value !== null));
    }
    const city = p.history.citySeries.filter((row) => row.status === 'reported');
    const figures: Figure[] = [];
    if (
      (!f.chart && ['scene-history', 'time', 'history', 't-demand'].includes(section)) ||
      f.chart === 'supply'
    )
      figures.push({
        title: '全市新增供应与净吸纳量',
        note,
        chart: {
          chartType: 'column',
          categories: periods,
          series: [
            { name: '新增供应', unit: '万㎡', values: city.map((r) => r.supply) },
            { name: '净吸纳量', unit: '万㎡', values: city.map((r) => r.absorption) },
          ],
        },
      });
    for (const m of ['rent', 'vacancy'] as const) {
      if (
        f.chart === 'supply' ||
        section === 't-demand' ||
        (section === 't-rent' && m !== 'rent') ||
        (section === 't-vacancy' && m !== 'vacancy')
      )
        continue;
      figures.push({
        title: '全市' + names[m] + '走势',
        note,
        chart: {
          chartType: 'line',
          categories: periods,
          series: [{ name: names[m], unit: units[m], values: city.map((row) => row[m]) }],
        },
      });
    }
    return figures.filter((figure) => figure.chart.series.some((s) => s.values.some((v) => v !== null)));
  }
  if (section === 'scene-matrix' || section === 'scatter') {
    const rows = metricRows(p, view).filter(
      (row) => row.isCoreSubmarket && row.rent !== null && row.vacancy !== null,
    );
    const periods = f.trajectory === '1' ? [true, false] : [false];
    if (!rows.length) return [];
    return periods
      .map((prior) => {
        const selected = rows.findIndex((row) => row.area === area);
        return {
          title: (prior ? p.previousShortTitle : p.shortTitle) + ' · 租金与空置率矩阵',
          chart: {
            chartType: 'scatter',
            categories: rows.map((r) => r.area),
            xAxis: {
              label: '净有效租金',
              unit: units.rent,
              values: rows.map((r) => (prior ? r.priorRent : r.rent)),
            },
            ...(selected >= 0 ? { emphasis: { kind: 'target', category: selected } } : {}),
            series: [
              { name: '空置率', unit: '%', values: rows.map((r) => (prior ? r.priorVacancy : r.vacancy)) },
            ],
          } satisfies Chart,
        };
      })
      .filter((figure) =>
        figure.chart.series[0].values.some((v, i) => v !== null && figure.chart.xAxis.values[i] !== null),
      );
  }
  if (['ranking', 'scene-spatial', 'space'].includes(section) && f.table !== '1') {
    const m = f.metric === 'stock' ? 'stock' : f.metric === 'rent' ? 'rent' : 'vacancy';
    const value = (r: QuarterlyFlagshipPayload['metrics'][number]) => (m === 'stock' ? r.stock10kSqm : r[m]);
    const rows = metricRows(p, view)
      .filter((row) => row.isCoreSubmarket)
      .sort((a, b) => (value(b) ?? -Infinity) - (value(a) ?? -Infinity));
    if (!rows.some((row) => value(row) !== null)) return [];
    return [
      {
        title: '子市场' + names[m] + '分布',
        chart: {
          chartType: 'column',
          categories: rows.map((r) => r.area),
          series: [{ name: names[m], unit: units[m], values: rows.map(value) }],
          emphasis: {
            kind: 'target',
            category: Math.max(
              0,
              rows.findIndex((row) => row.area === area),
            ),
          },
        },
      },
    ];
  }
  if (
    section === 'scene-outlook' ||
    section === 'forecast' ||
    section === 't-outlook' ||
    section === 'topics' ||
    section === 'demand'
  ) {
    if (f.chart === 'projects') return [];
    if (f.chart === 'industry' || section === 'topics' || section === 'demand')
      return [
        {
          title: '行业成交面积占比',
          chart: {
            chartType: 'column',
            categories: p.industry.items.map((i) => i.name),
            series: [{ name: '成交面积占比', unit: '%', values: p.industry.items.map((i) => i.value) }],
          },
        },
      ];
    const ab = f.scope === 'ab',
      shares = ab ? p.forecast.sharesAB : p.forecast.sharesA;
    if (f.share && shares.some((row) => row.area === f.share))
      return [
        {
          title: '子市场未来供应占比',
          chart: {
            chartType: 'column',
            categories: shares.map((r) => r.area),
            series: [{ name: '预计供应占比', unit: '%', values: shares.map((r) => r.pct) }],
          },
        },
      ];
    return [
      {
        title: (ab ? '甲乙级' : '甲级') + '未来供应预测',
        chart: {
          chartType: 'column',
          categories: p.forecast.years,
          series: [{ name: '预测供应', unit: '万㎡', values: ab ? p.forecast.seriesAB : p.forecast.seriesA }],
        },
      },
    ];
  }
  return [];
}

// 仅从当期正式报告投影单图，不接受阅读端传入的数值、项目资料或旧版历史序列。
function publicationFigure(report: OfficialReport, view: PublicationView): Figure & { refs: readonly string[] } {
  const { unit, filters } = view;
  const { current, previous } = report.cityComparison;
  const title = publicationUnits[unit].label;
  if (unit === 'supply' || unit === 'rent-vacancy' || unit === 'current-supply') {
    const rows = unit === 'current-supply' ? [current] : [previous, current];
    const levels = unit === 'rent-vacancy';
    const absent = rows.find(row => row.supply == null && row.newProjects === 0);
    return { title, refs: rows.flatMap(row => row.sourceRefs),
      note: !levels && absent ? absent.period + ' 无新增项目，未披露新增供应面积。' : '北京甲级写字楼市场',
      chart: { chartType: levels ? 'line' : 'column', categories: rows.map(row => row.period),
        series: levels ? [
          { name: '净有效租金', unit: '元/㎡/月', values: rows.map(row => row.rent) },
          { name: '空置率', unit: '%', values: rows.map(row => row.vacancy) },
        ] : [
          { name: '新增供应', unit: '万㎡', values: rows.map(row => row.supply) },
          { name: '净吸纳量', unit: '万㎡', values: rows.map(row => row.absorption) },
        ] } };
  }
  if (unit === 'industry') {
    const { industry: { title, data, provenance, outputs } } = report;
    if (provenance.status !== 'reported' || provenance.review !== 'accepted' || !outputs.some(item => item === 'pitch'))
      throw new Error('PITCH_DATA_UNAVAILABLE');
    return { title, note: provenance.scopeStatement, refs: provenance.sourceRefs,
      chart: { chartType: 'bar', categories: data.items.map(row => row.name),
        series: [{ name: '成交面积占比', unit: '%', values: data.items.map(row => row.value) }] } };
  }
  if (unit === 'forecast') {
    const scope = filters.scope === 'ab' ? 'combined' : 'gradeA';
    // 仅从已核定期间取数，按原顺序保留 null。缺少授权或期间不符时不隐去某一年继续出图。
    const rows = report.forecast.chart.filter(row => row.scope === scope);
    if (!rows.length || rows.some(row => row.provenance.review !== 'accepted'
      || !['reported_year', 'remaining_year', 'full_year'].includes(row.period)
      || row.provenance.status !== 'forecast_total' || !row.outputs.some(output => output === 'pitch')
      || row.provenance.observationPeriod !== row.year || row.provenance.periodKind !== row.period))
      throw new Error('PITCH_DATA_UNAVAILABLE');
    return { title: rows[0].provenance.scopeStatement, refs: rows.flatMap(row => row.provenance.sourceRefs),
      note: '按各期披露的预测期间列示',
      chart: { chartType: 'column', categories: rows.map(row => row.period === 'reported_year' ? row.year + 'F 预测'
        : row.year + (row.period === 'remaining_year' ? ' 年内剩余' : ' 年全年')),
        series: [{ name: '新增供应预测', unit: '万㎡', values: rows.map(row => row.data) }] } };
  }
  const metrics = report.metrics.filter(row => row.period === report.edition && row.isCoreSubmarket
    && !row.isCitywide && report.coreAreas.includes(row.area));
  const categories = unit === 'scatter' ? metrics.map(row => row.area)
    : report.submarketLevels.filter(row => row.period === report.edition).map(row => row.area);
  const focus = categories.indexOf(filters.area);
  if (categories.length !== 8 || new Set(categories).size !== 8 || categories.some(name => !report.coreAreas.includes(name))
    || filters.area && focus < 0 || filters.peer && !categories.includes(filters.peer)) throw new Error('PITCH_DATA_UNAVAILABLE');
  const emphasis = focus < 0 ? undefined : { kind: 'target' as const, category: focus };
  const refs = metrics.map(row => row.source);
  const note = [filters.area && '关注' + filters.area, filters.peer && '对照' + filters.peer].filter(Boolean).join(' · ')
    || '北京八个核心子市场';
  if (unit === 'scatter') return { title, note, refs,
    chart: { chartType: 'scatter', categories, emphasis,
      xAxis: { label: '净有效租金', unit: '元/㎡/月', values: metrics.map(row => row.rent) },
      series: [{ name: '空置率', unit: '%', values: metrics.map(row => row.vacancy) }] } };
  const absorption = unit === 'absorption';
  if (absorption && report.regionalAbsorption.period !== report.edition) throw new Error('PITCH_DATA_UNAVAILABLE');
  const values = new Map(absorption ? report.regionalAbsorption.rows.map(row => [row.area, row.value] as const)
    : metrics.map(row => [row.area, row.vacancy] as const));
  return { title, note, refs: absorption ? current.sourceRefs : refs,
    chart: { chartType: 'bar', categories, emphasis,
      series: [{ name: absorption ? '净吸纳量' : '空置率', unit: absorption ? report.regionalAbsorption.unit : '%',
        values: categories.map(name => values.get(name) ?? null) }] } };
}

async function publicationSlide(ctx: PitchContext, edition: OfficialReport['edition'], view: PublicationView,
  asOf: string, language: 'zh' | 'en') {
  const grant = await loadDataAuthority(ctx.client, ctx.identity, ctx.signal, 'pitch');
  if (!grant.grants.includes('query:quarter') || !grant.grants.includes('export:internal')) throw new Error('QUERY_DENIED');
  // 不带楼宇客户端，避免把楼宇库授权的其他资料混入季报引用。
  const report = await buildOfficialReport(edition);
  const figure = publicationFigure(report, view);
  const version = digest(Buffer.from(JSON.stringify({
    revision: 'quarterly-publication/1', edition, view, figure, review: report.review,
    rentDefinition: report.rentDefinition,
  })));
  const id = randomUUID();
  const slide = slideContentSchema.parse({
    protocol: 'colliers-pitch/1', title: figure.title, subtitle: figure.note, locale: language,
    blocks: [{ kind: 'chart', ...figure.chart, sourceIds: [id] }],
    sources: [{ id, kind: 'record', label: publicationSourceLabel(edition, view),
      locator: edition + ' / ' + describeResearchView(view), version, quarterly: { edition, view }, dataAsOf: asOf }],
    dataAsOf: asOf, disclosure: 'internal', isTestData: false,
  });
  return { slides: [slide], version };
}

export async function quarterlyViewSlides(
  ctx: PitchContext,
  period: { year: number; quarter: number },
  view: ResearchView,
  asOf: string,
  language: 'zh' | 'en',
) {
  const edition = period.year + 'Q' + period.quarter;
  if (!isResearchEdition(edition)) throw new Error('PITCH_DATA_UNAVAILABLE');
  const { actorId, effectiveUserId, expiresAt } = ctx.identity;
  if (!actorId || actorId !== effectiveUserId || !Number.isFinite(expiresAt) || expiresAt <= Date.now())
    throw new Error('QUERY_DENIED');
  const [role, account] = await Promise.all([
    ctx.client.from('user_roles').select('role').eq('user_id', actorId).maybeSingle(),
    ctx.client.auth.admin.getUserById(actorId),
  ]);
  if (
    role.error ||
    account.error ||
    !canReadQuarterlyResearch(role.data?.role) ||
    account.data.user?.id !== actorId ||
    account.data.user.app_metadata?.must_change_password
  )
    throw new Error('QUERY_DENIED');
  if (view.reader === 'publication') {
    const parsed = researchViewSchema.safeParse(view);
    if (!parsed.success || parsed.data.reader !== 'publication') throw new Error('PITCH_DATA_UNAVAILABLE');
    return publicationSlide(ctx, edition, parsed.data, asOf, language);
  }
  const payload = await loadQuarterlyFlagshipPayload(edition, ctx.identity);
  let table = chartTable(payload, view),
    figures = chartFigures(payload, view);
  if (
    view.reader === 'classic' &&
    ['leed', 'transit', 'demand', 'stock', 't-outlook'].includes(view.section)
  ) {
    const f = view.filters,
      details = await loadClassicResearchDetails(edition);
    if (view.section === 'leed') {
      const certified = f.leed !== 'premium';
      const rows = (details.leed?.rows || []).filter((row) => !f.leedArea || row.area === f.leedArea);
      const value = (raw?: string) =>
        raw != null && raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
      table = {
        columns: [],
        rows: [],
        source: details.leed?.source || payload.sourceLabel,
        note: rows.length ? details.leed?.sample_date_note : '本期未披露 LEED 分区数据。',
      };
      figures = rows.length
        ? [
            {
              title: certified ? '认证与未认证楼宇空置率' : '认证楼宇租金溢价',
              chart: {
                chartType: 'column',
                categories: rows.map((r) => r.area),
                series: certified
                  ? [
                      {
                        name: '认证',
                        unit: '%',
                        values: rows.map((r) => value(r.certified_vacancy_percent)),
                      },
                      {
                        name: '未认证',
                        unit: '%',
                        values: rows.map((r) => value(r.noncertified_vacancy_percent)),
                      },
                    ]
                  : [{ name: '租金溢价', unit: '%', values: rows.map((r) => value(r.rent_premium_percent)) }],
              },
            },
          ]
        : [];
    } else if (view.section === 'demand') {
      const choice = f.demand === 'q1' ? 'q1' : 'q2',
        rows = details.demand?.[choice] || [];
      table = {
        columns: ['子市场', '净吸纳量（千㎡）'],
        rows,
        source: payload.sourceLabel,
        note: details.demandNote,
      };
      figures = rows.some((row) => row[1] !== null)
        ? [
            {
              title: (choice === 'q1' ? payload.previousShortTitle : payload.shortTitle) + '分区净吸纳量',
              chart: {
                chartType: 'column',
                categories: rows.map((r) => r[0]),
                series: [{ name: '净吸纳量', unit: '千㎡', values: rows.map((r) => r[1]) }],
              },
            },
          ]
        : [];
    } else if (view.section === 'transit') {
      const item = details.rail?.items?.[Number(f.rail || 0)];
      table = {
        columns: ['线路', '原报告说明'],
        rows: item ? [Array.isArray(item) ? item : [item.label, item.title + '。' + item.description]] : [],
        source: details.rail?.source || payload.sourceLabel,
        note: '建设进度与预计开通日期均为该期报告的观察。',
      };
      figures = [];
    } else if (view.section === 'stock' && f.stockView !== 'area') {
      table = {
        columns: ['楼宇等级', '面积（万㎡）'],
        rows: [
          ['超甲级', payload.stock.premium],
          ['普通甲级', payload.stock.regular],
          ['乙级', payload.stock.gradeB],
        ],
        source: payload.stock.source,
        note: payload.stock.note,
      };
      figures = [
        {
          title: '分等级办公存量',
          chart: {
            chartType: 'column',
            categories: table.rows.map((r) => String(r[0])),
            series: [
              {
                name: '建筑面积',
                unit: '万㎡',
                values: [payload.stock.premium, payload.stock.regular, payload.stock.gradeB],
              },
            ],
          },
        },
      ];
    } else if (view.section === 't-outlook') {
      table = {
        columns: [],
        rows: [],
        source: payload.sourceLabel,
        note: '本章的连续走势为演示曲线；请返回原图核对当期展望说明。',
      };
      figures = [];
    }
  }
  const section = sectionNames[view.section],
    scope = describeResearchView(view);
  const sourceId = randomUUID(),
    sourceIds = [sourceId];
  const version = digest(
    Buffer.from(JSON.stringify({ edition, view, table, figures, sha256: payload.sourceSha256 })),
  );
  const source = {
    id: sourceId,
    kind: 'record',
    label: table.source || payload.sourceLabel,
    locator: edition + ' / ' + section,
    version,
    quarterly: { edition, view },
    ...(payload.sourceSha256 ? { sha256: payload.sourceSha256 } : {}),
    dataAsOf: asOf,
  };
  const page = (title: string, blocks: SlideContent['blocks'], subtitle = '北京写字楼季度报告') =>
    slideContentSchema.parse({
      protocol: 'colliers-pitch/1',
      title,
      subtitle: edition + ' 季报 · ' + subtitle,
      locale: language,
      blocks,
      sources: [source],
      dataAsOf: asOf,
      disclosure: 'internal',
      isTestData: false,
    });
  const slides = figures.map((figure) => {
    const chart = figure.chart;
    const selected = chart.categories.indexOf(view.filters.point || view.filters.at || '');
    const focusValue = selected >= 0 && chart.series.length === 1 ? chart.series[0].values[selected] : null;
    const readout =
      focusValue != null
        ? '选中 ' + chart.categories[selected] + '：' + focusValue + ' ' + chart.series[0].unit
        : '';
    return page(
      figure.title,
      [{ kind: 'chart', ...chart, sourceIds }],
      figure.note?.includes('示意')
        ? [readout, '仅绘披露值，示意段见原图'].filter(Boolean).join(' · ')
        : '北京写字楼季度报告',
    );
  });
  if (
    table.rows.length &&
    (!slides.length || ['scene-matrix', 'scatter', 'compare'].includes(view.section) ||
      (view.section === 'scene-history' && view.filters.mode === 'reported' && view.filters.chart !== 'regional'))
  ) {
    if (table.columns.length <= 6) {
      slides.push(page(section, [{ kind: 'table', columns: table.columns, rows: table.rows, sourceIds }]));
    } else {
      // Source grade-B tables repeat QoQ and YoY for rent and vacancy. Keep their original groups.
      for (const [title, indices] of [
        ['存量与租金', [0, 1, 2, 3, 4]],
        ['空置率', [0, 5, 6, 7]],
      ] as const) {
        slides.push(
          page(section + ' · ' + title, [
            {
              kind: 'table',
              columns: indices.map((index) => table.columns[index]),
              rows: table.rows.map((row) => indices.map((index) => row[index])),
              sourceIds,
            },
          ]),
        );
      }
    }
  }
  const notes = [
    ...new Set(
      [scope, ...figures.map((f) => f.note), table.note, payload.scope].filter((s): s is string =>
        Boolean(s),
      ),
    ),
  ];
  slides.push(
    page(
      slides.length ? section + ' · 来源与口径' : section,
      notes.map((text) => ({ kind: 'paragraph', text, sourceIds })),
    ),
  );
  return { slides, version };
}
