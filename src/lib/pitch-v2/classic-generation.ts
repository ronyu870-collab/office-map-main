import { layoutLimits, themeIds, type ClassicLayout } from '../shared-intelligence/design/spec';
import { pitchLayoutCatalog } from './layout-catalog';
import { pitchCopy, type PitchLanguage } from './locale';
import { isOutlineSourcePage, type PitchOutlinePlan } from './outline-types';
import { isNonOfficePitchScenario } from './scenarios';
import type { PitchSlide, SlideKind } from './types';

function classicKind(kind: SlideKind, buildingId?: string): ClassicLayout {
  if (Object.hasOwn(layoutLimits, kind)) return kind as ClassicLayout;
  if (buildingId && ['project-highlights', 'monograph-spread', 'stacking-plan'].includes(kind)) return 'spotlight';
  if (kind === 'kpi-showcase') return 'executive-summary';
  if (kind === 'dual-showcase' || kind === 'property-gallery') return 'comparison';
  if (kind === 'workstream-roadmap' || kind === 'process-flow') return 'timeline';
  return kind === 'chapter-divider' ? 'freeform' : 'key-points';
}

export function classicOutline(plan: PitchOutlinePlan, preserveSource = false): PitchOutlinePlan {
  const themeId = themeIds.find(id => id === plan.themeId) ?? themeIds[0];
  const slides = plan.slides.map(page => {
    if (preserveSource || isOutlineSourcePage(page) || page.locked) return page;
    const kind = classicKind(page.kind, page.buildingId);
    const variants = pitchLayoutCatalog[kind].variants;
    const variant = page.kind === kind && !/dark|midnight/.test(page.variant) ? page.variant : variants[0];
    return { ...page, kind, variant };
  });
  const hints = [...plan.dataNotes];
  if (!plan.intake?.answers.some(answer => /audience/.test(answer.id))) {
    hints.push(pitchCopy(plan.language, '可补充听众和需要他们决定的事项。', 'You can add the audience and the decision they face.'));
  }
  return { ...plan, themeId, slides, optionalHints: hints.slice(0, 20) };
}

export function failedPitchSlide(base: { id: string; title: string }, language?: PitchLanguage,
  reason: 'building' | 'model' | 'data' | 'timeout' | 'cost' | 'copy' = 'data'): Extract<PitchSlide, { kind: 'key-points' }> {
  const messages = {
    cost: ['请补充楼宇租金和物业费报价，再生成租期成本。', 'Add the quoted rent and management fee to calculate lease costs.'],
    building: ['请确认楼宇全名，或重新选择有权查看的楼宇。', 'Confirm the property name or select an accessible building.'],
    model: ['本页生成服务暂时不可用，请单独重试。', 'The writing service is unavailable. Retry this slide.'],
    data: ['缺少与本页主题对应的资料，请补充原文或数据后重试。', 'Add source text or data for this topic and retry.'],
    timeout: ['本页生成超时，请单独重试。', 'This slide timed out. Retry it separately.'],
    copy: ['本页的数字、名称或文字长度与资料或版式不符，请核对后重试。', 'Check the figures, names and text length, then retry this slide.'],
  } as const;
  const [zh, en] = messages[reason];
  const failureMessage = pitchCopy(language, zh, en);
  return { id: base.id, title: base.title, kind: 'key-points', variant: 'anchor-split',
    generationStatus: 'failed', failureMessage, points: [{ heading: pitchCopy(language, '本页未生成', 'Slide failed'), body: failureMessage }] };
}

export function isDocumentOutline(plan: PitchOutlinePlan) {
  return isNonOfficePitchScenario(plan.scenario) && !plan.directorProfile && (plan.documentMode === 'faithful'
    || plan.slides.some(page => /^(?:markdown-|document-)/.test(page.id)));
}

// The default guided template is a general brief. Prefer authorized, renderable office
// evidence when the director did not return its own storyline. Never replace source pages.
export function siteSelectionPages(plan: PitchOutlinePlan): PitchOutlinePlan {
  const marketBrief = plan.scenario === 'quarterly-brief';
  const landlord = plan.scenario === 'landlord-leasing';
  if (!plan.commercialSources || !plan.authoring
    || (!marketBrief && !landlord && plan.scenario !== 'site-selection')
    || (marketBrief ? !plan.marketSnapshot?.series.length : !plan.candidates.length)
    || plan.slides.length < 4 || plan.slides.some(p => p.locked || p.manualTitle)) return plan;
  const slots = plan.slides.filter(p => !isOutlineSourcePage(p) && !['cover', 'agenda', 'closing-contact'].includes(p.kind));
  // Keep a complete director proposal. Recover the evidence sequence if a generic outline omitted it.
  if (plan.engineMode === 'ai') {
    const supplied = new Set(slots.map(page => page.kind));
    const covered = marketBrief ? slots.filter(page => page.kind === 'chart-insight').length >= 4
      : landlord ? supplied.has('spotlight') && supplied.has('comparison') && supplied.has('chart-insight')
      : supplied.has('comparison') && (plan.handoffEconomics || supplied.has('cost-model'))
        && plan.candidates.every(row => slots.some(page => page.buildingId === row.id));
    if (covered || slots.length < 5 || !plan.marketSnapshot?.series.length) return plan;
  }
  const pages: typeof slots = [];
  function add(kind:ClassicLayout, zh:string, en:string, extra: Partial<typeof slots[number]> = {}) {
    const slot = slots[pages.length];
    if (!slot) return;
    const title = pitchCopy(plan.language,zh,en);
    pages.push({id:slot.id, kind, title, purpose:title, variant:pitchLayoutCatalog[kind].variants[0], ...extra});
  }
  const series = plan.marketSnapshot?.series ?? [];
  const rent = series.find(row => (row.metric ?? 'rent')==='rent' && row.values.length > 1);
  const vacancy = series.some(row => row.metric === 'vacancy');
  const topic = (businessTopic: NonNullable<typeof slots[number]['businessTopic']>, zh: string, en: string) =>
    add('key-points', zh, en, { businessTopic });
  const chart = (marketMetric: 'rent' | 'vacancy', zh: string, en: string, cross = false) => {
    const available = series.filter(row => (row.metric ?? 'rent') === marketMetric && row.categories.includes(plan.marketSnapshot!.quarterLabel));
    if (available.length >= (cross ? 2 : 1)) add('chart-insight', zh, en, { marketMetric, marketView: cross ? 'cross-section' : 'trend', variant: 'wide-chart' });
  };
  if (marketBrief || landlord) {
    const period = plan.marketSnapshot?.quarterLabel ?? '';
    const project = plan.candidates[0];
    if (landlord) {
      add('spotlight', project.name + '的定位与可租条件', 'Property positioning', { buildingId: project.id });
      topic('tenants', '按扩租和搬迁需求筛选目标客户', 'Target occupiers');
      chart('vacancy', project.submarket + ' 空置率与去化压力', 'Vacancy in the local market');
      if (plan.candidates.length > 1) add('comparison', '同商圈竞品租金与空置率', 'Comparable properties');
      chart('rent', project.submarket + ' 的租金变化', 'Submarket rent trends');
      topic('pricing', '租金与免租期分开谈', 'Rent and incentives');
      if (slots.length >= 8) topic('channels', '从渠道邀约到现场看房', 'Broker and direct outreach');
      if (slots.length >= 9) topic('pipeline', '按客户进度调整去化安排', 'Leasing pipeline');
      add('timeline', '高力团队的招商执行计划', 'Leasing delivery plan');
    } else {
      if (plan.marketSnapshot?.headlineMetrics.length) add('executive-summary', period + ' 北京甲级写字楼市场', 'Beijing office market · ' + period);
      chart('rent', '全市与重点商圈净有效租金走势', 'Effective rent trends');
      chart('vacancy', '全市与重点商圈空置率走势', 'Vacancy trends');
      chart('rent', period + ' 各商圈租金对比', 'Rent by submarket', true);
      chart('vacancy', period + ' 各商圈空置率对比', 'Vacancy by submarket', true);
      if (slots.length >= 8) topic('demand', '租户如何比较续租和搬迁', 'Occupier considerations');
      if (slots.length >= 9) topic('supply', '业主如何判断周边竞争', 'Landlord considerations');
      topic('outlook', '下季度重点跟踪租金与空置变化', 'Next quarter watchlist');
      add('timeline', '租赁决策时间表', 'Leasing decisions');
    }
    let cursor = 0;
    return { ...plan, slides: plan.slides.map(page => slots.includes(page) ? pages[cursor++] ?? page : page) };
  }
  const costs = !plan.handoffEconomics && plan.assumptions.areaSqm > 1 && plan.assumptions.termMonths > 1 &&
    plan.candidates.every(row=>row.rentPerSqmDay!=null && row.managementFee!=null);
  if (slots.length >= 5) add('executive-summary','选址条件与候选楼宇','Requirements and shortlist');
  if (rent && slots.length >= 4) {
    const change = rent.values.at(-1)! - rent.values.at(-2)!;
    add('chart-insight',rent.name+' 净有效租金环比'+(change<0?'下降':change>0?'上升':'持平'),
      'Quarterly effective rents '+(change<0?'fell':change>0?'rose':'held steady'),{marketMetric:'rent'});
  }
  if (plan.candidates.length > 1) add('comparison','候选楼宇租金与空置率对比','Rents and vacancy rates', { variant: 'matrix-transposed' });
  if (costs) add('cost-model',plan.assumptions.termMonths+' 个月全租期成本',plan.assumptions.termMonths+'-month occupancy costs');
  for (const [i,b] of plan.candidates.entries()) {
    add('spotlight',b.name+'的租金与空置率','Property '+(i+1)+' · Rent and vacancy',{buildingId:b.id});
  }
  if (vacancy && pages.length + 3 < slots.length) add('chart-insight','商圈空置率走势','Vacancy trends',{marketMetric:'vacancy'});
  if (costs && pages.length + 2 < slots.length) add('cost-waterfall',plan.candidates[0].name+'的费用构成','Cost breakdown for the first property',{buildingId:plan.candidates[0].id});
  if (pages.length + 1 < slots.length) topic('terms', '谈判优先争取免租与交付条件', 'Negotiation priorities');
  add('timeline','看房、询价与签约计划','From quotations to lease signing');
  let index = 0;
  return {...plan,slides:plan.slides.map(p=>slots.includes(p)?pages[index++]??p:p)};
}
