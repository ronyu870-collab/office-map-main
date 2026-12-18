import { themeIds, type StudioLayout } from '../shared-intelligence/design/spec';
import { pitchLayoutCatalog } from './layout-catalog';
import { pitchCopy, type PitchLanguage } from './locale';
import { pitchSectionKey } from './document-copy';
import { PITCH_EVIDENCE_PAGE_ID } from './evidence-contract';
import { isOutlineSourcePage, PITCH_COMPACT_HANDOFF_PAGE_ID, type OutlineSlideDraft, type PitchOutlinePlan } from './outline-types';
import { isNonOfficePitchScenario } from './scenarios';
import { pitchVariants, type PitchSlide, type SlideKind } from './types';

function studioKind(kind: SlideKind, buildingId?: string): StudioLayout {
  if (Object.hasOwn(pitchLayoutCatalog, kind)) return kind as StudioLayout;
  if (buildingId && kind === 'stacking-plan') return 'spotlight';
  if (kind === 'renewal-relocation' || kind === 'mep-esg') return 'comparison';
  if (kind === 'credentials-team') return 'team-roster';
  return 'key-points';
}

export function classicOutline(plan: PitchOutlinePlan, preserveSource = false): PitchOutlinePlan {
  const themeId = themeIds.find(id => id === plan.themeId) ?? themeIds[0];
  const slides = plan.slides.map(page => {
    if (preserveSource || isOutlineSourcePage(page) || page.locked) return page;
    const kind = studioKind(page.kind, page.buildingId);
    const catalogVariants = pitchLayoutCatalog[kind].variants;
    const validVariant = page.kind === kind && (pitchVariants[kind] as readonly string[]).includes(page.variant);
    const variant = validVariant ? page.variant : catalogVariants[0];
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

export const isCompactHandoffPage = (page: Pick<OutlineSlideDraft, 'id'>) => page.id.startsWith(PITCH_COMPACT_HANDOFF_PAGE_ID);

const navigationKinds = new Set<SlideKind>(['cover', 'agenda', 'chapter-divider', 'closing-contact']);

export function distinctOfficeOutlinePages(plan: PitchOutlinePlan): PitchOutlinePlan {
  if (isNonOfficePitchScenario(plan.scenario)) return plan;
  const seen = new Set<string>();
  const slides = plan.slides.filter(page => {
    if (isOutlineSourcePage(page) || navigationKinds.has(page.kind) || page.locked || page.manualTitle || page.manualPurpose
      || page.continuationOf) return true;
    // The structured office timeline has one set of milestones for each scenario.
    const sharedTimeline = page.kind === 'timeline' && !page.copySource && !page.customTopic && !page.evidenceIds?.length;
    const key = JSON.stringify([page.kind, page.buildingId, page.marketMetric, page.marketView, page.businessTopic,
      page.evidenceIds?.slice().sort(), page.sectionIds?.slice().sort(),
      sharedTimeline ? null : [pitchSectionKey(page.customTopic ?? page.coreClaim ?? page.title), pitchSectionKey(page.purpose)]]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return slides.length === plan.slides.length ? plan : { ...plan, slides };
}

/** Place source evidence inside the requested story, replacing redundant native pages. */
export function fitAiHandoffOutline(plan: PitchOutlinePlan): PitchOutlinePlan {
  const evidence = plan.slides.filter(isCompactHandoffPage);
  if (!evidence.length) return plan;
  const remaining = plan.slides.filter(page => !isCompactHandoffPage(page));
  const opening = remaining.find(page => page.kind === 'cover');
  const summary = remaining.find(page => page.kind === 'executive-summary');
  const closing = remaining.find(page => page.kind === 'closing-contact');
  const properties = remaining.filter(page => page.kind === 'spotlight' && page.buildingId);
  const timeline = remaining.find(page => page.kind === 'timeline');
  const candidateTable = evidence.find(page => page.kind === 'comparison' && /^候选楼宇季度指标对比|^Quarterly property comparison/i.test(page.title));
  const localComparison = candidateTable && remaining.find(page => page.kind === 'comparison' && !isOutlineSourcePage(page)
    && !page.continuationOf && !page.customTopic && !page.evidenceIds?.length);
  const budget = plan.pageCount ?? remaining.length;
  const essentials = [opening, summary, ...properties.slice(0, Math.max(0, budget - 5))]
    .filter((page): page is OutlineSlideDraft => Boolean(page));
  // Keep independent source records and manual choices when a handoff accompanies them.
  const keep = remaining.filter(page => isOutlineSourcePage(page) || page.locked || page.manualTitle || page.manualPurpose);
  const priority = [...new Set([...keep, ...essentials, ...evidence, ...timeline ? [timeline] : [], ...closing ? [closing] : [],
    ...remaining.filter(page => !localComparison || page !== localComparison && page.continuationOf !== localComparison.id)])];
  const selected = new Set(priority.slice(0, Math.max(budget, keep.length)));
  const story = [...opening ? [opening] : [], ...summary ? [summary] : [], ...candidateTable ? [candidateTable] : [],
    ...properties, ...evidence,
    ...remaining.filter(page => page !== closing && page !== timeline), ...timeline ? [timeline] : [], ...closing ? [closing] : []];
  return { ...plan, slides: [...new Set(story)].filter(page => selected.has(page)) };
}

export function distinctGeneratedOfficePages(slides: PitchSlide[], confirmedOrEmitted: ReadonlySet<string>) {
  const key = (page: Extract<PitchSlide, { kind: 'timeline' }>) =>
    JSON.stringify([page.milestones, page.subtitle, page.sourceNote, page.provenance, page.sourcePeriods, page.speakerNotes],
      (_, value) => typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/gu, '') : value);
  const canDiscard = (page: PitchSlide) => page.kind === 'timeline' && !confirmedOrEmitted.has(page.id)
    && !page.locked && page.generationStatus !== 'failed' && !page.sourceRecordId && !page.sourcePageIds
    && !page.id.startsWith(PITCH_EVIDENCE_PAGE_ID)
    && !page.id.startsWith('handoff-reference-') && page.id !== 'ai-reference';
  // Confirmed and already published pages keep their slots and audit counts.
  // An automatically added timeline is redundant only when the milestones and supporting copy already exist.
  const bodies = new Set(slides.flatMap(page => page.kind === 'timeline' && !canDiscard(page)
    && page.generationStatus !== 'failed' ? [key(page)] : []));
  return slides.filter(page => {
    if (page.kind !== 'timeline' || !canDiscard(page)) return true;
    const signature = key(page);
    if (bodies.has(signature)) return false;
    bodies.add(signature);
    return true;
  });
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
  const costs = !plan.handoffEconomics && plan.assumptions.areaSqm > 1 && plan.assumptions.termMonths > 1
    && plan.candidates.every(row => row.rentPerSqmDay != null && row.managementFee != null);
  // Keep a complete director proposal. Recover the evidence sequence if a generic outline omitted it.
  if (plan.engineMode === 'ai') {
    const supplied = new Set(slots.map(page => page.kind));
    const hasCompare = supplied.has('comparison') || supplied.has('dual-showcase') || supplied.has('positioning-matrix');
    const covered = marketBrief ? slots.filter(page => page.kind === 'chart-insight' || page.kind === 'market-overview').length >= 2
      : landlord ? (supplied.has('spotlight') || supplied.has('project-highlights') || supplied.has('monograph-spread')) && (hasCompare || supplied.has('chart-insight'))
      : hasCompare && (!costs || plan.handoffEconomics || supplied.has('cost-model'))
        && (plan.candidates.some(row => slots.some(page => page.buildingId === row.id)) || supplied.has('chart-insight'));
    if (covered || slots.length < 5 || !plan.marketSnapshot?.series.length) return plan;
  }
  const pages: typeof slots = [];
  function add(kind: StudioLayout, zh: string, en: string, extra: Partial<typeof slots[number]> = {}) {
    const slot = slots[pages.length];
    if (!slot) return;
    const title = pitchCopy(plan.language, zh, en);
    pages.push({ id: slot.id, kind, title, purpose: title, variant: pitchLayoutCatalog[kind].variants[0], ...extra });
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
      const sixMo = /6\s*个月|六个月|半年/.test(plan.prompt);
      add('project-highlights', project.name + '的定位诊断与可租条件', 'Property positioning & leasing diagnosis', { buildingId: project.id, variant: 'hero-pillars' });
      add('scenario-options', '主力客群画像与差异化切入策略', 'Target occupier segments & pitch angles', { businessTopic: 'tenants', variant: 'three-columns' });
      chart('vacancy', project.submarket + ' 空置率走势与项目去化压力', 'Submarket vacancy & absorption pressure');
      if (plan.candidates.length > 1) add('comparison', '同商圈核心竞品租金与空置率横向对标', 'Comparable peer benchmark');
      chart('rent', project.submarket + ' 净有效租金走势与筑底信号', 'Submarket effective rent trend');
      add('scenario-options', '分层定价与激励组合：稳面价 × 促去化', 'Tiered pricing & incentive strategy', { businessTopic: 'pricing', variant: 'decision-table' });
      if (slots.length >= 8) add('layered-architecture', '渠道动员、直客狙击与现场带看闭环', 'Broker activation & VIP tour SOP', { businessTopic: 'channels', variant: 'layer-stack' });
      if (slots.length >= 9) add('funnel-stages', '五级客户漏斗管控与周度转化机制', 'Five-stage leasing conversion funnel', { businessTopic: 'pipeline', variant: 'stage-taper' });
      add('workstream-roadmap', sixMo ? '高力团队 6 个月并行协同招商路线图' : '高力团队招商执行协同路线图', 'Parallel leasing delivery roadmap', { variant: 'swimlane-gantt' });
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
  if (slots.length >= 5) add('executive-summary', '选址条件与候选楼宇', 'Requirements and shortlist');
  if (rent && slots.length >= 4) {
    const change = rent.values.at(-1)! - rent.values.at(-2)!;
    add('chart-insight', rent.name + ' 净有效租金环比' + (change < 0 ? '下降' : change > 0 ? '上升' : '持平'),
      'Quarterly effective rents ' + (change < 0 ? 'fell' : change > 0 ? 'rose' : 'held steady'), { marketMetric: 'rent' });
  }
  const canPosition = plan.candidates.filter(row => row.effectiveRent != null && row.vacancyRate != null).length >= 2;
  const canLocate = plan.candidates.some(row => row.lat != null && row.lng != null);
  const canDualShowcase = plan.candidates.length >= 2 && plan.candidates.length <= 3 && plan.candidates.every(row => Boolean(row.photoSrc));
  if (canPosition && slots.length >= 8) {
    add('positioning-matrix', '候选楼宇租金与空置率四象限定位', 'Shortlist rent vs. vacancy positioning');
  }
  if (canDualShowcase) {
    add('dual-showcase', '候选楼宇核心条件深度对标', 'Shortlist visual comparison', { variant: 'building-compare' });
  } else if (plan.candidates.length > 1) {
    add('comparison', '候选楼宇租金与空置率对比', 'Rents and vacancy rates', { variant: 'matrix-transposed' });
  }
  if (costs) add('cost-model', plan.assumptions.termMonths + ' 个月全租期成本', plan.assumptions.termMonths + '-month occupancy costs');
  const reserveTail = (canLocate ? 1 : 0) + (costs ? 1 : 0) + 2;
  const maxSpotlights = Math.max(1, Math.min(plan.candidates.length, slots.length - pages.length - reserveTail));
  for (const [i, b] of plan.candidates.slice(0, maxSpotlights).entries()) {
    add('spotlight', b.name + '的租金与空置率', 'Property ' + (i + 1) + ' · Rent and vacancy', { buildingId: b.id });
  }
  if (canLocate && pages.length + 2 < slots.length) {
    add('location-schematic', '候选楼宇区位与轨道交通可达性', 'Location and transit accessibility');
  }
  if (vacancy && pages.length + 3 < slots.length) add('chart-insight', '商圈空置率走势', 'Vacancy trends', { marketMetric: 'vacancy' });
  if (costs && pages.length + 2 < slots.length) add('cost-waterfall', plan.candidates[0].name + '的费用构成', 'Cost breakdown for the first property', { buildingId: plan.candidates[0].id });
  if (pages.length + 1 < slots.length) topic('terms', '谈判优先争取免租与交付条件', 'Negotiation priorities');
  add('timeline', '看房、询价与签约计划', 'From quotations to lease signing');
  let index = 0;
  return {...plan,slides:plan.slides.map(p=>slots.includes(p)?pages[index++]??p:p)};
}
