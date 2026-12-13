import { balancePitchRhythm } from './business-slides';
import { pitchSectionKey } from './document-copy';
import { isOutlineSourcePage } from './outline-types';
import type { SlideKind } from './types';
import { pitchCopy, type PitchLanguage } from './locale';
import { hasRepeatedPitchLayout, isScenarioLayout } from './layout-catalog';
import { MAX_PITCH_OUTLINE_BODY_PAGES, MAX_PITCH_OUTLINE_PAGES, outlineCopySchema,
  outlineVisualIntent,
  type OutlineMarketMetric, type OutlineSlideDraft, type PitchMarketSnapshot, type PitchOutlinePlan, type PitchScenario } from './outline-types';
import type { z } from 'zod';

const copy: Record<SlideKind, [string, string | undefined, string]> = {
  cover: ['办公租赁提案', 'Beijing office proposal', 'Confirm the shortlist and the decision at hand.'],
  agenda: ['方案目录', 'Agenda', 'Outline the structure and key sections of the proposal.'],
  'chapter-divider': ['选址条件与取舍', 'Selection criteria', 'Apply a common basis across the shortlist.'],
  'key-points': ['核对选址需求', 'Confirm the brief', 'Confirm location, area, budget and move-in.'],
  'executive-summary': ['决策与推进建议', 'Decision and next steps', 'Agree priorities, cost and decision dates.'],
  'dual-showcase': ['候选楼宇对比', 'Building comparison', 'Compare space and terms across the shortlist.'],
  'cost-waterfall': ['谈判成本桥接', 'Negotiation cost bridge', 'Reconcile rent, incentives and fit-out.'],
  'positioning-matrix': ['候选楼宇定位', 'Shortlist positioning', 'Compare cost and occupier fit.'],
  'renewal-relocation': ['续租与搬迁现金流', 'Renewal vs relocation', 'Compare three-year cash outlay.'],
  'mep-esg': ['工程机电与 ESG 核验', 'MEP & ESG due diligence', 'Check specifications and certifications.'],
  'monograph-spread': ['建筑画册双拼', 'Architecture spread', 'Show the building and key specifications.'],
  'location-schematic': ['区位与通勤核验', 'Location and commute', 'Verify routes, entrances and travel times.'],
  'stacking-plan': ['楼层面积与交付', 'Floor availability and handover', 'Verify contiguous area and delivery.'],
  'credentials-team': ['顾问团队与服务', 'Advisory team and scope', 'Confirm roles, milestones and reporting.'],
  'closing-contact': ['联系项目顾问', 'Contact your advisor', 'Confirm tours and next steps.'],
  'chart-insight': ['商圈季度走势', 'Quarterly market trends', 'Compare effective rent and vacancy.'],
  'kpi-showcase': ['关键核验指标', 'Key metrics', 'Confirm market and availability benchmarks.'],
  'property-gallery': ['安排首轮带看', 'First-round tours', 'Review options and plan the first tours.'],
  spotlight: ['楼宇核验要点', 'Building due diligence', 'Check handover, availability and access.'],
  comparison: ['候选楼宇横向对比', 'Shortlist comparison', 'Compare buildings on matched terms.'],
  'decision-matrix': ['首轮带看与取舍', 'Shortlist trade-offs', 'Weigh space, access, cost and delivery.'],
  'cost-model': ['按统一租期比较租赁成本', 'Occupancy cost comparison', 'Compare costs on one lease term.'],
  timeline: ['推进安排', 'Delivery roadmap', 'Schedule tours, offers and move-in.'],
  'scenario-options': ['三情景战略比选', 'Three-scenario strategy', 'Compare renewal, expansion and relocation side by side.'],
  'case-study': ['标杆业绩案例', 'Selected case study', 'Demonstrate comparable mandate execution and measurable savings.'],
  'fee-structure': ['服务收费与激励方案', 'Proposed fee structure', 'Align milestones and savings-linked remuneration.'],
  'workstream-roadmap': ['跨条线协同路线图', 'Integrated workstreams', 'Coordinate Tenant Rep, Workplace and PM delivery milestones.'],
  'market-overview': ['市场概览与洞察', 'Market overview', 'Summarize headline office rent, vacancy, submarket pulse and occupier strategy.'],
  'project-highlights': ['项目与楼宇亮点', 'Project highlights', 'Showcase architectural positioning, core building specs and value pillars.'],
  'team-roster': ['专属服务团队', 'Dedicated project team', 'Present SPOC leadership governance and specialist credentials.'],
  'value-proposition': ['项目理解与高力优势', 'Project understanding & Colliers advantage', 'Align client priorities with tailored execution and Colliers platform strengths.'],
  'process-flow': ['实施步骤', 'Process steps', 'Show the order and purpose of each step.'],
  'funnel-stages': ['分层筛选', 'Screening funnel', 'Show how candidates progress through each stage.'],
  'matrix-2x2': ['双维策略取舍', 'Strategy quadrants', 'Compare decisions along two independent dimensions.'],
  'layered-architecture': ['分层职责', 'Governance layers', 'Align responsibilities from oversight to delivery.'],
  'pros-cons-split': ['收益与代价', 'Benefits and trade-offs', 'Compare the gains and costs of a decision.'],
  freeform: ['专题核验', 'Focused due diligence', 'Review the evidence and open items.'],
};

export function outlineCopy(kind: SlideKind, language?: PitchLanguage, title?: string, purpose?: string, id?: string) {
  const [zh, english, enPurpose] = copy[kind];
  const enTitle = id === 'vacancy-trend' ? 'Vacancy trends' : id === 'rent-trend' ? 'Effective rent trends' : english ?? zh;
  return { title: pitchCopy(language, title ?? zh, enTitle),
    purpose: pitchCopy(language, purpose ?? zh, enPurpose) };
}

type DirectorInput = NonNullable<z.infer<typeof outlineCopySchema>['slides']>;
type DirectorPlan = PitchOutlinePlan & { scenario: PitchScenario };
type CheckCopy = (value: unknown, max: number) => string | undefined;

const singleBuildingKinds = new Set<SlideKind>(['spotlight', 'monograph-spread', 'stacking-plan', 'cost-waterfall', 'project-highlights']);

export function isSingleBuildingOutlineKind(kind: SlideKind) {
  return singleBuildingKinds.has(kind);
}

type CandidateIdentity = { id: string; name: string };
const wingSuffix = /^(?:\s*[（(]?[A-Z\d一二三四五六七八九十]{1,4}\s*(?:期|座|栋|号楼|号塔)|[东西南北]塔|附楼|副楼)/iu;

function buildingNamesIn(text: string | undefined, candidates: readonly CandidateIdentity[]) {
  const content = (text ?? '').normalize('NFKC');
  const matches = candidates.flatMap(({ id, name }) => {
    const normalized = name.normalize('NFKC').trim();
    if (!normalized) return [];
    const term = normalized.split(/[\s·—–-]+/u).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s·—–-]*');
    if (!term || !/[\p{L}\p{N}]/u.test(normalized)) return [];
    const left = /^[\p{Script=Latin}\p{N}]/u.test(normalized) ? '(?<![\\p{Script=Latin}\\p{N}])' : '';
    const right = /[\p{Script=Latin}\p{N}]$/u.test(normalized) ? '(?![\\p{Script=Latin}\\p{N}])' : '';
    return [...content.matchAll(new RegExp(left + term + right, 'giu'))].flatMap(match => {
      const end = match.index + match[0].length;
      return wingSuffix.test(content.slice(end)) ? [] : [{ id, start: match.index, end }];
    });
  });
  return new Set(matches.filter(({ start, end }) => !matches.some(other => other.start <= start && other.end >= end
    && (other.start < start || other.end > end))).map(({ id }) => id));
}

export function resolveOutlineBuildingId(page: Pick<OutlineSlideDraft, 'kind' | 'buildingId' | 'title'> & { purpose?: string },
  candidates: readonly CandidateIdentity[]) {
  if (!isSingleBuildingOutlineKind(page.kind)) return candidates.find(candidate => candidate.id === page.buildingId)?.id;
  const inTitle = buildingNamesIn(page.title, candidates);
  const subjects = inTitle.size ? inTitle : buildingNamesIn(page.purpose, candidates);
  if (page.buildingId) return candidates.some(candidate => candidate.id === page.buildingId)
    && (!subjects.size || subjects.has(page.buildingId)) ? page.buildingId : undefined;
  return subjects.size === 1 ? subjects.values().next().value : undefined;
}

function metricIn(text?: string) {
  const rent = /租金|\b(?:rent|rents|rental rates?)\b/i.test(text ?? '');
  const vacancy = /空置|\b(?:vacancy|vacancies)\b/i.test(text ?? '');
  return rent && vacancy ? 'mixed' : rent ? 'rent' : vacancy ? 'vacancy' : undefined;
}

function metricInSlideId(id?: string): OutlineMarketMetric | undefined {
  return id === 'rent-trend' ? 'rent' : id === 'vacancy-trend' ? 'vacancy' : undefined;
}

export function resolveOutlineMarketMetric(page: Pick<OutlineSlideDraft, 'title' | 'marketMetric'> & { id?: string; purpose?: string },
  market?: PitchMarketSnapshot): OutlineMarketMetric | undefined {
  const fromTitle = metricIn(page.title);
  const chosen = page.marketMetric;
  if (chosen && fromTitle && fromTitle !== 'mixed' && chosen !== fromTitle) return;
  if (!chosen && fromTitle === 'mixed') return;
  const fromPurpose = metricIn(page.purpose);
  const available = market && new Set(market.series.map(item => item.metric ?? 'rent'));
  const metric = chosen ?? (fromTitle !== 'mixed' ? fromTitle : undefined) ?? metricInSlideId(page.id)
    ?? (fromPurpose !== 'mixed' ? fromPurpose : undefined) ?? (available?.size === 1 ? available.values().next().value : undefined);
  return metric && (!available || available.has(metric)) ? metric : undefined;
}

const marketChartIds = new Set(['market', 'official-market', 'rent-trend', 'vacancy-trend', 'submarket-trend']);

export function isOfficialPitchChart(page: Pick<OutlineSlideDraft, 'kind' | 'marketMetric'> & { id?: string }) {
  return page.kind === 'chart-insight' && Boolean(page.marketMetric || page.id && marketChartIds.has(page.id));
}

function documentNavigation(slides: OutlineSlideDraft[], plan: DirectorPlan, title: string, shell: (kind: 'cover' | 'closing-contact') => OutlineSlideDraft) {
  const count = plan.pageCount ?? slides.length;
  const cover = count > 1 ? slides.find(slide => slide.kind === 'cover') ?? shell('cover') : undefined;
  const close = count >= 3 ? slides.find(slide => slide.kind === 'closing-contact') : undefined;
  const agenda = count > 4 ? slides.find(slide => slide.kind === 'agenda') ?? {
    id: 'director-agenda', kind: 'agenda' as const, variant: 'colliers-agenda',
    title: pitchCopy(plan.language, '提案结构与核心脉络', 'Presentation overview'),
    purpose: pitchCopy(plan.language, '概括主要议题', 'Summarize the main topics'),
  } : undefined;
  const dividers = slides.filter(slide => slide.kind === 'chapter-divider');
  const dividerCount = count >= 15 ? 3 : count >= 9 ? 2 : 0;
  const bodyByTitle = new Map<string, OutlineSlideDraft>();
  const merge = (first: OutlineSlideDraft, second: OutlineSlideDraft): OutlineSlideDraft => ({
    ...first,
    sectionIds: [...new Set([...first.sectionIds ?? [], ...second.sectionIds ?? []])].slice(0, 8),
    evidenceIds: [...new Set([...first.evidenceIds ?? [], ...second.evidenceIds ?? []])].slice(0, 12),
  });
  for (const slide of slides) {
    if (slide === cover || ['cover', 'agenda', 'chapter-divider', 'closing-contact'].includes(slide.kind)) continue;
    let body = slide;
    if (count > 1 && [title, cover?.title].some(heading => heading && pitchSectionKey(heading) === pitchSectionKey(slide.title))) {
      const context = pitchCopy(plan.language, '项目背景与硬约束', 'Project context and constraints');
      body = { ...body, title: context };
    }
    const key = pitchSectionKey(body.title);
    const prior = bodyByTitle.get(key);
    bodyByTitle.set(key, prior ? merge(prior, body) : body);
  }
  const body = [...bodyByTitle.values()];
  const bodyBudget = plan.pageCount && plan.pageCount - Number(Boolean(cover)) - Number(Boolean(agenda))
    - Number(Boolean(close)) - dividerCount;
  // When navigation uses part of an explicit page budget, keep the merged pages' evidence.
  if (bodyBudget && bodyBudget > 0) {
    while (body.length > bodyBudget) {
      const last = body.pop()!;
      body[body.length - 1] = merge(body.at(-1)!, last);
    }
  }
  const result = [...cover ? [cover] : [], ...agenda ? [agenda] : []];
  const transitions = new Map(Array.from({ length: Math.max(0, Math.min(dividerCount, body.length - 1)) }, (_, index) =>
    [Math.ceil((index + 1) * body.length / (dividerCount + 1)), index] as const));
  for (const [index, page] of body.entries()) {
    const divider = transitions.get(index);
    if (divider !== undefined) {
      const proposed = dividers[divider];
      result.push(proposed ?? {
        id: `director-section-${divider + 1}`, kind: 'chapter-divider', variant: 'colliers-light',
        title: page.title, purpose: page.purpose,
      });
    }
    result.push(page);
  }
  if (close) result.push(close);
  if (!body.length || result.length > MAX_PITCH_OUTLINE_BODY_PAGES
    || plan.pageCount !== undefined && result.length !== plan.pageCount) return;
  if (new Set(result.map(slide => slide.id)).size !== result.length) return;
  return balancePitchRhythm(result);
}

function chosenSlides(plan: DirectorPlan, proposals: DirectorInput, title: string, checkCopy: CheckCopy, factIds: ReadonlySet<string>, sectionIds?: ReadonlySet<string>) {
  const sources = plan.slides.filter(isOutlineSourcePage);
  const defaults = plan.slides.filter(slide => !isOutlineSourcePage(slide));
  const existing = new Map(defaults.map(slide => [slide.id, slide]));
  const blocked = new Set(sources.map(slide => slide.id));
  for (const slide of proposals) {
    if (!slide.id) continue;
    if (blocked.has(slide.id) || !/^[a-z][a-z0-9_-]{0,63}$/i.test(slide.id) || Object.hasOwn(Object.prototype, slide.id)
      || existing.has(slide.id) && existing.get(slide.id)?.kind !== slide.kind) return;
    blocked.add(slide.id);
  }

  const candidateIds = new Set(plan.candidates.map(candidate => candidate.id));
  const slides: OutlineSlideDraft[] = [];
  for (const [index, slide] of proposals.entries()) {
    if (!isScenarioLayout(plan.scenario, slide.kind, slide.variant) || slide.buildingId && !candidateIds.has(slide.buildingId)
      || slide.evidenceIds?.some(id => !factIds.has(id)) || slide.sectionIds?.some(id => !sectionIds?.has(id))) return;
    const heading = checkCopy(slide.title, 36);
    const purpose = checkCopy(slide.purpose, 300);
    const coreClaim = checkCopy(slide.coreClaim, 180);
    const customTopic = checkCopy(slide.customTopic, 300);
    if (!heading || slide.purpose && !purpose || slide.coreClaim && !coreClaim || slide.customTopic && !customTopic) return;

    const proposed = { ...slide, title: heading, purpose };
    const buildingId = resolveOutlineBuildingId(proposed, plan.candidates);
    if ((isSingleBuildingOutlineKind(slide.kind) || slide.buildingId) && !buildingId) return;
    const officialChart = isOfficialPitchChart(proposed);
    const marketMetric = officialChart && plan.marketSnapshot ? resolveOutlineMarketMetric(proposed, plan.marketSnapshot) : undefined;
    const reservedMetric = metricInSlideId(slide.id);
    if (slide.kind === 'chart-insight') {
      if (officialChart && (!plan.marketSnapshot?.series.length || reservedMetric && reservedMetric !== marketMetric
        || (slide.marketMetric || resolveOutlineMarketMetric(proposed)) && !marketMetric)) return;
      if (!officialChart && !slide.evidenceIds?.length && slide.visualIntent !== 'chart') return;
    }
    const matched = !slide.id && defaults.find(page => page.kind === slide.kind && !blocked.has(page.id)
      && (!page.buildingId || page.buildingId === buildingId)
      && (slide.kind !== 'chart-insight' || isOfficialPitchChart(page) === officialChart
        && (!metricInSlideId(page.id) || metricInSlideId(page.id) === marketMetric)));
    let id = slide.id || (matched && matched.id) || `director-page-${index + 1}`;
    if (!slide.id) {
      while (blocked.has(id) || !matched && existing.has(id)) id += '-';
      blocked.add(id);
    }
    slides.push({ ...slide, id, title: heading, purpose: purpose ?? coreClaim ?? heading, coreClaim, customTopic, copySource: 'ai', buildingId, marketMetric,
      visualIntent: outlineVisualIntent(slide),
      evidenceIds: slide.evidenceIds && [...new Set(slide.evidenceIds)] });
  }

  const covers = slides.filter(slide => slide.kind === 'cover');
  const closings = slides.filter(slide => slide.kind === 'closing-contact');
  if (covers.length > 1 || closings.length > 1) return;
  const body = slides.filter(slide => slide.kind !== 'cover' && slide.kind !== 'closing-contact');
  if (!body.some(slide => slide.kind !== 'agenda' && slide.kind !== 'chapter-divider')) return;
  const shell = (kind: 'cover' | 'closing-contact'): OutlineSlideDraft => {
    const fallback = defaults.find(slide => slide.kind === kind);
    let id = fallback?.id ?? `director-${kind}`;
    while (blocked.has(id)) id += '-';
    blocked.add(id);
    const copy = outlineCopy(kind, plan.language);
    return { id, kind, variant: fallback?.variant ?? (plan.themeId === 'colliers-official'
      ? kind === 'cover' ? 'colliers-editorial' : 'colliers-signature' : kind === 'cover' ? 'atelier-editorial' : 'contact'),
    title: kind === 'cover' ? title : fallback?.title ?? copy.title, purpose: fallback?.purpose ?? copy.purpose,
    ...(kind === 'cover' && { copySource: 'ai' }) };
  };
  if (sectionIds) return documentNavigation(slides, plan, title, shell);
  // Compact briefs need room for content even when both shells do not fit.
  const cover = covers[0] ?? (plan.pageCount !== 1 ? shell('cover') : undefined);
  const close = closings[0] ?? (!plan.pageCount || plan.pageCount >= 3 ? shell('closing-contact') : undefined);
  if (cover) body.unshift(cover);
  if (close) body.push(close);
  if (plan.pageCount !== undefined && body.length !== plan.pageCount || body.length > MAX_PITCH_OUTLINE_BODY_PAGES) return;
  body.splice(close ? body.length - 1 : body.length, 0, ...sources);
  if (body.length > MAX_PITCH_OUTLINE_PAGES || hasRepeatedPitchLayout(body)) return;
  return body;
}

export function applyOutlineCopy(plan: DirectorPlan, output: unknown, checkCopy: CheckCopy, factIds: ReadonlySet<string>, sectionIds?: ReadonlySet<string>) {
  const parsed = outlineCopySchema.safeParse(output);
  if (!parsed.success) return;
  const result = parsed.data;
  const title = checkCopy(result.title, 36);
  const summary = checkCopy(result.summary, 90);
  if (result.slides) {
    if (!title || !summary) return;
    const slides = chosenSlides(plan, result.slides, title, checkCopy, factIds, sectionIds);
    if (slides) return { title, summary, slides, directorProfile: result.directorProfile };
    return;
  }
  if (sectionIds) return;
  const slides = plan.slides.map((slide, index): OutlineSlideDraft => {
    if (isOutlineSourcePage(slide) || slide.buildingId || slide.customTopic) return slide;
    const heading = slide.kind === 'cover' ? title : checkCopy(result.titles[index], 36);
    if (!heading) return slide;
    const next = { ...slide, title: heading, copySource: 'ai' as const };
    if (isSingleBuildingOutlineKind(slide.kind)) {
      const buildingId = resolveOutlineBuildingId(next, plan.candidates);
      return buildingId ? { ...next, buildingId } : slide;
    }
    if (isOfficialPitchChart(slide) && plan.marketSnapshot) {
      const marketMetric = resolveOutlineMarketMetric(slide, plan.marketSnapshot);
      const nextMetric = resolveOutlineMarketMetric({ ...next, marketMetric }, plan.marketSnapshot);
      return nextMetric ? { ...next, marketMetric: nextMetric } : slide;
    }
    return next;
  });
  if (title || summary || slides.some(slide => slide.copySource)) return { title: title ?? plan.title, summary, slides };
}
