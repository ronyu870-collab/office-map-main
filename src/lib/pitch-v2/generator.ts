import { outlineEvidenceTopic } from './outline-types';
import { computeLeaseCostModel, DAYS_PER_RENT_MONTH } from './cost-model';
import { pitchOutlinePlanSchema, type OutlineSlideDraft, type PitchKnowledgeHighlight, type PitchMarketSnapshot, type PitchOutlinePlan } from './outline-types';
import { advisoryCopy } from './copy-guard';
import { pitchIntent, pitchMarketTargets, pitchTopicGuidance, type PitchEngineOptions } from './planner';
import { pairedMarketObservation, writeScenarioInsights } from './scenario-copy';
import type { PitchBuilding, PitchDataPort } from './server-data';
import { pitchDeckSchema, type LeaseCostCandidate, type PitchDeck, type PitchSlide, type SlideKind } from './types';

type SlideOf<K extends SlideKind> = Extract<PitchSlide, { kind: K }>;
type Note = { heading: string; body: string };
const pending = '待核实';
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 });
const measure = (value: number | null | undefined, unit = '') => value == null ? pending : `${number.format(value)}${unit ? ` ${unit}` : ''}`;
const vacancy = (value: number | null | undefined) => value == null ? pending : percent.format(value);
const picture = (building: PitchBuilding) => building.photoSrc ? { src: building.photoSrc, alt: building.name } : undefined;
const short = (value: string, length: number) => value.length <= length ? value : value.slice(0, length - 1).trimEnd() + '…';
const gradeName = (grade?: string) => grade ? ({ A: '甲级', P: '超甲级', B: '乙级' } as Record<string, string>)[grade] ?? grade : pending;
const quarterNote = (buildings: readonly PitchBuilding[]) => {
  const quarters = [...new Set(buildings.flatMap(row => row.quarterLabel ?? []))].sort();
  return quarters.length ? `高力国际正式季度数据 · ${quarters.join('、')}`
    : undefined;
};

function notesForBuilding(building: PitchBuilding, highlights: PitchKnowledgeHighlight[]) {
  return highlights.filter(item => item.buildingId ? item.buildingId === building.id : item.buildingName === building.name);
}

function sourceNotes(highlights: PitchKnowledgeHighlight[]) {
  const sources = [...new Set(highlights.map(item => item.source))];
  return sources.length ? `楼书 · ${short(sources.join('、'), 100)}` : undefined;
}

function contextualNotes(draft: OutlineSlideDraft, buildings: PitchBuilding[], highlights: PitchKnowledgeHighlight[], suggestion?: string) {
  const topic = draft.customTopic ?? draft.title;
  const guidance = pitchTopicGuidance(topic);
  const terms = guidance.map(item => item.aliases);
  const passages = highlights.filter(item => terms.length
    ? terms.some(pattern => pattern.test(`${item.title} ${item.excerpt}`))
    : topic.split(/[与及、，\s/]+/).some(word => word.length >= 2 && `${item.title} ${item.excerpt}`.includes(word))).slice(0, 2);
  const transit = /地铁|通勤|周边/.test(topic) ? buildings.filter(row => row.metroSummary) : [];
  const evidence = [
    ...transit.slice(0, 2).map(row => ({ heading: row.name, body: short(row.metroSummary!, 110) })),
    ...passages.map(item => ({ heading: short(`${item.buildingName} · ${item.title}`, 38), body: short(item.excerpt, 110) })),
  ].slice(0, 2);

  const action = suggestion ?? guidance[0]?.action ?? short(draft.purpose, 140);
  const points = [...evidence, { heading: '带看核验', body: action },
    { heading: '形成取舍', body: guidance[1]?.action ?? '请各业主按同一口径提交书面资料，把已确认事项和待跟进条件分开记录。' }];
  return { points, sourceNote: sourceNotes(passages) };
}

function decisionNotes(buildings: PitchBuilding[], plan: PitchOutlinePlan): Note[] {
  return [
    { heading: '推进对象', body: buildings.length ? buildings.slice(0, 4).map(row => row.name).join('、') : '补齐候选楼宇后再安排首轮带看。' },
    { heading: '空间核验', body: `按 ${number.format(plan.assumptions.areaSqm)} ㎡核对连续可租单元、交付日期和装修条件。` },
    { heading: '报价核验', body: '让业主按相同租期书面确认租金、物业费、免租、递增及提前进场。' },
  ];
}

function marketChart(market: PitchMarketSnapshot | undefined, topic: string): Pick<SlideOf<'chart-insight'>, 'chart' | 'metrics' | 'sourceNote'> | undefined {
  if (!market?.series.length) return;
  const preferVacancy = /空置率|空置走势/.test(topic) && !/租金/.test(topic);
  const wanted = preferVacancy ? 'vacancy' : 'rent';
  const preferred = market.series.filter(series => (series.metric ?? 'rent') === wanted);
  const metric = preferred.length ? wanted : market.series[0].metric ?? 'rent';
  const group = (preferred.length ? preferred : market.series.filter(series => (series.metric ?? 'rent') === metric)).slice(0, 4);
  const shared = group[0].categories.filter(category => group.every(series => series.categories.includes(category)));
  const selected = shared.length >= 2 || group.length === 1 ? group
    : [[...group].sort((a, b) => b.categories.length - a.categories.length)[0]];
  const categories = selected.length === 1 ? selected[0].categories : shared;
  return {
    chart: { type: categories.length > 1 ? 'line' : 'bar', unit: metric === 'rent' ? '净有效租金（元/㎡/月）' : '空置率（%）',
      categories, series: selected.map(series => ({
        name: series.name, values: categories.map(category => series.values[series.categories.indexOf(category)] * (metric === 'vacancy' ? 100 : 1)),
      })) },
    ...(market.headlineMetrics.length ? { metrics: market.headlineMetrics.slice(0, 3) } : {}),
    sourceNote: market.sourceNote,
  };
}

const scenarioFee = 30;
const scenarioDailyRent = 6;

function rentReference(row: PitchBuilding, market?: PitchMarketSnapshot) {
  const marketRent = market?.series.find(series => series.name === row.submarket && (series.metric ?? 'rent') === 'rent')?.values.at(-1);
  if (row.effectiveRent != null) return { value: row.effectiveRent / DAYS_PER_RENT_MONTH, basis: '楼宇净有效租金折算' };
  if (marketRent != null) return { value: marketRent / DAYS_PER_RENT_MONTH, basis: '商圈正式净有效租金折算' };
  return { value: scenarioDailyRent, basis: `情景价 ${scenarioDailyRent} 元/㎡/天` };
}

function costSlide(buildings: PitchBuilding[], plan: PitchOutlinePlan, market?: PitchMarketSnapshot) {
  const bases = new Set<string>();
  const candidates: LeaseCostCandidate[] = buildings.map(row => {
    const reference = rentReference(row, market);
    if (row.rentPerSqmDay == null) bases.add(reference.basis);
    return {
      buildingName: row.name, submarket: row.submarket, quoteRentPerSqmDay: row.rentPerSqmDay ?? reference.value,
      managementFeePerSqmMonth: row.managementFee ?? scenarioFee, rentFreeMonths: 0, annualEscalationPct: 0,
    };
  });
  const { rows } = computeLeaseCostModel(plan.assumptions, candidates);
  if (rows.some(row => !Number.isFinite(row.totalCost) || !Number.isFinite(row.estimatedDeposit))) {
    throw new Error('PITCH_ASSUMPTIONS_OUT_OF_RANGE');
  }
  const sourceNote = [
    quarterNote(buildings),
    ...[bases.size ? `缺报价用${[...bases].join('、')}估算` : null,
      buildings.some(row => row.managementFee == null) ? `缺物业费按 ${scenarioFee} 元/㎡/月估算` : null,
      '免租及递增暂按 0'].filter(Boolean),
  ].filter(Boolean).join('；') + '。';
  return { assumptions: plan.assumptions, candidates, sourceNote };
}

function comparison(buildings: PitchBuilding[]) {
  return {
    columns: [
      { key: 'market', label: '商圈' }, { key: 'rent', label: '净有效租金（元/㎡/月）', numeric: true },
      { key: 'vacancy', label: '空置率' }, { key: 'area', label: '季度总面积（㎡）', numeric: true },
      { key: 'grade', label: '楼宇等级' }, { key: 'quarter', label: '数据季度' },
    ],
    options: buildings.map(row => ({
      name: row.name,
      values: { market: row.submarket, rent: row.effectiveRent ?? pending, vacancy: vacancy(row.vacancyRate),
        area: row.totalArea ?? pending, grade: gradeName(row.grade), quarter: row.quarterLabel ?? pending },
    })),
  };
}

function metricFacts(row: PitchBuilding) {
  return [
    { label: '净有效租金', value: measure(row.effectiveRent, '元/㎡/月') },
    { label: '空置率', value: vacancy(row.vacancyRate) },
    { label: '季度总面积', value: measure(row.totalArea, '㎡') },
  ];
}

function buildSlide(draft: OutlineSlideDraft, plan: PitchOutlinePlan, buildings: PitchBuilding[],
  market: PitchMarketSnapshot | undefined, highlights: PitchKnowledgeHighlight[], index: number,
  copy?: ReadonlyMap<string, string>, suggestion?: string): PitchSlide {
  const { id, kind, title, purpose, buildingId } = draft;
  const insight = (slot: string) => copy?.get(`${id}.${slot}`);
  const base = { id, title, subtitle: insight(kind === 'cover' ? 'summary' : 'subtitle') ?? purpose };
  const row = buildingId ? buildings.find(item => item.id === buildingId) : buildings[0];
  const intent = pitchIntent(plan.prompt);
  const advised = contextualNotes(draft, buildings, highlights, suggestion);
  const decision = decisionNotes(buildings, plan);
  const unavailable = (heading: string, body: string): SlideOf<'key-points'> =>
    ({ ...base, kind: 'key-points', variant: 'structured-grid', points: [{ heading, body }, decision[2]] });

  switch (kind) {
    case 'cover': {
      const lead = plan.scenario === 'quarterly-brief'
        ? (market?.quarterLabel ? `数据截至 ${market.quarterLabel}，覆盖北京核心写字楼商圈。` : '覆盖北京核心写字楼商圈正式季度行情。')
        : plan.scenario === 'leasing-agency'
          ? (buildings.length ? `核心项目 ${buildings[0].name}${buildings.length > 1 ? `，对标 ${buildings.slice(1, 4).map(item => item.name).join('、')}` : ''}。` : '')
          : (buildings.length ? `本轮核验 ${buildings.slice(0, 3).map(item => item.name).join('、')}${buildings.length > 3 ? `等 ${buildings.length} 栋楼宇` : ''}。` : '');
      const summaryLine = plan.clientSummary.split('\n')[0]?.trim() ?? '';
      return { ...base, kind, variant: draft.variant as SlideOf<'cover'>['variant'],
        image: { src: '/occupier-insights/office-cover.webp', alt: '办公街区建筑环境' },
        recommendation: lead ? `${lead}\n${short(summaryLine, 64)}` : short(summaryLine, 90) };
    }
    case 'chapter-divider':
      return { ...base, kind, variant: draft.variant as SlideOf<'chapter-divider'>['variant'], chapter: index,
        verdict: purpose, agenda: ['核对选址优先级', '比较候选楼宇', '明确首轮谈判事项'] };
    case 'key-points':
      return { ...base, kind, variant: draft.variant as SlideOf<'key-points'>['variant'],
        points: draft.customTopic ? advised.points
          : plan.scenario === 'leasing-agency' ? [
            { heading: '目标租户画像', body: insight('0') ?? '优先锁定同商圈扩租、整合及租约临期客群，聚焦专业服务、金融及科技总部需求。' },
            { heading: '差异化定价与条件', body: insight('1') ?? '对照同商圈竞品净有效租金，按楼层与面积分层设置免租期、递增和交付激励。' },
            { heading: '渠道协同与带看转化', body: insight('2') ?? '统一项目核心卖点与楼层销控口径，联动经纪渠道开展定向邀约与带看复盘。' },
          ] : [
            { heading: '需求摘要', body: short(plan.clientSummary, 190) },
            { heading: '测算口径', body: `按 ${number.format(plan.assumptions.areaSqm)} ㎡及 ${plan.assumptions.termMonths} 个月比较。` },
            decision[1],
          ], ...(draft.customTopic && { sourceNote: advised.sourceNote }) };
    case 'chart-insight': {
      const chart = marketChart(market, draft.id === 'rent-trend' ? '租金' : draft.id === 'vacancy-trend' ? '空置率' : `${title} ${draft.customTopic ?? ''}`);
      if (!chart) return unavailable('正式季度行情待补充', '当前缺少获权的市场指标，可先按楼宇条件安排带看。');
      const isVacancy = chart.chart.unit.includes('空置');
      const action = insight('action');
      const observation = plan.scenario === 'quarterly-brief' && action && !isVacancy
        ? pairedMarketObservation(market, chart.chart) : undefined;
      return { ...base, kind, variant: draft.variant as SlideOf<'chart-insight'>['variant'], ...chart,
        insights: [...(observation ? [{ heading: '同口径走势', body: observation }] : []),
          { heading: plan.scenario === 'quarterly-brief' ? (action ? '成因待核' : isVacancy ? '空置率走势解读' : '租金走势解读')
          : plan.scenario === 'leasing-agency' ? '招租定价参照' : '用于报价谈判',
          body: action ?? (plan.scenario === 'quarterly-brief'
            ? (isVacancy
              ? '关注各商圈空置率高低分化与去化节奏，把握高空置板块的免租议价弹性与业主稳租重点。'
              : '对照核心商圈净有效租金连续季度走势，校准租户预算区间与业主挂牌定价基准。')
            : plan.scenario === 'leasing-agency'
              ? '以所在商圈正式季度走势为基准，动态校准项目挂牌报价与免租让利幅度。'
              : '把正式季度趋势作为询价参照，逐楼核对实际报价、免租与交付条件。') }] };
    }
    case 'kpi-showcase': {
      const splitUnit = (item: { label: string; value: string; detail?: string }) => {
        const match = /^([0-9,.\-]+)\s+(元\/㎡\/月|㎡|个月|栋)$/.exec(item.value.trim());
        if (!match) return item;
        const detail = item.detail ? `${match[2]} · ${item.detail}` : match[2];
        return { ...item, value: match[1], detail };
      };
      const marketKpis = plan.scenario === 'quarterly-brief' && market?.headlineMetrics.length
        ? market.headlineMetrics.slice(0, 4).map(splitUnit) : undefined;
      const buildingKpis = buildingId && row ? [
        { label: '净有效租金', value: row.effectiveRent != null ? number.format(row.effectiveRent) : pending, detail: row.effectiveRent != null ? '元/㎡/月' : undefined },
        { label: '空置率', value: vacancy(row.vacancyRate), detail: row.quarterLabel },
        { label: '季度总面积', value: row.totalArea != null ? number.format(row.totalArea) : pending, detail: row.totalArea != null ? '㎡' : undefined },
        { label: '所属商圈', value: row.submarket, detail: gradeName(row.grade) },
      ] : undefined;
      const conclusion = marketKpis ? purpose
        : plan.scenario === 'leasing-agency' ? '围绕项目正式季度租金与空置基线，校准招租定价区间与分阶段去化策略。'
        : buildingId && row ? decision[1].body : purpose;
      return { ...base, kind, variant: draft.variant as SlideOf<'kpi-showcase'>['variant'],
        metrics: marketKpis ?? buildingKpis ?? [
          { label: '测算面积', value: number.format(plan.assumptions.areaSqm), detail: '㎡' },
          { label: '测算租期', value: number.format(plan.assumptions.termMonths), detail: '个月' },
          { label: '本轮候选', value: number.format(buildings.length), detail: '栋' },
          { label: '目标迁入', value: intent.move || pending },
        ], conclusion,
        sourceNote: marketKpis ? market?.sourceNote : buildingId && row ? quarterNote([row]) : undefined };
    }
    case 'spotlight': {
      if (!row) return unavailable('请确认精讲楼宇', '当前清单没有这页绑定的楼宇。');
      const evidence = notesForBuilding(row, highlights).slice(0, 2);
      const photo = picture(row);
      return { ...base, kind, variant: photo ? draft.variant as SlideOf<'spotlight'>['variant'] : 'data-only',
        buildingName: row.name, facts: [
          { label: '商圈', value: row.submarket }, { label: '楼宇等级', value: gradeName(row.grade) }, ...metricFacts(row),
          ...(row.metroSummary ? [{ label: '轨道通勤', value: row.metroSummary }]
            : row.completionYear ? [{ label: '建成年份', value: String(row.completionYear) }] : []),
        ], highlights: [
          ...evidence.map(item => ({ heading: short(item.title, 40), body: short(item.excerpt, 115) })),
          { heading: '现场核验', body: insight('action') ?? '确认连续可租面积、团队与访客动线，并核对可进场日期。' },
        ], image: photo, sourceNote: [quarterNote([row]), sourceNotes(evidence)].filter(Boolean).join('；') || undefined };
    }
    case 'comparison':
      return buildings.length >= 2 ? { ...base, kind, variant: draft.variant as SlideOf<'comparison'>['variant'], ...comparison(buildings) }
        : unavailable('候选楼宇', buildings.length ? `${buildings[0].name} · ${buildings[0].submarket}，补充第二栋后可做横向比较。` : '补充候选楼宇后可做横向比较。');
    case 'property-gallery':
      return buildings.length >= 2 ? { ...base, kind, variant: draft.variant as SlideOf<'property-gallery'>['variant'],
        properties: buildings.map(item => ({
          name: item.name, image: picture(item), facts: [{ label: '商圈', value: item.submarket },
            { label: '楼宇等级', value: gradeName(item.grade) }, metricFacts(item)[0]],
        })), sourceNote: quarterNote(buildings) }
        : unavailable('首轮带看对象', buildings[0]?.name ?? '待补充候选楼宇。');
    case 'decision-matrix': {
      const pillars = draft.customTopic ? advised.points.slice(0, 3)
        : plan.scenario === 'quarterly-brief' ? [
          { heading: '租户谈判窗口', body: insight('choice') ?? '高空置商圈议价空间更充足，可优先争取免租期、定制交付与弹性扩租权。' },
          { heading: '业主稳租与去化', body: insight('inspect') ?? '以灵活分割、带装修交付与提前续租谈判稳住存量租户，缩短空置周期。' },
          { heading: '下季核心关注', body: '持续跟踪核心商圈净有效租金见底节奏及新增甲级供应对周边项目的分流。' },
        ] : decision.map((note, i) => {
          const body = i === 0 ? insight('choice') : i === 2 ? insight('terms') : undefined;
          return body ? { ...note, body } : note;
        });
      if (draft.variant === 'weighted-bars' && buildings.length >= 2 && buildings.every(item => (item.effectiveRent ?? 0) > 0)) {
        const lowest = Math.min(...buildings.map(item => item.effectiveRent!));
        return { ...base, kind, variant: 'weighted-bars', conclusion: draft.customTopic ? short(advised.points.at(-2)!.body, 115) : purpose,
          matrix: { dimensions: [{ label: '相对租金得分', weight: 100 }],
            options: buildings.map(item => ({ name: item.name, scores: [Math.round(100 * lowest / item.effectiveRent!)] })) },
          sourceNote: [quarterNote(buildings), '得分=组内最低净有效租金÷本楼净有效租金×100'].filter(Boolean).join('；') };
      }
      return { ...base, kind, variant: 'three-pillar-verdict',
        conclusion: draft.id === 'decision' ? insight('inspect') ?? purpose : purpose,
        pillars: [...pillars, ...decision].slice(0, 3), sourceNote: draft.customTopic ? advised.sourceNote : undefined };
    }
    case 'cost-model':
      return buildings.length ? { ...base, kind, variant: draft.variant as SlideOf<'cost-model'>['variant'], ...costSlide(buildings, plan, market) }
        : unavailable('租赁成本待测算', '补充候选楼宇后，可按已确认面积和租期比较成本。');
    case 'timeline': {
      const milestones = plan.scenario === 'leasing-agency' ? [
          { period: '第 1–2 周', heading: '项目定位与资料梳理', body: '锁定目标客群、核心卖点、楼层销控及统一对外报价口径。' },
          { period: '第 3–6 周', heading: '渠道启动与定向邀约', body: '联动重点经纪团队发布项目亮点，推进目标行业企业预约带看。' },
          { period: '持续推进', heading: '带看转化与签约去化', body: '按周复盘客户反馈与竞品动态，灵活调整条件促成意向签约。' },
        ] : plan.scenario === 'quarterly-brief' ? [
          { period: '当季落地', heading: '校准租金与预算基准', body: '结合最新正式季度数据复核在谈项目的报价区间与议价空间。' },
          { period: '未来 1–2 季', heading: '把握续租与搬迁窗口', body: '提前启动租约到期评估，对比原址续约与升级搬迁综合成本。' },
          { period: '中长期跟踪', heading: '关注新增供应与商圈分化', body: '持续监测核心与新兴商圈空置变化，动态优化布局策略。' },
        ] : [
          { period: '首轮', heading: '带看与复尺', body: '核对可租单元、进出动线和交付范围。' },
          { period: '意向确认', heading: '统一询价与比选', body: '向入围业主索取报价、价保时点和交付承诺。' },
          { period: intent.move ?? '签约前', heading: '锁定签约与迁入', body: '倒排内部审批、装修进场、验收和切换。' },
        ];
      return { ...base, kind, variant: draft.variant as SlideOf<'timeline'>['variant'],
        milestones: milestones.map((item, i) => {
          const body = insight(String(i));
          if (!body) return item;
          if (plan.scenario === 'quarterly-brief') {
            if (!insight('1') || !insight('2')) return item;
            return { period: '供应情景', heading: i === 1 ? '按期入市' : '延期入市', body };
          }
          return { ...item, body };
        }) };
    }
    case 'freeform':
      return { ...base, kind, variant: draft.variant as SlideOf<'freeform'>['variant'], sections: advised.points, sourceNote: advised.sourceNote };
  }
}

function pageGroups(kind: SlideKind, buildings: PitchBuilding[]) {
  const size = kind === 'cost-model' ? 6 : ['comparison', 'property-gallery', 'decision-matrix'].includes(kind) ? 4 : 0;
  if (!size || buildings.length <= size) return [buildings];
  const groups: PitchBuilding[][] = [];
  for (let i = 0; i < buildings.length; i += size) groups.push(buildings.slice(i, i + size));
  const last = groups.at(-1)!;
  if (last.length === 1 && kind !== 'cost-model') last.unshift(groups.at(-2)!.pop()!);
  return groups;
}

export async function generateDeckFromOutline(plan: PitchOutlinePlan, ports: PitchDataPort, options: PitchEngineOptions = {}): Promise<PitchDeck> {
  const confirmed = pitchOutlinePlanSchema.parse(plan);
  const intent = pitchIntent(confirmed.prompt);
  confirmed.scenario ??= intent.scenario;
  const ids = confirmed.candidates.map(item => item.id);
  const rows = ids.length ? await ports.searchBuildings({ buildingIds: ids, limit: ids.length }) : [];
  const current = new Map(rows.map(row => [row.id, row]));
  const buildings = ids.map(id => {
    const row = current.get(id) ?? current.get(id.toLowerCase());
    if (!row) throw new Error('PITCH_BUILDING_UNAVAILABLE');
    return row;
  });
  const topics = confirmed.slides.flatMap(slide => slide.customTopic ?? []);
  const [market, highlights] = await Promise.all([
    confirmed.slides.some(slide => slide.kind === 'chart-insight' || slide.kind === 'cost-model')
      ? ports.getMarketTrends(pitchMarketTargets(intent, buildings)) : undefined,
    buildings.length ? ports.searchBrochureHighlights(
      buildings.map(row => row.name), [...topics, confirmed.prompt].join('；'), buildings.map(row => row.id),
    ) : [],
  ]);
  const topicCache = new Map<string, ReturnType<PitchDataPort['readTopic']>>();
  const evidenceReads = Promise.all(confirmed.slides.map(async slide => {
    if (slide.aiEvidence) return ports.readAiReference(slide.aiEvidence);
    const topic = outlineEvidenceTopic(slide);
    if (!topic) return;
    if (!topicCache.has(topic)) topicCache.set(topic, ports.readTopic(topic, ids));
    return topicCache.get(topic);
  }));
  const [evidencePages, model] = await Promise.all([
    evidenceReads,
    options.write && writeScenarioInsights(options.write, confirmed.scenario, confirmed, buildings, market),
  ]);
  const reservedIds = new Set(confirmed.slides.map(({ id }) => id));
  let chapter = 0;
  let topicIndex = 0;
  const slides = confirmed.slides.flatMap((draft, position) => {
    if (draft.kind === 'chapter-divider') chapter++;
    const suggestion = draft.customTopic ? advisoryCopy(model?.actions[topicIndex++], 82) : undefined;
    const source = evidencePages[position];
    if (source) return [{ id: draft.id, title: draft.title, subtitle: draft.purpose, kind: 'freeform' as const,
      variant: draft.kind === 'freeform' ? draft.variant as SlideOf<'freeform'>['variant'] : 'two-column-story' as const,
      sections: source.sections, sourceNote: source.caption }];
    const groups = pageGroups(draft.kind, buildings);
    return groups.map((group, index) => {
      if (!index) return buildSlide(draft, confirmed, group, market, highlights, chapter, model?.copy, suggestion);
      let id = `${draft.id}-${index + 1}`;
      while (reservedIds.has(id)) id += '-';
      reservedIds.add(id);
      return buildSlide({ ...draft, id, title: `${draft.title}（续）` }, confirmed, group, market, highlights, chapter, undefined, suggestion);
    });
  });
  return pitchDeckSchema.parse({ title: confirmed.title, themeId: confirmed.themeId, slides });
}
