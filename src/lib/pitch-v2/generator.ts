import { normalizePitchSlideSource, normalizePitchSourceCopy, quarterlyPitchSource } from './provenance';
import { buildHighDensityOfficeSlide } from './high-density-slides';
import { candidatesForPage, pageGroups, paginateCandidatePages } from './candidate-pages';
import { distinctGeneratedOfficePages, failedPitchSlide, isCompactHandoffPage, isDocumentOutline } from './classic-generation';
import { documentComparisonChart } from './chart-grounding';
import { reconcilePitchAttachments } from './attachment-facts';
import { directorDocuments, directorSourceSections } from './director-source';
import { documentVisuals } from './document-visuals';
import { markdownBlockText, pitchNoteCopy } from './document-copy';
import { PITCH_EVIDENCE_PAGE_ID } from './evidence-contract';
import { pitchRetrievedEvidencePage, pitchRetrievedEvidencePageId } from './retrieved-evidence-page';
import { loadMediaCatalog } from '@/src/lib/media-library/catalog';
import { editorialVisual, scheduleVisualAnchors } from './editorial-visuals';
import { assignDeckMedia, createDeckMediaAssigner } from './deck-media';
import { isPlausiblePitchImage, pitchDataImage, pitchSlideImageUrls } from './image-source';
import { distinctPitchSections, pitchSectionKey, pitchSectionTitle, visiblePitchCopy } from './document-copy';
import { withDocumentSpeakerNotes } from './document-speaker-notes';
import { buildDocumentPresentation } from './guided-outline';
import { documentLanguage, documentText, markdownSource } from './markdown-deck';
import { colliersDefaultMedia, isColliersBidKind, isColliersShellVariant } from '@/src/lib/presentation/colliers-brand';
import { briefNameKey, extractBriefMaterial, leaseCostQuote, publicPitchBrief } from './brief-material';
import { createBidPage } from './bid-pages';
import { balancePitchRhythm, businessShellMedia, consultingNavigation, createBusinessSlide, distinctDocumentTimelines, isBusinessSlideKind, orderDocumentNavigation } from './business-slides';
import { publicPitchModelText } from './model-input';
import { createDocumentPage } from './document-page';
import { enrichPitchDocument } from './document-enrich';
import { buildVerifiedFactLedger, type VerifiedFactLedger } from './fact-ledger';
import { pitchLocationFromCandidates } from './location-catalog';
import { isPublicationHandoff } from '@/src/lib/pitch-shared/handoff-navigation';
import { assertHandoffReplay } from './source-replay';
import { englishPitchCopy, ensureEnglishPitchContent, localizePitchContent, localizePitchDeck, localizedTerm } from './localized-copy';
import { isOfficialPitchChart, isSingleBuildingOutlineKind, outlineCopy, resolveOutlineBuildingId, resolveOutlineMarketMetric } from './outline-copy';
import { cleanPitchKnowledgeHighlights } from './page-writing-evidence';
import { pitchCopy, pitchTones } from './locale';
import { cleanPitchIntake, cleanPitchText, pitchIntakeText } from './intake';
import { matchesPitchMarketPeriod, pitchMarketHeadlineUse, pitchMarketSource, type PitchMarketUse, type RecordPitchMarketUse } from './market-request';
import { isNonOfficePitchScenario, isOutlineSourcePage, outlineEvidenceTopic } from './outline-types';
import { acceptsStructuredPage } from './structured-page';
import { preparePitchPageWriting, translateDocumentPages, writePitchPage } from './page-writing';
import { computeLeaseCostModel, hasConfirmedLeaseCostAssumptions } from './cost-model';
import { matchPitchPhoto, pitchPhotos } from './media-catalog';
import { createCommercialTemplate } from './commercial-templates';
import { pitchOutlinePlanSchema, type OutlineSlideDraft, type PitchKnowledgeHighlight, type PitchMarketSnapshot, type PitchOutlinePlan } from './outline-types';
import { advisoryCopy, officePitchContent, pitchModelInstruction, verifiedAdvisoryCopy } from './copy-guard';
import { pitchSourcePorts, readPitchCandidates, pitchIntent, pitchMarketTargets, pitchSingleBuildingTarget, pitchTopicGuidance, type PitchEngineOptions } from './planner';
import { pairedMarketObservation, resolveScenarioInsightSlots, writeScenarioInsights } from './scenario-copy';
import { resolvePitchScenario } from './scenarios';
import type { PitchBuilding, PitchDataPort } from './server-data';
import { isConsultingDiagramKind, pitchDeckSchema, type LeaseCostCandidate, type PitchDeck, type PitchMedia, type PitchSlide, type SlideKind } from './types';
import { auditPitchDeck, fitGeneratedPitchDeck, healPitchDeck, type PitchVisualCompressionWriter, type PitchVisualSplitWriter } from './visual-audit';
import { isPitchFallbackBody, type PitchGenerationProgress } from './generation-stream';
import type { PitchWriteFailureCode } from './writing-batches';
import { leadPitchSentences, pitchOpeningSummary } from './sentence-copy';

type SlideOf<K extends SlideKind> = Extract<PitchSlide, { kind: K }>;
type Note = { heading: string; body: string };
const excerptNote = (heading: string, source: string | undefined, limit: number): Note[] => {
  const body = leadPitchSentences(source, limit);
  return body ? [{ heading, body }] : [];
};
const pending = '—';
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 });
const measure = (value: number | null | undefined, unit = '') => value == null ? pending : `${number.format(value)}${unit ? ` ${unit}` : ''}`;
const vacancy = (value: number | null | undefined) => value == null ? pending : percent.format(value);
const picture = (building: PitchBuilding) => building.photoSrc ? { src: building.photoSrc, alt: building.name, buildingId: building.id } : undefined;
const short = (value: string, length: number) => value.length <= length ? value : value.slice(0, length - 1).trimEnd() + '…';
const gradeName = (grade?: string) => grade ? ({ A: '甲级', P: '超甲级', B: '乙级' } as Record<string, string>)[grade] ?? grade : pending;
function withPageSources(deck: PitchDeck, aiPages: ReadonlySet<string>, generation: NonNullable<PitchDeck['generation']>,
  originalPages = deck.slides) {
  const originalIds = new Set(originalPages.map(({ id }) => id));
  const isAi = (id: string) => {
    while (!originalIds.has(id) && /-cont(?:-2)*$/.test(id)) id = id.replace(/-cont(?:-2)*$/, '');
    return aiPages.has(id);
  };
  return { ...deck, generation: { ...generation, pageSources: Object.fromEntries(deck.slides.map(({ id }) =>
    [id, isAi(id) ? 'ai' as const : 'structured' as const])) } };
}

function claimForPage(draft: OutlineSlideDraft, plan: PitchOutlinePlan, factLedger: VerifiedFactLedger) {
  if (draft.manualPurpose || draft.aiEvidence || draft.handoffEvidence || draft.coreClaim === draft.title) return;
  const nonOffice = isNonOfficePitchScenario(plan.scenario);
  const copy = advisoryCopy(draft.coreClaim, 180, { language: plan.language,
    propertyEvidence: nonOffice ? undefined : plan.prompt, factLedger, requireCalculatedCost: !nonOffice });
  if (copy && (!nonOffice || !officePitchContent.test(copy))) return copy;
}

function displayedCopy(page: PitchSlide, copy: string | undefined) {
  return Boolean(copy && JSON.stringify(page).includes(JSON.stringify(copy).slice(1, -1)));
}

function withCoreClaim(page: PitchSlide, claim: string | undefined): PitchSlide {
  if (!claim || displayedCopy(page, claim)) return page;
  switch (page.kind) {
    case 'cover': return { ...page, recommendation: claim };
    case 'chapter-divider': case 'executive-summary': return { ...page, verdict: claim };
    case 'decision-matrix': case 'kpi-showcase': return { ...page, conclusion: claim };
    default: return { ...page, subtitle: claim };
  }
}

function notesForBuilding(building: PitchBuilding, highlights: PitchKnowledgeHighlight[]) {
  return highlights.filter(item => item.buildingId ? item.buildingId === building.id : item.buildingName === building.name);
}

function sourceNotes(highlights: PitchKnowledgeHighlight[]) {
  const sources = [...new Set(highlights.map(item => item.source))];
  return sources.length ? `楼书 · ${short(sources.join('、'), 100)}` : undefined;
}

function sourceExcerpts(draft: OutlineSlideDraft, buildings: PitchBuilding[], highlights: PitchKnowledgeHighlight[], suggestion?: string) {
  const topic = draft.customTopic ?? draft.title;
  const guidance = pitchTopicGuidance(topic);
  const terms = guidance.map(item => item.aliases);
  const passages = highlights.filter(item => terms.length
    ? terms.some(pattern => pattern.test(`${item.title} ${item.excerpt}`))
    : topic.split(/[与及、，\s/]+/).some(word => word.length >= 2 && `${item.title} ${item.excerpt}`.includes(word))).slice(0, 2);
  const transit = /地铁|通勤|周边/.test(topic) ? buildings.filter(row => row.metroSummary) : [];
  const evidence = [
    ...transit.slice(0, 2).flatMap(row => excerptNote(row.name, row.metroSummary, 110)),
    ...passages.flatMap(item => excerptNote(short(`${item.buildingName} · ${item.title}`, 38), item.excerpt, 110)),
  ].slice(0, 2);

  const points = suggestion ? [...evidence, { heading: draft.title, body: suggestion }] : evidence;
  return { points, sourceNote: sourceNotes(passages) };
}

function decisionNotes(buildings: PitchBuilding[], plan: PitchOutlinePlan): Note[] {
  return [
    { heading: '推进对象', body: buildings.length ? buildings.slice(0, 4).map(row => row.name).join('、') : '补齐候选楼宇后再安排首轮带看。' },
    { heading: '空间核验', body: pitchCopy(plan.language,
      `按 ${number.format(plan.assumptions.areaSqm)} ㎡核对连续可租单元、交付日期和装修条件。`,
      `Check contiguous ${number.format(plan.assumptions.areaSqm)} m², handover and fit-out.`) },
    plan.tone ? { heading: pitchCopy(plan.language, '本轮决策重点', 'Decision priority'),
      body: pitchCopy(plan.language, pitchTones[plan.tone].zh, pitchTones[plan.tone].focus) }
      : { heading: '报价核验', body: '让业主按相同租期书面确认租金、物业费、免租、递增及提前进场。' },
  ];
}

function marketChart(market: PitchMarketSnapshot | undefined, expected: PitchMarketUse['metric'] | undefined, showHeadlines: boolean,
  record?: RecordPitchMarketUse, language?: PitchDeck['language']): (Pick<SlideOf<'chart-insight'>, 'chart' | 'metrics'>
    & ReturnType<typeof quarterlyPitchSource>) | undefined {
  if (!market?.series.length) return;
  const metric = expected ?? (market.series.some(series => (series.metric ?? 'rent') === 'rent') ? 'rent' : 'vacancy');
  const group = market.series.filter(series => (series.metric ?? 'rent') === metric).slice(0, 4);
  if (!group.length) return;
  const shared = group[0].categories.filter(category => group.every(series => series.categories.includes(category)));
  const selected = shared.length >= 2 || group.length === 1 ? group
    : [[...group].sort((a, b) => b.categories.length - a.categories.length)[0]];
  const categories = selected.length === 1 ? selected[0].categories : shared;
  selected.forEach(({ name }) => record?.({ name, metric, periods: categories }));
  const metrics = showHeadlines ? market.headlineMetrics.filter(item => categories.includes(item.detail)).slice(0, 3) : [];
  for (const item of metrics) {
    const use = pitchMarketHeadlineUse(market, item);
    if (use) record?.(use);
  }
  // The snapshot's latest quarter may belong to another metric. Rebuild the
  // date from plotted categories while retaining the coverage/method note.
  const scope = market.sourceNote.split(/\s*[·•；;\n]\s*/u)
    .filter(part => !/\d{4}[- ]?Q[1-4]/i.test(part)).join(' · ');
  return {
    chart: { type: categories.length > 1 ? 'line' : 'bar', unit: metric === 'rent' ? '净有效租金（元/㎡/月）' : '空置率（%）',
      categories, series: selected.map(series => ({
        name: series.name, values: categories.map(category => {
          const value = series.values[series.categories.indexOf(category)];
          return metric === 'vacancy' ? Number((value * 100).toPrecision(15)) : value;
        }),
      })) },
    ...(metrics.length ? { metrics } : {}),
    ...quarterlyPitchSource(categories.map(quarterLabel => ({ quarterLabel, provenance: market.provenance })), language, 'market', scope),
  };
}

function costSlide(buildings: PitchBuilding[], plan: PitchOutlinePlan) {
  const candidates: LeaseCostCandidate[] = [];
  for (const row of buildings) {
    const quote = leaseCostQuote(row, plan.briefMaterial?.quotes);
    const { quoteRentPerSqmDay, managementFeePerSqmMonth } = quote;
    if (quoteRentPerSqmDay == null || managementFeePerSqmMonth == null) return;
    candidates.push({ ...quote, buildingName: row.name, submarket: row.submarket, quoteRentPerSqmDay, managementFeePerSqmMonth });
  }
  if (!candidates.length) return;
  const { rows } = computeLeaseCostModel(plan.assumptions, candidates);
  if (rows.some(row => !Number.isFinite(row.totalCost) || !Number.isFinite(row.estimatedDeposit))) {
    throw new Error('PITCH_ASSUMPTIONS_OUT_OF_RANGE');
  }
  const chinese = '按报价测算，未约定的免租和递增按 0 计。';
  const english = 'Uses supplied rents and fees. Unspecified rent-free terms and escalation are zero.';
  const usedQuotes = plan.briefMaterial?.quotes.some(quote => buildings.some(row => briefNameKey(row.name) === briefNameKey(quote.name)));
  const detail = [usedQuotes && pitchCopy(plan.language, '部分租金或物业费采用用户报价', 'Some rents or fees use quotes supplied by the user'),
    pitchCopy(plan.language, chinese, english)].filter(Boolean).join(' · ');
  const source = quarterlyPitchSource([{ provenance: 'simulated' }], plan.language, undefined, detail);
  const material = plan.briefMaterial;
  const monthly = material?.monthlyBudget;
  const budget = monthly === undefined ? undefined : material?.budgetInput?.period === 'term'
    ? material.budgetInput.amount : monthly * plan.assumptions.termMonths;
  return { assumptions: plan.assumptions, candidates, ...source,
    ...(!plan.authoring && budget !== undefined && Number.isFinite(budget) && { budget }) };
}

function comparison(buildings: PitchBuilding[], language?: PitchDeck['language'], scenario?: PitchOutlinePlan['scenario'], existingSubtitle?: string) {
  const landlord = scenario === 'landlord-leasing';
  const sameMarket = buildings.length >= 2 && buildings.every(row => row.submarket === buildings[0].submarket);
  const sameQuarter = buildings.length >= 2 && buildings.every(row => row.quarterLabel && row.quarterLabel === buildings[0].quarterLabel);
  const hasVacantArea = buildings.filter(row => row.vacantArea != null).length >= 2;
  const baseRent = landlord ? buildings[0]?.effectiveRent : undefined;
  const columns: { key: string; label: string; numeric?: boolean }[] = landlord ? [
    ...(!sameMarket ? [{ key: 'market', label: '商圈' }] : []),
    { key: 'rent', label: sameMarket ? '净有效租金' : '净有效租金（元/㎡/月）', numeric: true },
    ...(baseRent != null ? [{ key: 'rentGap', label: '较主推楼宇租金差' }] : []),
    { key: 'vacancy', label: '空置率' },
    ...(hasVacantArea ? [{ key: 'availableArea', label: '空置面积（㎡）', numeric: true }] : []),
    { key: 'area', label: '总建面（㎡）', numeric: true },
    { key: 'grade', label: '等级' },
    ...(!sameQuarter ? [{ key: 'quarter', label: '数据季度' }] : []),
  ] : [
    { key: 'market', label: '商圈' },
    { key: 'rent', label: '净有效租金（元/㎡/月）', numeric: true },
    { key: 'vacancy', label: '空置率' },
    { key: 'area', label: '季度总面积（㎡）', numeric: true },
    { key: 'grade', label: '楼宇等级' },
    { key: 'quarter', label: '数据季度' },
  ];
  const finalColumns = columns.slice(0, 6);
  const activeKeys = new Set(finalColumns.map(col => col.key));
  const sourceMeta = quarterlyPitchSource(buildings, language, 'building');
  const isOfficialLocked = sourceMeta.provenance === 'official_locked';
  const validRents = buildings.filter(row => row.effectiveRent != null);
  const minRent = validRents.length ? Math.min(...validRents.map(r => r.effectiveRent!)) : undefined;
  const maxRent = validRents.length ? Math.max(...validRents.map(r => r.effectiveRent!)) : undefined;
  const peerRents = landlord ? buildings.slice(1).filter(row => row.effectiveRent != null) : [];
  const higherPeers = baseRent != null ? peerRents.filter(row => row.effectiveRent! > baseRent).length : 0;
  // Never overwrite an explicit/manual subtitle or inject derived numbers onto official_locked slides.
  const computedSubtitle = !existingSubtitle && landlord && language !== 'en' && sameMarket && minRent != null && maxRent != null
    ? isOfficialLocked
      ? `${buildings[0].submarket}核心对标：聚焦${buildings[0].name}相对同圈竞品的租金性价比与去化窗口。`
      : baseRent != null && higherPeers > 0
        ? `${buildings[0].submarket}核心对标：${buildings[0].name}净有效租金 ${number.format(baseRent)} 元/㎡/月，低于 ${higherPeers} 栋同圈竞品（区间 ${number.format(minRent)}–${number.format(maxRent)} 元），性价比优势突出。`
        : `${buildings[0].submarket}同商圈对标（${buildings[0].quarterLabel ?? '当期'}）：净有效租金区间 ${number.format(minRent)}–${number.format(maxRent)} 元/㎡/月，聚焦租金与去化压力差。`
    : undefined;
  return {
    ...sourceMeta,
    ...(computedSubtitle && { subtitle: computedSubtitle }),
    columns: finalColumns,
    options: buildings.map((row, idx) => {
      const gap = baseRent != null && row.effectiveRent != null
        ? idx === 0 ? '基准项目'
          : `${row.effectiveRent >= baseRent ? '+' : ''}${Number(((row.effectiveRent - baseRent) / baseRent * 100).toFixed(1))}%`
        : pending;
      const allValues: Record<string, string | number> = {
        market: row.submarket,
        rent: row.effectiveRent ?? pending,
        rentGap: gap,
        vacancy: vacancy(row.vacancyRate),
        availableArea: row.vacantArea ?? pending,
        area: row.totalArea ?? pending,
        grade: gradeName(row.grade),
        quarter: row.quarterLabel ?? pending,
      };
      return {
        name: row.name,
        ...(landlord && idx === 0 && { recommended: true }),
        values: Object.fromEntries(Object.entries(allValues).filter(([key]) => activeKeys.has(key))),
      };
    }),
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
  copy?: ReadonlyMap<string, string>, suggestion?: string, location?: Awaited<ReturnType<typeof pitchLocationFromCandidates>>,
  recordMarket?: RecordPitchMarketUse): PitchSlide {
  const { id, kind, title, purpose, buildingId } = draft;
  const insight = (slot: string) => copy?.get(`${id}.${slot}`);
  const subtitle = insight(kind === 'cover' ? 'summary' : 'subtitle') ?? (plan.authoring && title === purpose ? undefined : purpose);
  const base = { id, title, subtitle };
  const row = buildingId ? buildings.find(item => item.id === buildingId) : isSingleBuildingOutlineKind(kind) ? undefined : buildings[0];
  const intent = pitchIntent(plan.prompt);
  const advised = sourceExcerpts(draft, buildings, highlights, suggestion);
  const decision = decisionNotes(buildings, plan);
  const scene = (use: 'cover' | 'market' | 'space' | 'divider', building?: PitchBuilding) => matchPitchPhoto({
    use, scenario: plan.scenario, submarket: building?.submarket ?? intent.submarkets[0],
    topic: `${draft.title} ${draft.customTopic ?? ''} ${plan.prompt}`,
    authorized: building ? picture(building) : undefined,
  });
  const unavailable = () => failedPitchSlide(base, plan.language, buildingId ? 'building' : 'data');
  if (kind === 'key-points' && id === 'decision') {
    const points = ['choice', 'inspect', 'terms'].flatMap((slot, i) => {
      const body = insight(slot);
      return body ? [{ heading: ['取舍依据', '现场检查', '商务条款'][i], body }] : [];
    });
    if (points.length) return { ...base, kind, variant: 'anchor-split', points };
  }
  if ((kind === 'freeform' || draft.customTopic && (kind === 'key-points' || kind === 'decision-matrix')) && !advised.points.length) return unavailable();

  switch (kind) {
    case 'process-flow': case 'funnel-stages': case 'matrix-2x2': case 'layered-architecture': case 'pros-cons-split': {
      if (plan.commercialSources && !isNonOfficePitchScenario(plan.scenario) && !draft.customTopic) {
        const dense = buildHighDensityOfficeSlide({ draft, plan, buildings, market, row, photo: row ? picture(row) : undefined, insight });
        if (dense) return dense;
      }
      return failedPitchSlide({ id, title }, plan.language);
    }
    case 'cover': {
      const lead = plan.scenario === 'quarterly-brief'
        ? (market?.quarterLabel ? `数据截至 ${market.quarterLabel}，覆盖北京核心写字楼商圈。` : '聚焦北京核心写字楼商圈。')
        : plan.scenario === 'landlord-leasing'
          ? (buildings.length ? `核心项目 ${buildings[0].name}${buildings.length > 1 ? `，对标 ${buildings.slice(1, 4).map(item => item.name).join('、')}` : ''}。` : '')
          : (buildings.length ? `本轮核验 ${buildings.slice(0, 3).map(item => item.name).join('、')}${buildings.length > 3 ? `等 ${buildings.length} 栋楼宇` : ''}。` : '');
      const localizedLead = buildings.length && plan.scenario !== 'quarterly-brief'
        ? `Shortlist: ${buildings.slice(0, 3).map(item => localizedTerm(item.name, 'en')).join(', ')}.`
        : market?.quarterLabel ? `Beijing office market through ${market.quarterLabel}.` : purpose;
      const intro = plan.language && plan.language !== 'zh' ? pitchCopy(plan.language, lead || purpose, localizedLead) : lead;
      const summaryLine = plan.clientSummary.split('\n')[0]?.trim() ?? '';
      const recommendation = (plan.handoff?.source.kind === 'ai-evidence' ? plan.aiSummary : undefined) ?? insight('summary') ?? plan.aiSummary;
      const fallback = leadPitchSentences(purpose, 95) ?? title;
      const coverTitle = plan.scenario === 'landlord-leasing' && !draft.manualTitle && buildings[0] && !title.includes(buildings[0].name)
        ? `${buildings[0].name} · ${title}` : title;
      const coverMeta = plan.scenario === 'landlord-leasing' && buildings[0] ? [
        { label: pitchCopy(plan.language, '项目', 'Property'), value: buildings[0].name },
        { label: pitchCopy(plan.language, '目标', 'Target'), value: plan.assumptions.areaSqm > 1000 ? measure(plan.assumptions.areaSqm, '㎡') : buildings[0].vacantArea != null ? measure(buildings[0].vacantArea, '㎡') : pitchCopy(plan.language, '【待填：面积】', '[TBD]') },
        ...(buildings[0].effectiveRent != null ? [{ label: pitchCopy(plan.language, '净有效租金', 'NER'), value: `${number.format(buildings[0].effectiveRent)} 元` }] : []),
        { label: pitchCopy(plan.language, '日期', 'Date'), value: plan.quarterLabel ?? pitchCopy(plan.language, '【待填：日期】', '[TBD]') },
      ] : [
        { label: '目标面积', value: measure(plan.assumptions.areaSqm, '㎡') },
        { label: '测算租期', value: measure(plan.assumptions.termMonths, '个月') },
        { label: '候选楼宇', value: `${buildings.length} 栋` },
        ...(intent.move ? [{ label: '目标迁入', value: intent.move }] : []),
      ];
      if (draft.variant === 'atelier-editorial' || isColliersShellVariant(draft.variant)) return {
        id, title: coverTitle, kind, variant: draft.variant as SlideOf<'cover'>['variant'], subtitle: plan.quarterLabel,
        image: draft.variant === 'colliers-editorial' ? colliersDefaultMedia('cover-editorial')
          : draft.variant === 'colliers-midnight' ? colliersDefaultMedia('cover-midnight')
            : draft.variant === 'colliers-horizon' ? colliersDefaultMedia('cover-horizon')
              : scene('cover', row),
        recommendation: pitchOpeningSummary(recommendation, 90)
          ?? leadPitchSentences(intro || summaryLine, 90) ?? fallback,
        meta: coverMeta,
      };
      return { ...base, title: coverTitle, kind, variant: draft.variant as SlideOf<'cover'>['variant'],
        image: scene('cover', row),
        recommendation: pitchOpeningSummary(plan.aiSummary, 90)
          ?? leadPitchSentences([intro, summaryLine].filter(Boolean).join('\n'), 90) ?? fallback };
    }
    case 'agenda': {
      const items = buildStructuredAgendaItems(plan);
      if (items.length < 2) return unavailable();
      return {
        ...base, kind, variant: draft.variant as SlideOf<'agenda'>['variant'],
        subtitle: plan.title, activeIndex: 0, image: colliersDefaultMedia('agenda'),
        items,
      };
    }
    case 'chapter-divider':
      return { ...base, kind, variant: draft.variant as SlideOf<'chapter-divider'>['variant'], title: pitchSectionTitle(base.title), chapter: outlineChapter(plan, base.title, index),
        verdict: purpose, agenda: ['核对选址优先级', '比较候选楼宇', '明确首轮谈判事项'],
        ...(draft.variant === 'colliers-midnight' ? { image: colliersDefaultMedia('divider-midnight') }
          : draft.variant === 'colliers-light' ? { image: colliersDefaultMedia('divider-light') } : {}) };
    case 'scenario-options':
    case 'case-study':
    case 'fee-structure':
    case 'workstream-roadmap':
    case 'market-overview':
    case 'project-highlights':
    case 'team-roster':
    case 'value-proposition': {
      if (plan.commercialSources && !isNonOfficePitchScenario(plan.scenario) && !draft.customTopic) {
        const dense = buildHighDensityOfficeSlide({ draft, plan, buildings, market, row, photo: row ? picture(row) : undefined, insight });
        if (dense) return dense;
      }
      return failedPitchSlide(draft, plan.language);
    }
    case 'executive-summary': {
      if (plan.scenario === 'quarterly-brief' && market?.headlineMetrics.length || buildingId && row) {
        const source = buildSlide({ ...draft, kind: 'kpi-showcase', variant: 'metric-strip' }, plan, buildings,
          market, highlights, index, copy, suggestion, location, recordMarket);
        if (source.kind === 'kpi-showcase') return { ...base, kind, variant: draft.variant as SlideOf<'executive-summary'>['variant'],
          partialEvidence: true, actions: [], metrics: source.metrics.filter(item => item.value !== pending), verdict: source.conclusion,
          rationale: [{ heading: row?.name ?? market?.quarterLabel ?? title, body: purpose }],
          provenance: source.provenance, sourcePeriods: source.sourcePeriods, sourceKind: source.sourceKind, sourceNote: source.sourceNote };
      }
      const shortlist = buildings.slice(0, 4);
      const cost = shortlist.length >= 2 && plan.scenario !== 'quarterly-brief' && !plan.handoffEconomics ? costSlide(shortlist, plan) : undefined;
      const model = cost ? computeLeaseCostModel(cost.assumptions, cost.candidates) : undefined;
      const rationale = decision.slice(0, 2).flatMap(item => {
        const body = leadPitchSentences(item.body, 76);
        return body ? [{ ...item, body }] : [];
      });
      const primaryMarket = intent.submarkets[0];
      const primaryCost = primaryMarket && model ? model.rows.find(item => item.submarket === primaryMarket) : undefined;
      const lowestCost = model?.rows[0];
      const gapWan = primaryCost && lowestCost && primaryCost.buildingName !== lowestCost.buildingName
        ? number.format((primaryCost.totalCost - lowestCost.totalCost) / 10_000) : undefined;
      const defaultVerdict = model?.rows[0] && plan.language !== 'en'
        ? primaryCost && gapWan
          ? `主商圈优先看 ${primaryCost.buildingName}，高性价比备选 ${lowestCost!.buildingName} 全期可省约 ${gapWan} 万元。`
          : `${model.rows[0].buildingName} 的全租期成本最低（约 ${number.format(model.rows[0].totalCost / 10_000)} 万元），建议优先看房并线谈判。`
        : pitchOpeningSummary(plan.clientSummary, 90) ?? purpose;
      return {
        id, title, kind, variant: draft.variant as SlideOf<'executive-summary'>['variant'],
        verdict: pitchOpeningSummary(plan.aiSummary, 90) ?? defaultVerdict,
        metrics: [
          { label: '测算面积', value: measure(plan.assumptions.areaSqm, '㎡') },
          { label: '测算租期', value: measure(plan.assumptions.termMonths, '个月') },
          ...(intent.move ? [{ label: '目标迁入', value: intent.move }] : []),
          { label: '候选楼宇', value: `${buildings.length} 栋` },
        ],
        rationale, ...(rationale.length < 2 && { partialEvidence: true }),
        image: scene('space'),
        ...(model && {
          barsHeading: `${plan.assumptions.termMonths} 个月总成本`,
          barsLegend: ['租金物业', '装修投入'] as [string, string],
          bars: model.rows.map(row => ({ name: row.buildingName, sub: row.submarket, primary: row.recurringCost,
            secondary: row.fitOutCost, totalLabel: `${number.format(row.totalCost / 10_000)} 万元` })),
          provenance: cost?.provenance, sourceNote: cost?.sourceNote,
        }),
        actions: [
          { tag: '带看', heading: '安排带看', body: '对齐可租面积与访客动线。' },
          { tag: '询价', heading: '统一询价', body: '书面确认租金、免租和交付条款。' },
          { tag: '进场', heading: '倒排进场', body: '核对审批、装修与迁入时间。' },
        ],
      };
    }
    case 'dual-showcase': {
      const shortlist = buildings.slice(0, 3);
      if (shortlist.length < 2) return unavailable();
      return {
        id, title, kind, variant: draft.variant as SlideOf<'dual-showcase'>['variant'],
        takeaway: '用同一租期、进场时间与交付标准，核对两栋楼宇。',
        properties: shortlist.map(item => ({
          name: item.name, submarket: item.submarket, tagline: `${gradeName(item.grade)}写字楼`,
          image: picture(item), facts: metricFacts(item), note: leadPitchSentences(item.metroSummary, 45) ?? '带看时核对访客动线及可租单元。',
        })),
        ...quarterlyPitchSource(shortlist, plan.language, 'building'),
      };
    }
    case 'cost-waterfall': {
      const page = createCommercialTemplate(kind, id, title);
      if (!row) return unavailable();
      const model = costSlide([row], plan);
      if (!model) return failedPitchSlide(draft, plan.language, 'cost');
      const [cost] = computeLeaseCostModel(model.assumptions, model.candidates).rows;
      return { ...page, ...(model.budget !== undefined && plan.briefMaterial?.monthlyBudget !== undefined && { budget: model.budget / 10000 }),
        start: { label: '租金物业', value: cost.recurringCost / 10000 },
        adjustments: [{ label: '装修投入', value: cost.fitOutCost / 10000 }], endLabel: '测算总额',
        provenance: model.provenance, sourceNote: model.sourceNote };
    }
    case 'positioning-matrix': {
      const page = createCommercialTemplate(kind, id, title);
      const valid = buildings.filter(row => row.effectiveRent != null && row.vacancyRate != null).slice(0, 6);
      const rent = Math.max(1, ...valid.map(row => row.effectiveRent!));
      const normalizeRent = (value: number) => 100 * (1 - value / rent);
      const byRent = [...valid].sort((a, b) => a.effectiveRent! - b.effectiveRent!);
      const byVacancy = [...valid].sort((a, b) => b.vacancyRate! - a.vacancyRate!);
      const cheapest = byRent[0];
      const flagship = byRent.at(-1);
      const highestVacancy = byVacancy[0];
      const matrixInsights = valid.length >= 2 && plan.language !== 'en' ? [
        { heading: '高性价比与议价筹码',
          body: `${cheapest.name}（${cheapest.submarket}）净有效租金 ${number.format(cheapest.effectiveRent!)} 元/㎡/月，空置率 ${vacancy(cheapest.vacancyRate)}，成本优势显著。` },
        { heading: '核心区标杆定位',
          body: `${flagship!.name}（${flagship!.submarket}）租金 ${number.format(flagship!.effectiveRent!)} 元/㎡/月，空置率 ${vacancy(flagship!.vacancyRate)}，形象与配套能级领先。` },
        { heading: '双线比选与谈判策略',
          body: `${highestVacancy.name} 空置率达 ${vacancy(highestVacancy.vacancyRate)}，可作为同组谈判锚点，推动核心区首选让利免租与定制交付。` },
      ] : [{ heading: '核对议价空间', body: '空置率用于辅助判断议价空间，实际可租面积须逐楼核验。' }];
      return { ...page, axes: { xLow: '租金较高', xHigh: '租金较低', yLow: '空置率较低', yHigh: '空置率较高' },
        points: valid.map(row => ({ name: row.name, x: normalizeRent(row.effectiveRent!), y: row.vacancyRate! * 100 })),
        insights: matrixInsights,
        ...quarterlyPitchSource(valid.map(row => ({ ...row, provenance: 'simulated' as const })),
          plan.language, 'building', pitchCopy(plan.language, '租金指标为组内相对得分', 'Rent is shown as a relative score')) };
    }
    case 'location-schematic': {
      const page = createCommercialTemplate(kind, id, title);
      const transit = buildings.flatMap(item => excerptNote(item.name, item.metroSummary, 54)).slice(0, 3);
      const pins = location?.properties ?? [];
      const routes = location?.routes ?? [];
      const stations = routes.flatMap(route => route.points.filter(pt => pt.station).map(pt => ({ name: pt.station!, x: pt.x, y: pt.y })));
      const stationInsights = !transit.length && pins.length && plan.language !== 'en' ? [
        ...pins.slice(0, 2).map(pin => {
          const rowItem = buildings.find(b => b.name === pin.name);
          const nearest = stations.length
            ? [...stations].sort((a, b) => Math.hypot(a.x - pin.x, a.y - pin.y) - Math.hypot(b.x - pin.x, b.y - pin.y))[0]
            : undefined;
          return {
            heading: `${pin.name} · ${rowItem?.submarket ?? '候选区位'}`,
            body: nearest
              ? `邻近地铁「${nearest.name}」站，带看时同步核验出入口步行耗时及早晚高峰大堂梯控。`
              : '带看时核验轨道交通步行耗时、主入口落客动线及周边商务配套。',
          };
        }),
        { heading: '轨交网络与通勤核验',
          body: routes.length
            ? `覆盖 ${routes.slice(0, 3).map(route => route.name).join('、')}，建议按员工居住热力复核换乘便利度。`
            : '建议结合核心团队通勤热力，实地测算工作日早高峰到岗时间。' },
      ] : [];
      return { ...page, ...location, followCandidates: true,
        insights: transit.length ? transit : stationInsights.length ? stationInsights : page.insights };
    }
    case 'renewal-relocation': case 'mep-esg': case 'monograph-spread': {
      const page = createBidPage(kind, id, plan.language);
      if (page.kind === 'mep-esg' && buildings.length >= 2) {
        const selected = buildings.slice(0, 3);
        return { ...page, title, variant: draft.variant as typeof page.variant, buildings: selected.map(building => building.name),
          rows: page.rows.map(row => ({ ...row, values: selected.map(() => '—') })) };
      }
      if (page.kind === 'monograph-spread' && row) return {
        ...page, title: draft.manualTitle || draft.copySource === 'ai' ? title : row.name, positioning: row.submarket, variant: draft.variant as typeof page.variant,
        ...(draft.copySource === 'ai' ? {
          image: picture(row), detailLeft: undefined, detailRight: undefined, ...quarterlyPitchSource([row], plan.language, 'building'),
          facts: [
            { label: '楼宇名称', value: row.name }, { label: '楼宇等级', value: gradeName(row.grade) },
            { label: '季度总面积', value: measure(row.totalArea, '㎡') }, { label: '建成年份', value: row.completionYear?.toString() ?? pending },
          ],
        } : { image: picture(row) }),
      };
      return { ...page, title, variant: draft.variant } as PitchSlide;
    }
    case 'stacking-plan':
      return createCommercialTemplate(kind, id, title);
    case 'credentials-team':
      return createCommercialTemplate(kind, id, title);
    case 'closing-contact':
      return shellPage(draft, plan, index, false)!;
    case 'key-points':
      if (draft.businessTopic) {
        const notes = {
          terms: [
            ['免租与交付期分离', '书面约定毛坯/遗留装修移交标准、提前进场日与起租日，避免把装修工期挤占在正式计租期内。'],
            ['按全租期净支出还价', '同步锁定挂牌租金、物业费、免租期与年度递增，以 36 个月净有效总成本统一衡量业主让利幅度。'],
            ['主备选双线竞价筹码', '核心区首选落笔前，保持与高性价比备选楼宇同步出价，借空置率压力撬动额外免租或装修补贴。'],
            ['绿色认证与弹性条款', '将 ESG / LEED 绿建资质证明、连层/相邻扩租优先权及加班空调费率上限写入意向书核心条款。'],
          ],
          tenants: [
            ['金融与资管整合客群', '锁定同商圈高价楼宇面临续租压力的银行、券商与资管机构，以核心超甲性价比优势承接降本整合。【待填：金融目标名单】'],
            ['外资律所与专业服务', '主打核心区位门牌、独立接待动线与带精装快捷入驻条件，降低合伙人搬迁停工风险。【待填：专服目标名单】'],
            ['跨区东移科技总部', '借核心区租金窗口期切入望京/中关村/燕莎升级客群，以连续大面积整层组合打动扩张型总部。【待填：科技线索】'],
            ['租约临期倒排触达', '围绕未来 6–12 个月到期租约建立分层触达节奏，前置提供平面试排与全租期净支出对比方案。'],
          ],
          pricing: [
            ['守住账面挂牌价基准', '对照同季度竞品净有效租金分层核定高/中/低区挂牌价，避免单纯降面价引发存量租户连锁重签。【待业主核定：分区面价】'],
            ['以阶梯免租换取长租期', '针对整层及多层主力客户以阶梯免租期和装修期释放让利，同步写明起租日与物业费起算边界。【待业主核定：免租上限】'],
            ['定制交付与遗留装修溢价', '梳理现状精装及样板层配置，通过定制交付补贴缩短客户进场周期，替代直接价格战。'],
            ['逐单核算全期净有效回报', '将免租、递增与交付补贴统一折算为全租期净有效租金，建立清晰审批授权阶梯守住收益底线。'],
          ],
          channels: [
            ['全城头部经纪渠道动员', '同步覆盖五大行及核心本土经纪团队，周度更新楼层销控、精装实景与统一推介口径。【待业主核定：大面积佣金激励】'],
            ['直客大客户定向狙击', '依托高力租户到期数据库与跨区客户网络，一对一拜访目标行业决策人并输出专属对比测算。'],
            ['标准化现场带看与样板层', '打通落客、大堂、主力空置层及竞品对比答疑全流程，配发平面试排卡提升首看转复看率。'],
            ['错峰接待与 24 小时复盘', '为高敏感度客户提供独立预约与专属洽谈室保护交易隐私；看房后 24 小时内回传结构化反馈并纠偏。'],
          ],
          pipeline: [
            ['L1–L2 线索建库与初筛', '整合经纪报备与直客触达线索，48 小时内复核意向面积、预算与到期日并完成楼层初配。【待填：月度建库目标】'],
            ['L3 实地带看与顾虑拆解', '按客户反馈拆解价格、楼龄或交付卡点，迅速匹配样板层、平面试排或定制交付方案。【待填：月度带看配额】'],
            ['L4 复看报价与 LOI 推进', '协同业主审批通道快速响应书面还价，锁定免租期、递增与提前进场等关键商业条款。【待填：在谈 LOI 面积】'],
            ['L5 签约去化与周度复盘', '实时更新剩余楼层销控清单，按周复盘各渠道转化效率并动态调整推广资源倾斜。【待填：阶段去化目标】'],
          ],
          demand: [['续租', '将原址续租条件与同商圈净有效租金放在同一期比较。'], ['搬迁', '比较可选楼宇的交付条件，将搬迁与装修支出计入预算。']],
          supply: [['竞品', '比较同商圈租金变化与空置率，识别报价压力。'], ['去化', '回访未签约客户，区分租金、交付和面积分割的影响。']],
          outlook: [['租金', '连续比较同一商圈的季度净有效租金，判断报价调整是否持续。'], ['空置', '结合新增供应和净吸纳量，区分交付增加与租户退租的影响。'], ['决策', '对即将到期的租约，同时取得续租和搬迁报价。']],
        }[draft.businessTopic];
        const topicVariant = notes.length >= 4 ? 'structured-grid' : 'anchor-split';
        return { ...base, kind, variant: topicVariant, points: notes.map(([heading, body]) => ({ heading, body })) };
      }
      return { ...base, kind, variant: draft.variant as SlideOf<'key-points'>['variant'],
        points: draft.customTopic ? advised.points
          : plan.scenario === 'landlord-leasing' ? [
            { heading: '目标租户画像', body: insight('0') ?? '优先锁定同商圈扩租、整合及租约临期客群，聚焦专业服务、金融及科技总部需求。' },
            { heading: '差异化定价与条件', body: insight('1') ?? '对照同商圈竞品净有效租金，按楼层与面积分层设置免租期、递增和交付激励。' },
            { heading: '渠道协同与带看转化', body: insight('2') ?? '统一项目核心卖点与楼层销控口径，联动经纪渠道开展定向邀约与带看复盘。' },
          ] : [
            { heading: '需求摘要', body: leadPitchSentences(plan.clientSummary, 190) ?? purpose },
            { heading: '测算口径', body: `按 ${number.format(plan.assumptions.areaSqm)} ㎡及 ${plan.assumptions.termMonths} 个月比较。` },
            decision[1],
          ], ...(draft.customTopic && { sourceNote: advised.sourceNote }) };
    case 'chart-insight': {
      if (!isOfficialPitchChart(draft)) return failedPitchSlide(base, plan.language);
      const expected = resolveOutlineMarketMetric(draft);
      if (draft.marketView === 'cross-section' && market && expected) {
        const period = market.quarterLabel;
        const rows = market.series.filter(item => (item.metric ?? 'rent') === expected && item.categories.includes(period));
        if (rows.length < 2) return unavailable();
        const rent = expected === 'rent';
        const values = rows.map(item => Number((item.values[item.categories.indexOf(period)] * (rent ? 1 : 100)).toPrecision(15)));
        for (const { name } of rows) recordMarket?.({ name, metric: expected, periods: [period] });
        return { ...base, kind, variant: 'wide-chart', ...quarterlyPitchSource([market], plan.language, 'market', market.sourceNote),
          chart: { type: 'bar', categories: rows.map(item => item.name), unit: rent ? '净有效租金（元/㎡/月）' : '空置率（%）',
            series: [{ name: period, values }] },
          insights: [{ heading: period, body: plan.language === 'en'
            ? rows.map((item, i) => localizedTerm(item.name, 'en') + ' ' + values[i] + (rent ? '' : '%')).join(' · ') + (rent ? ' RMB/m²/mo' : '')
            : rows.map((item, i) => item.name + ' ' + values[i] + (rent ? ' 元/㎡/月' : '%')).join('，') }] };
      }
      const chart = marketChart(market, expected, draft.variant === 'kpi-band-chart', recordMarket, plan.language);
      if (!chart) return unavailable();
      const isVacancy = chart.chart.unit.includes('空置');
      const action = insight('action');
      const city = chart.chart.series.find(item => /^(?:全市|北京)$/.test(item.name)) ?? chart.chart.series[0];
      const currentValue = city.values.at(-1)!;
      const previousValue = city.values.at(-2);
      const marketFinding = plan.scenario === 'quarterly-brief' && previousValue != null
        ? plan.language === 'en'
          ? `${localizedTerm(city.name, 'en')} ${isVacancy ? 'vacancy' : 'effective rent'} ${currentValue === previousValue
            ? 'held at' : (currentValue < previousValue ? 'fell' : 'rose') + ' from ' + previousValue + (isVacancy ? '%' : '') + ' to'} ${currentValue}${isVacancy ? '%' : ' RMB/m²/mo'}.`
          : city.name + (isVacancy ? '空置率' : '净有效租金') + '从 ' + previousValue + (isVacancy ? '%' : ' 元/㎡/月')
          + (currentValue < previousValue ? ' 降至 ' : currentValue > previousValue ? ' 升至 ' : ' 持平于 ') + currentValue
          + (isVacancy ? '%' : ' 元/㎡/月') + '。' : undefined;
      const observation = plan.scenario === 'quarterly-brief' && action && !isVacancy
        ? pairedMarketObservation(market, chart.chart, plan.language, recordMarket) : undefined;
      const multiSeries = chart.chart.series;
      const firstVal = city.values[0];
      const unitSuffix = isVacancy ? '%' : ' 元/㎡/月';
      const siteTrendNotes = plan.scenario !== 'quarterly-brief' && plan.language !== 'en' && multiSeries.length >= 1 ? (() => {
        const list: { heading: string; body: string }[] = [];
        const qoqDelta = previousValue != null ? Number((currentValue - previousValue).toFixed(2)) : undefined;
        const qoqPct = previousValue != null && previousValue > 0 ? Number(((currentValue - previousValue) / previousValue * 100).toFixed(2)) : undefined;
        if (firstVal != null && multiSeries[0].values.length >= 2) {
          const spanDelta = Number((currentValue - firstVal).toFixed(2));
          const spanText = spanDelta < 0 ? `较期初回落 ${Math.abs(spanDelta)}${isVacancy ? '%' : ' 元'}`
            : spanDelta > 0 ? `较期初上涨 ${spanDelta}${isVacancy ? '%' : ' 元'}` : '整体持平';
          const rebound = !isVacancy && qoqDelta != null && qoqDelta > 0 && previousValue != null && previousValue < firstVal
            ? `环比回升 +${qoqPct}% 呈企稳信号`
            : isVacancy && qoqDelta != null && qoqDelta < 0 && previousValue != null && previousValue > firstVal
              ? `环比回落 ${Math.abs(qoqDelta)} pct`
              : undefined;
          list.push({
            heading: !isVacancy && rebound ? `${city.name}租金企稳信号` : `${city.name}最新行情`,
            body: `当期 ${number.format(currentValue)}${unitSuffix}，${spanText}${rebound ? `，${rebound}` : ''}。`,
          });
        }
        if (plan.scenario === 'landlord-leasing' && buildings[0]) {
          const subject = buildings[0];
          if (isVacancy && subject.vacancyRate != null) {
            const projVac = Number((subject.vacancyRate * 100).toFixed(2));
            const vacDiff = Number((projVac - currentValue).toFixed(2));
            list.push({
              heading: `${subject.name}空置对标`,
              body: `当期空置 ${projVac}%${vacDiff > 0 ? `，高于 ${city.name} ${vacDiff} pct，需大客户连层加速去化` : `，低于 ${city.name} ${Math.abs(vacDiff)} pct，出租稳健`}。`,
            });
          } else if (!isVacancy && subject.effectiveRent != null && currentValue > 0) {
            const rentDiffPct = Number(((subject.effectiveRent - currentValue) / currentValue * 100).toFixed(1));
            list.push({
              heading: `${subject.name}租金缓冲`,
              body: `当期 ${number.format(subject.effectiveRent)} 元/㎡/月，较 ${city.name}${rentDiffPct < 0 ? `低 ${Math.abs(rentDiffPct)}%，稳价性价比突出` : `高 ${rentDiffPct}%，需强化品质支撑`}。`,
            });
          }
        } else if (multiSeries.length >= 2) {
          const latestSorted = [...multiSeries].map(s => ({ name: s.name, val: s.values.at(-1)! })).sort((a, b) => a.val - b.val);
          const low = latestSorted[0], high = latestSorted.at(-1)!;
          if (high.val > low.val) {
            const diff = number.format(high.val - low.val);
            const pct = Math.round((high.val - low.val) / high.val * 100);
            list.push({
              heading: '主备选商圈价差',
              body: `${low.name}（${number.format(low.val)}${unitSuffix}）较 ${high.name} 低约 ${diff}${unitSuffix}${!isVacancy ? `（约 ${pct}%）` : ''}，具备明显成本缓冲。`,
            });
          }
        }
        return list;
      })() : [];
      const primaryInsight = {
        heading: plan.scenario === 'quarterly-brief' ? (action ? '成因待核' : isVacancy ? '空置率走势解读' : '租金走势解读')
          : plan.scenario === 'landlord-leasing'
            ? (isVacancy ? '去化节奏与竞争研判' : '稳价护盘与定价参照')
            : '谈判窗口判断',
        body: action ?? marketFinding ?? (plan.scenario === 'quarterly-brief'
          ? (isVacancy
            ? '关注各商圈空置率高低分化与去化节奏，把握高空置板块的免租议价弹性与业主稳租重点。'
            : '对照核心商圈净有效租金连续季度走势，校准租户预算区间与业主挂牌定价基准。')
          : plan.scenario === 'landlord-leasing'
            ? (isVacancy
              ? '结合所在商圈空置高位周期，前置锁定扩租及搬迁主力客群，通过分层产品打包抢占有限增量需求。'
              : '借商圈租金企稳窗口严守账面挂牌价，以分层免租与定制交付替代直接降价，保护资产估值。')
            : '把季度行情作为询价基准，逐楼核对挂牌让利、免租期及交付标准。'),
      };
      return { ...base, kind, variant: draft.variant as SlideOf<'chart-insight'>['variant'], ...chart,
        insights: [...(observation ? [{ heading: '同口径走势', body: observation }] : []),
          primaryInsight, ...siteTrendNotes].slice(0, 3) };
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
      if (marketKpis && market) for (const item of market.headlineMetrics.slice(0, 4)) {
        const use = pitchMarketHeadlineUse(market, item);
        if (use) recordMarket?.(use);
      }
      const buildingKpis = buildingId && row ? [
        { label: '净有效租金', value: row.effectiveRent != null ? number.format(row.effectiveRent) : pending, detail: row.effectiveRent != null ? '元/㎡/月' : undefined },
        { label: '空置率', value: vacancy(row.vacancyRate), detail: row.quarterLabel },
        { label: '季度总面积', value: row.totalArea != null ? number.format(row.totalArea) : pending, detail: row.totalArea != null ? '㎡' : undefined },
        { label: '所属商圈', value: row.submarket, detail: gradeName(row.grade) },
      ] : undefined;
      const conclusion = marketKpis ? purpose
        : plan.scenario === 'landlord-leasing' ? '结合项目租金与空置情况，制定挂牌区间与去化计划。'
        : buildingId && row ? decision[1].body : purpose;
      return { ...base, kind, variant: draft.variant as SlideOf<'kpi-showcase'>['variant'],
        metrics: marketKpis ?? buildingKpis ?? [
          { label: '测算面积', value: number.format(plan.assumptions.areaSqm), detail: '㎡' },
          { label: '测算租期', value: number.format(plan.assumptions.termMonths), detail: '个月' },
          { label: '本轮候选', value: number.format(buildings.length), detail: '栋' },
          ...(intent.move ? [{ label: '目标迁入', value: intent.move }] : []),
        ], conclusion,
        ...(marketKpis && market ? quarterlyPitchSource([market], plan.language, 'market', market.sourceNote)
          : buildingId && row ? quarterlyPitchSource([row], plan.language, 'building') : {}) };
    }
    case 'spotlight': {
      if (!row) return unavailable();
      const evidence = notesForBuilding(row, highlights).slice(0, 2);
      const photo = picture(row);
      return { ...base, kind, variant: !photo ? 'data-only' : draft.variant === 'data-only' ? 'photo-left' : draft.variant as SlideOf<'spotlight'>['variant'],
        buildingName: row.name, facts: [
          { label: '商圈', value: row.submarket }, { label: '楼宇等级', value: gradeName(row.grade) }, ...metricFacts(row),
          ...(row.metroSummary ? [{ label: '轨道通勤', value: row.metroSummary }]
            : row.completionYear ? [{ label: '建成年份', value: String(row.completionYear) }] : []),
        ].filter(fact => fact.value !== pending), highlights: [
          ...evidence.flatMap(item => excerptNote(short(item.title, 40), item.excerpt, 115)),
          ...(row.vacantArea != null && plan.commercialSources && plan.scenario === 'site-selection'
            ? [{ heading: pitchCopy(plan.language, '可租体量与连层核验', 'Quarter-end vacancy'),
              body: pitchCopy(plan.language, `季度空置面积 ${number.format(row.vacantArea)} ㎡（空置率 ${vacancy(row.vacancyRate)}），带看时优先确认整层或连续楼层组合及可提前进场日。`,
                `${number.format(row.vacantArea)} sq m vacant (${vacancy(row.vacancyRate)}). Confirm contiguous space and early-access dates with the landlord.`) },
            ...(row.effectiveRent != null && plan.language !== 'en' ? [{
              heading: '租金与商务条件',
              body: `当期净有效租金 ${number.format(row.effectiveRent)} 元/㎡/月${row.managementFee != null ? `，物业费 ${number.format(row.managementFee)} 元/㎡/月` : ''}，建议同步核验免租期与遗留装修折价。`,
            }] : []),
            { heading: pitchCopy(plan.language, '现场核验重点', 'Site check'),
              body: insight('action') ?? pitchCopy(plan.language, '实地核对早高峰电梯等候、访客动线、绿建 ESG 资质证明及交付机电参数。',
                'Verify peak-hour lift wait times, visitor flow, ESG certifications and MEP handover standards.') }]
            : plan.scenario === 'landlord-leasing' && row.vacantArea != null
              ? (() => {
                const subRent = market?.series.find(s => (s.metric ?? 'rent') === 'rent' && s.name === row.submarket)?.values.at(-1);
                const subVac = market?.series.find(s => s.metric === 'vacancy' && s.name === row.submarket)?.values.at(-1);
                const rentCompare = row.effectiveRent != null && subRent
                  ? `较 ${row.submarket} 均值（${number.format(subRent)} 元）${row.effectiveRent < subRent ? `低 ${Math.abs(Math.round((row.effectiveRent - subRent) / subRent * 1000) / 10)}%` : `高 ${Math.round((row.effectiveRent - subRent) / subRent * 1000) / 10}%`}`
                  : undefined;
                const vacCompare = row.vacancyRate != null && subVac != null
                  ? `空置率 ${vacancy(row.vacancyRate)}（${row.vacancyRate > subVac ? `高于商圈 +${Number(((row.vacancyRate - subVac) * 100).toFixed(1))} pct` : `低于商圈 ${Number(((subVac - row.vacancyRate) * 100).toFixed(1))} pct`}）`
                  : `空置率 ${vacancy(row.vacancyRate)}`;
                return [
                  { heading: '本季招商核心诊断', body: `当期空置体量约 ${number.format(row.vacantArea)} ㎡，${vacCompare}${rentCompare ? `；租金${rentCompare}，具备以性价比承接大面积升级客群的显著抓手` : ''}。` },
                  { heading: '定位与破局抓手', body: insight('action') ?? '避免单纯降面价竞争，建议优先梳理连续可租楼层，以「分层免租 + 定制交付/样板层」对冲周边新楼分流。' },
                  { heading: '待业主核定项', body: '【待业主核定：高/中/低区可租连层清单、标准层面积、遗留精装比例及样板层开放节点】' },
                ];
              })()
            : [{ heading: '现场核验', body: insight('action') ?? '确认连续可租面积、团队与访客动线，并核对可进场日期。' }]),
        ].slice(0, 3), image: photo, ...quarterlyPitchSource([evidence.length && row.provenance === 'official_locked'
          ? { ...row, provenance: 'unverified' } : row], plan.language, 'building', sourceNotes(evidence)) };
    }
    case 'comparison':
      return buildings.length >= 2 ? { ...base, kind, variant: draft.variant as SlideOf<'comparison'>['variant'], ...comparison(buildings, plan.language, plan.scenario, base.subtitle) }
        : unavailable();
    case 'property-gallery':
      return buildings.length >= 2 ? { ...base, kind, variant: draft.variant as SlideOf<'property-gallery'>['variant'],
        properties: buildings.map(item => ({
          name: item.name, image: picture(item), facts: [{ label: '商圈', value: item.submarket },
            { label: '楼宇等级', value: gradeName(item.grade) }, metricFacts(item)[0]],
        })), ...quarterlyPitchSource(buildings, plan.language, 'building') }
        : unavailable();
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
        return { ...base, kind, variant: 'weighted-bars',
          conclusion: draft.customTopic ? leadPitchSentences(advised.points.at(-1)?.body, 115) ?? purpose : purpose,
          matrix: { dimensions: [{ label: '相对租金得分', weight: 100 }],
            options: buildings.map(item => ({ name: item.name, scores: [Math.round(100 * lowest / item.effectiveRent!)] })) },
          ...quarterlyPitchSource([{ provenance: 'simulated' }], plan.language, 'building',
            pitchCopy(plan.language, '得分=组内最低净有效租金÷本楼净有效租金×100', 'Score = lowest effective rent ÷ property effective rent × 100')) };
      }
      return { ...base, kind, variant: 'three-pillar-verdict',
        conclusion: draft.id === 'decision' ? insight('inspect') ?? purpose : purpose,
        pillars: [...pillars, ...decision].slice(0, 3), sourceNote: draft.customTopic ? advised.sourceNote : undefined };
    }
    case 'cost-model': {
      const model = costSlide(buildings, plan);
      return model ? { ...base, kind, variant: draft.variant as SlideOf<'cost-model'>['variant'], ...model }
        : failedPitchSlide(draft, plan.language, 'cost');
    }
    case 'timeline': {
      const sixMonthWindow = /6\s*个月|六个月|半年/.test(plan.prompt);
      const milestones = plan.scenario === 'landlord-leasing' ? (sixMonthWindow ? [
          { period: '第 1 月', heading: '定位诊断与销控定稿', body: '核定楼层销控、三档挂牌定价与免租授权阶梯，上线推广资料包并启动样板层筹备。' },
          { period: '第 2 月', heading: '全城渠道爆发与直客建库', body: '举办头部经纪推介会，同步对金融/律所/科技重点到期名单发起定向拜访与首批带看。' },
          { period: '第 3 月', heading: '密集带看与首批意向落地', body: '推进整层/连层主力客户复看、平面试排与 RFP 报价，完成中期 KPI 复核。【待填：M3 意向面积】' },
          { period: '第 4–5 月', heading: '大客户锁单与条件优化', body: '由业主高层与高力董事联合攻坚大面积基石客户，结合竞品动态微调分层激励包。' },
          { period: '第 6 月', heading: '集中签约与阶段达标复盘', body: '锁定主力租约签署与交付排期，输出 6 个月去化总结及下阶段稳租计划。【待填：M6 目标出租率】' },
        ] : [
          { period: '第 1–2 周', heading: '项目定位与资料梳理', body: '锁定目标客群、核心卖点、楼层销控及统一对外报价口径。' },
          { period: '第 3–6 周', heading: '渠道启动与定向邀约', body: '联动重点经纪团队发布项目亮点，推进目标行业企业预约带看。' },
          { period: '持续推进', heading: '带看转化与签约去化', body: '按周复盘客户反馈与竞品动态，灵活调整条件促成意向签约。' },
        ]) : plan.scenario === 'quarterly-brief' ? [
          { period: '当季落地', heading: '校准租金与预算基准', body: '结合最新季度行情复核在谈项目的报价区间与议价空间。' },
          { period: '未来 1–2 季', heading: '把握续租与搬迁窗口', body: '提前启动租约到期评估，对比原址续约与升级搬迁综合成本。' },
          { period: '中长期跟踪', heading: '关注新增供应与商圈分化', body: '持续监测核心与新兴商圈空置变化，动态优化布局策略。' },
        ] : sixMonthWindow ? [
          { period: '第 1 月', heading: '首轮带看与空间复尺', body: '实地踏勘候选楼宇，核对连层效率、地铁步行耗时与绿建资质。' },
          { period: '第 2 月', heading: 'RFP 询价与商务比选', body: '向入围业主发出统一询价函，同步开启原址续租条件摸底。' },
          { period: '第 3 月', heading: '核心谈判与合同签约', body: '多轮压降净有效成本、锁定免租与交付标准，完成法务与总部审批。' },
          { period: '第 4–5 月', heading: '进场装修与机电报批', body: '启动平面深化、消防与机电施工，同步推进绿建与工位家具采购。' },
          { period: '第 6 月', heading: '联合验收与搬迁入驻', body: '完成空气质量检测、IT 弱电联调与分批搬迁，无缝衔接原租约到期。' },
        ] : [
          { period: '第 1–2 周', heading: '首轮带看与空间复尺', body: '核对可租连层单元、早晚高峰动线、硬件规格与交付范围。' },
          { period: '第 3–4 周', heading: '统一询价与方案比选', body: '向入围业主索取书面报价、免租方案及原址续租对标条件。' },
          { period: '第 5–8 周', heading: '商务谈判与合同签署', body: '聚焦全租期净有效成本、交付日期与违约条款，完成内部审批签约。' },
          { period: intent.move ?? '签约后', heading: '进场装修与搬迁切换', body: '倒排设计施工、消防验收、弱电联调与团队搬迁入驻节点。' },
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
      return { ...base, kind, variant: draft.variant as SlideOf<'freeform'>['variant'], sections: advised.points, sourceNote: advised.sourceNote,
        ...(draft.variant !== 'two-column-story' && { images: [scene('space')] }) };
  }
}

const shellKinds = new Set<SlideKind>(['cover', 'agenda', 'chapter-divider', 'closing-contact']);
const businessKinds = new Set<SlideKind>(['executive-summary', 'key-points', 'freeform', 'timeline', 'kpi-showcase', 'decision-matrix']);

function outlineAgenda(plan: PitchOutlinePlan) {
  const chapters = plan.slides.filter(item => item.kind === 'chapter-divider');
  const body = plan.slides.filter(item => !shellKinds.has(item.kind));
  const coverTitles = new Set([plan.title, ...plan.slides.filter(slide => slide.kind === 'cover').map(slide => slide.title)].map(pitchSectionKey));
  return distinctPitchSections((chapters.length >= 2 ? chapters : [...chapters, ...body]).map(item => item.title))
    .filter(title => !coverTitles.has(pitchSectionKey(title)));
}

function buildStructuredAgendaItems(plan: PitchOutlinePlan) {
  const titles = outlineAgenda(plan);
  const tr = (zh: string, en: string) => pitchCopy(plan.language, zh, en);
  if (titles.length <= 6) {
    return titles.map(title => ({
      title: short(title, 28),
      summary: visiblePitchCopy(plan.slides.find(item => pitchSectionKey(item.title) === pitchSectionKey(title))?.purpose),
    }));
  }
  // Group long decks (>6 body slides) into 4 coherent boardroom chapters so later execution slides are never truncated.
  const total = titles.length;
  const split1 = Math.max(2, Math.round(total * 0.28));
  const split2 = Math.max(split1 + 2, Math.round(total * 0.56));
  const split3 = Math.max(split2 + 1, Math.round(total * 0.78));
  const chunks = [
    titles.slice(0, split1),
    titles.slice(split1, split2),
    titles.slice(split2, split3),
    titles.slice(split3),
  ].filter(chunk => chunk.length > 0);
  const defaultChapters = plan.scenario === 'landlord-leasing'
    ? [
      [tr('项目诊断与主力客群定位', 'Property Diagnosis & Target Occupiers'), tr('定位核验、商圈差距测算与三类主力客群画像', 'Asset diagnosis, market gaps & occupier segments')],
      [tr('市场格局与核心竞品横向对标', 'Market Dynamics & Peer Benchmarks'), tr('空置压力、租金企稳拐点与同圈竞品价差对标', 'Vacancy, rent inflection & peer positioning')],
      [tr('分层定价、激励组合与渠道打法', 'Tiered Pricing, Incentives & Channels'), tr('稳面价分层激励、全城经纪动员与带看闭环', 'Tiered incentives, broker push & VIP tour SOP')],
      [tr('客户漏斗管控与 6 个月执行路线图', 'Pipeline Governance & Delivery Roadmap'), tr('五级周度漏斗考核与四条工作线并行甘特排期', '5-stage funnel KPIs & parallel 6-month Gantt')],
    ]
    : plan.scenario === 'site-selection'
      ? [
        [tr('选址需求对齐与市场窗口研判', 'Brief Alignment & Market Window'), tr('面积预算约束与北京核心商圈最新季度走势', 'Brief alignment & latest submarket trends')],
        [tr('候选楼宇短名单与空间横向比选', 'Shortlist & Building Comparison'), tr('硬件规格、通勤区位与四象限性价比矩阵', 'Specs, transit access & value positioning')],
        [tr('全周期净有效成本与财务模型', 'Total Occupancy Cost & Financial Model'), tr('统一口径对比三年净有效成本、免租与现金流', 'Standardized 3-year total occupancy cost model')],
        [tr('谈判策略、风控要点与推进排期', 'Negotiation Strategy & Action Roadmap'), tr('多楼竞价筹码、交付条款锁定与倒排入驻计划', 'Competitive leverage, lease terms & move-in plan')],
      ]
      : [
        [tr('核心背景与关键诊断', 'Context & Key Diagnosis'), tr('梳理核心命题、目标约束与关键诊断结论', 'Core objectives, constraints & diagnosis')],
        [tr('数据基准与横向对标', 'Data Benchmarks & Comparisons'), tr('量化市场指标、对标基准与关键差异识别', 'Market benchmarks & comparative analysis')],
        [tr('核心策略与方案拆解', 'Strategy & Structured Options'), tr('分层策略路径、风险边界与关键权衡取舍', 'Structured options, trade-offs & guardrails')],
        [tr('执行路线图与落地保障', 'Delivery Roadmap & Next Steps'), tr('阶段里程碑、协同分工与下一阶段行动清单', 'Phased milestones, governance & next actions')],
      ];
  return chunks.map((chunk, idx) => ({
    title: defaultChapters[idx]?.[0] ?? short(chunk[0], 24),
    summary: defaultChapters[idx]?.[1] ?? short(chunk[0], 24),
  }));
}

function outlineChapter(plan: PitchOutlinePlan, title: string, fallback: number) {
  const index = outlineAgenda(plan).findIndex(value => pitchSectionKey(value) === pitchSectionKey(title));
  return index >= 0 ? index + 1 : fallback;
}

function shellPage(draft: OutlineSlideDraft, plan: PitchOutlinePlan, chapter: number, sourced: boolean,
  recommendation?: string, internal = false): PitchSlide | undefined {
  const { id, title, kind, purpose, variant } = draft;
  const manual = draft.manualPurpose ? purpose : undefined;
  if (kind === 'closing-contact') {
    const officeClosingContacts = !internal && plan.scenario === 'site-selection' ? [
      { label: pitchCopy(plan.language, '下一步动作', 'Next step'),
        value: pitchCopy(plan.language, '确认首轮带看楼宇名单与时间窗口', 'Confirm first-round tour shortlist & schedule') },
      { label: pitchCopy(plan.language, '商务支持', 'Advisory scope'),
        value: pitchCopy(plan.language, '统一 RFP 询价、全周期测算与条款谈判', 'RFP management, cost modelling & lease negotiation') },
      { label: pitchCopy(plan.language, '服务团队', 'Advisory team'),
        value: pitchCopy(plan.language, '高力国际 · 北京办公楼服务部', 'Colliers · Beijing Office Services') },
    ] : !internal && plan.scenario === 'landlord-leasing' ? [
      { label: pitchCopy(plan.language, '第 1 周启动动作', 'Week-1 Kick-off'),
        value: pitchCopy(plan.language, '对齐楼层销控、三档定价阶梯与样板层筹备排期', 'Align floor stack, tiered pricing & show-suite schedule') },
      { label: pitchCopy(plan.language, '高力专属团队', 'Advisory Team'),
        value: pitchCopy(plan.language, '北京办公楼业主服务部 · 【待填：项目总负责人姓名/职务】', 'Colliers Beijing Landlord Rep · [TBD: Mandate Lead]') },
      { label: pitchCopy(plan.language, '后续对接确认', 'Next Review'),
        value: pitchCopy(plan.language, '【待填：业主资管对接人及下次深化评审日程】', '[TBD: Landlord contact & next review date]') },
    ] : [];
    const defaultOfficeMessage = !internal
      ? plan.scenario === 'quarterly-brief'
        ? pitchCopy(plan.language, '按同一租期比较续租和搬迁报价，把握窗口期。', 'Compare renewal and relocation offers over the same lease term.')
        : plan.scenario === 'landlord-leasing'
          ? pitchCopy(plan.language, '期待与贵司深化招商策略与首阶段推广排期。', 'We look forward to aligning the leasing launch schedule with your team.')
          : pitchCopy(plan.language, '建议本周锁定首轮带看日程，并同步启动候选楼宇书面询价。', 'Recommend confirming the tour schedule this week and issuing formal RFPs.')
      : undefined;
    return {
      id, title, kind, variant: variant as SlideOf<'closing-contact'>['variant'], contacts: officeClosingContacts,
      ...(sourced ? { message: manual ?? plan.intake?.answers.find(answer => answer.id === 'next-actions'
        && !pitchModelInstruction.test(answer.value) && (!internal || !officePitchContent.test(answer.value)))?.value
        ?? defaultOfficeMessage,
        ...(internal && { image: businessShellMedia(kind, plan.language) }) }
        : { message: defaultOfficeMessage ?? '欢迎与顾问团队联系', ...(!isColliersShellVariant(variant) && { image: pitchPhotos.closing }) }),
    };
  }
  if (!sourced) return;
  switch (kind) {
    case 'cover': {
      const landlordLead = !internal && plan.scenario === 'landlord-leasing' && plan.candidates[0];
      const coverTitle = landlordLead && !draft.manualTitle && !title.includes(landlordLead.name)
        ? `${landlordLead.name} · ${title}` : title;
      const coverMeta = landlordLead ? [
        { label: pitchCopy(plan.language, '项目', 'Property'), value: landlordLead.name },
        { label: pitchCopy(plan.language, '目标', 'Target'), value: plan.assumptions.areaSqm > 1000 ? measure(plan.assumptions.areaSqm, '㎡') : landlordLead.vacantArea != null ? measure(landlordLead.vacantArea, '㎡') : pitchCopy(plan.language, '【待填：面积】', '[TBD]') },
        ...(landlordLead.effectiveRent != null ? [{ label: pitchCopy(plan.language, '净有效租金', 'NER'), value: `${number.format(landlordLead.effectiveRent)} 元` }] : []),
        { label: pitchCopy(plan.language, '日期', 'Date'), value: plan.quarterLabel ?? pitchCopy(plan.language, '【待填：日期】', '[TBD]') },
      ] : undefined;
      return {
        id, title: coverTitle, kind, variant: variant as SlideOf<'cover'>['variant'],
        image: internal ? businessShellMedia(kind, plan.language) : !isColliersShellVariant(variant) ? colliersDefaultMedia('brand-rings') : colliersDefaultMedia(
          variant === 'colliers-midnight' ? 'cover-midnight' : variant === 'colliers-horizon' ? 'cover-horizon' : 'cover-editorial'),
        recommendation: manual ?? pitchOpeningSummary(recommendation ?? plan.clientSummary, 100)
          ?? leadPitchSentences(purpose, 100) ?? coverTitle,
        ...(plan.quarterLabel && !internal && { subtitle: plan.quarterLabel }),
        ...(coverMeta && { meta: coverMeta }),
      };
    }
    case 'agenda': {
      const items = buildStructuredAgendaItems(plan);
      if (items.length < 2) return failedPitchSlide(draft, plan.language);
      return { id, title, kind, variant: variant as SlideOf<'agenda'>['variant'], items, subtitle: manual,
        ...(internal && { image: businessShellMedia(kind, plan.language) }) };
    }
    case 'chapter-divider': {
      const next = plan.slides.slice(plan.slides.indexOf(draft) + 1);
      const end = next.findIndex(item => shellKinds.has(item.kind));
      const section = next.slice(0, end >= 0 ? end : undefined).slice(0, 3);
      const agenda = distinctPitchSections(section.map(item => item.title)).filter(item => pitchSectionKey(item) !== pitchSectionKey(title));
      const hasAgenda = plan.slides.some(item => item.kind === 'agenda');
      return { id, title: pitchSectionTitle(title), kind,
        variant: (internal && hasAgenda ? 'chapter-progress' : variant) as SlideOf<'chapter-divider'>['variant'],
        chapter: outlineChapter(plan, title, chapter),
        verdict: visiblePitchCopy(manual) ?? '—', agenda: agenda.length ? agenda : ['—'],
        ...(internal && !hasAgenda && { image: businessShellMedia(kind, plan.language) }) };
    }
  }
}

function authoredPage(draft: OutlineSlideDraft, writing: Awaited<ReturnType<typeof preparePitchPageWriting>>, plan: PitchOutlinePlan,
  buildings: PitchBuilding[], chapter: number, recommendation?: string, internal = false, recordMarket?: RecordPitchMarketUse,
  markAi?: (id: string) => void): PitchSlide {
  const market = writing.evidence.market;
  if (draft.kind === 'cover' && plan.scenario === 'quarterly-brief' && market && !recommendation && !draft.manualPurpose) {
    const trends = plan.slides.filter(slide => slide.kind === 'chart-insight' && /^(?:rent|vacancy)-trend$/.test(slide.id));
    const headlines = market.headlineMetrics.flatMap(item => {
      const use = pitchMarketHeadlineUse(market, item);
      return use && item.detail === market.quarterLabel && (!trends.length || trends.some(page => page.id === `${use.metric}-trend`))
        ? [{ item, use }] : [];
    }).slice(0, 2);
    if (headlines.length) recommendation = headlines.map(({ item, use }) => {
      recordMarket?.(use);
      const name = localizedTerm(use.name, plan.language, 'submarket');
      const label = use.metric === 'rent' ? pitchCopy(plan.language, '净有效租金', 'net effective rent') : pitchCopy(plan.language, '空置率', 'vacancy');
      return `${name} ${label} ${localizedTerm(item.value, plan.language, 'value')}`;
    }).join(' · ');
  }
  const structured = writing.structured.has(draft.id);
  return (structured ? writePitchPage(draft, writing, buildings, recordMarket, markAi) : undefined)
    ?? shellPage(draft, plan, chapter, true, recommendation, internal)
    ?? writePitchPage(draft, writing, buildings, recordMarket, markAi) ?? failedPitchSlide(draft, plan.language);
}

function authoredRecommendation(plan: PitchOutlinePlan, writing: Awaited<ReturnType<typeof preparePitchPageWriting>>) {
  const summary = plan.slides.find(slide => slide.kind === 'executive-summary');
  const page = summary && writePitchPage(summary, writing);
  if (page?.kind === 'executive-summary') return page.verdict;
  return writing.facts.find(fact => fact.field === 'decision')?.value
    ?? writing.facts.find(fact => fact.field === 'outcome' || fact.field === 'goal')?.value;
}

function nonOfficeDraft(draft: OutlineSlideDraft, plan: PitchOutlinePlan): OutlineSlideDraft {
  const page = { ...draft, aiEvidence: undefined, handoffEvidence: undefined, buildingId: undefined };
  if (shellKinds.has(page.kind) || businessKinds.has(page.kind) || isColliersBidKind(page.kind) || acceptsStructuredPage(page.kind) && page.kind !== 'cost-waterfall') return page;
  const title = pitchCopy(plan.language, '补充业务依据', 'Supporting business evidence');
  if (page.manualPurpose || page.manualTitle) return { ...page, kind: 'freeform', variant: 'two-column-story' };
  return { id: page.id, kind: 'freeform', variant: 'two-column-story', title, purpose: title, customTopic: page.customTopic };
}

function readyForGuidedOfficePage(draft: OutlineSlideDraft, plan: PitchOutlinePlan, buildings: PitchBuilding[], market?: PitchMarketSnapshot) {
  if (plan.commercialSources && (draft.businessTopic
    || draft.kind === 'timeline' && ['landlord-leasing', 'quarterly-brief'].includes(plan.scenario ?? '')
    || draft.kind === 'workstream-roadmap' && !draft.customTopic && !isNonOfficePitchScenario(plan.scenario)
    || draft.kind === 'executive-summary' && plan.scenario === 'quarterly-brief' && market?.headlineMetrics.length)) return true;
  if (plan.commercialSources && !isNonOfficePitchScenario(plan.scenario) && !draft.customTopic) {
    if (draft.kind === 'project-highlights') return buildings.length > 0 && (!draft.buildingId || buildings.some(row => row.id === draft.buildingId));
    if (draft.kind === 'market-overview') return Boolean(market?.series.length || market?.headlineMetrics.length);
    if (['scenario-options', 'layered-architecture', 'funnel-stages', 'process-flow', 'matrix-2x2', 'pros-cons-split', 'team-roster', 'value-proposition', 'case-study', 'fee-structure'].includes(draft.kind)) return true;
  }
  if (plan.commercialSources && plan.scenario === 'site-selection' && buildings.length && !draft.customTopic) {
    if (draft.kind === 'cost-model' || draft.kind === 'cost-waterfall') return hasConfirmedLeaseCostAssumptions(plan);
    if (draft.kind === 'timeline' || draft.kind === 'executive-summary') return true;
  }
  if (draft.copySource === 'ai') {
    if (draft.kind === 'credentials-team') return true;
    if (draft.kind === 'monograph-spread') return buildings.some(row => row.id === draft.buildingId && row.photoSrc);
    if (draft.kind === 'decision-matrix' && draft.variant === 'weighted-bars') {
      return buildings.length >= 2 && buildings.every(row => (row.effectiveRent ?? 0) > 0);
    }
    if (draft.kind === 'kpi-showcase') {
      return plan.scenario === 'quarterly-brief' && Boolean(market?.headlineMetrics.length)
        || buildings.some(row => row.id === draft.buildingId && (row.effectiveRent != null || row.vacancyRate != null || row.totalArea != null));
    }
    if (draft.kind === 'cost-model' || draft.kind === 'cost-waterfall') {
      const relevant = draft.kind === 'cost-waterfall' && draft.buildingId ? buildings.filter(row => row.id === draft.buildingId) : buildings;
      return hasConfirmedLeaseCostAssumptions(plan) && relevant.length > 0 && relevant.every(row => {
        const quote = leaseCostQuote(row, plan.briefMaterial?.quotes);
        return quote.quoteRentPerSqmDay != null && quote.managementFeePerSqmMonth != null;
      });
    }
  }
  switch (draft.kind) {
    case 'chart-insight': {
      if (!isOfficialPitchChart(draft)) return false;
      const expected = resolveOutlineMarketMetric(draft);
      return market?.series.some(series => !expected || (series.metric ?? 'rent') === expected) ?? false;
    }
    case 'comparison': case 'dual-showcase': case 'property-gallery': return buildings.length >= 2;
    case 'spotlight': return buildings.length > 0 && (!draft.buildingId || buildings.some(row => row.id === draft.buildingId));
    case 'monograph-spread': return buildings.length > 0 && (!draft.buildingId || buildings.some(row => row.id === draft.buildingId));
    case 'positioning-matrix': return buildings.some(row => row.effectiveRent != null && row.vacancyRate != null);
    case 'location-schematic': return buildings.some(row => row.lat !== undefined && row.lng !== undefined);
    default: return false;
  }
}

type GenerationOptions = PitchEngineOptions & {
  onProgress?: (event: PitchGenerationProgress) => void | Promise<void>;
  onPageRetry?: (id: string, code: PitchWriteFailureCode) => void;
  onPageFallback?: (id: string, code: PitchWriteFailureCode) => void;
  signal?: AbortSignal;
  onlySlideId?: string;
  excludeMediaUrls?: Iterable<string>;
  personalOnly?: boolean;
  writeVisualCompression?: PitchVisualCompressionWriter;
  splitVisualPage?: PitchVisualSplitWriter;
  allowVisualSplit?: boolean;
};

export async function generatePitchSlide(plan: PitchOutlinePlan, pageId: string, ports: PitchDataPort,
  options: Omit<GenerationOptions, 'onlySlideId' | 'allowVisualSplit'> = {}): Promise<PitchDeck> {
  const draft = plan.slides.find(page => page.id === pageId);
  if (!draft) throw new Error('PITCH_RETRY_UNAVAILABLE');
  try {
    const page = await generateDeckFromOutline(plan, ports, { ...options, onlySlideId: pageId, allowVisualSplit: false });
    if (page.slides.length !== 1 || page.slides[0].id !== pageId) throw new Error('PITCH_RETRY_UNAVAILABLE');
    return page;
  } catch (error) {
    // Do not swallow a client disconnect, source mismatch or permissions error.
    if (!options.signal?.aborted || options.signal.reason?.name !== 'TimeoutError') throw error;
    return pitchDeckSchema.parse({ title: plan.title, themeId: plan.themeId, tone: plan.tone, language: plan.language,
      scenario: plan.scenario, slides: [failedPitchSlide(draft, plan.language, 'timeout')] });
  }
}

export async function generateDeckFromOutline(plan: PitchOutlinePlan, ports: PitchDataPort, options: GenerationOptions = {}): Promise<PitchDeck> {
  const { signal, onProgress, onlySlideId, allowVisualSplit = true, writeVisualCompression, splitVisualPage } = options;
  signal?.throwIfAborted();
  const originalWrite = options.write;
  let attemptedBody = false;
  const writePage: PitchEngineOptions['write'] = originalWrite && (input => {
    signal?.throwIfAborted();
    attemptedBody ||= Boolean(input.batch);
    return originalWrite({ ...input, signal: signal && input.signal
      ? AbortSignal.any([signal, input.signal]) : signal ?? input.signal });
  });
  let delivery = Promise.resolve();
  const publish = (event: PitchGenerationProgress) => {
    signal?.throwIfAborted();
    if (!onProgress) return Promise.resolve();
    delivery = delivery.then(async () => {
      signal?.throwIfAborted();
      await onProgress(event);
    });
    return delivery;
  };
  const onStart = (slideId: string) => publish({ type: 'slide_writing', slideId });
  const onRetry = (slideId: string, reason: PitchWriteFailureCode) => {
    options.onPageRetry?.(slideId, reason);
    // Delivery remains ordered without making a retry wait for the SSE reader.
    void publish({ type: 'slide_retrying', slideId }).catch(() => undefined);
  };
  const outlineReady = async (plan: PitchOutlinePlan, slides: Pick<PitchSlide, 'id' | 'title'>[]) => {
    if (!onProgress) return;
    const { title, themeId, language, scenario } = plan;
    await publish({ type: 'evidence_ready' });
    await publish({ type: 'outline_ready', outline: { title, themeId, language, scenario,
      slides: slides.map(({ id, title }) => ({ id, title })) } });
  };
  const emitted = new Set<string>();
  const fallbackIds = new Set<string>();
  const reasons = new Map<string, PitchWriteFailureCode>();
  function resultPage(page: PitchSlide): PitchSlide {
    // Formatting and visual repair can replace a heading after data binding.
    // Recheck the final text for both streamed previews and the returned deck.
    if (page.provenance === 'official_locked') page = normalizePitchSlideSource(page, plan.language);
    if (page.generationStatus === 'failed') {
      fallbackIds.add(page.id);
      return page;
    }
    const reason = reasons.get(page.id);
    if (!reason) return page;
    const failure = failedPitchSlide(page, plan.language, reason === 'timeout' ? 'timeout'
      : reason === 'model_unavailable' ? 'model' : 'copy');
    // Preserve the user's source slide on a failed enrichment. The canvas still offers retry.
    return { ...page, generationStatus: 'failed', failureMessage: failure.failureMessage };
  }
  const markFallback = (page: Pick<PitchSlide, 'id' | 'kind' | 'locked'>, failure: PitchWriteFailureCode) => {
    if (!isPitchFallbackBody(page) || fallbackIds.has(page.id)) return;
    fallbackIds.add(page.id);
    reasons.set(page.id, failure);
    options.onPageFallback?.(page.id, failure);
  };
  const visualParents = new Map<string, string>();
  const visualIds = new Set(plan.slides.map(({ id }) => id));
  const healed = new Set<string>();
  const healGenerated = async (deck: PitchDeck, options: Pick<NonNullable<Parameters<typeof healPitchDeck>[1]>, 'eligible' | 'protectedPageIds' | 'ledger' | 'resolveLedger'> = {}) => {
    const originals = new Set(deck.slides.map(({ id }) => id));
    const eligible = new Set(deck.slides.filter(({ id }) => !healed.has(id) && (!options.eligible || options.eligible.has(id))).map(({ id }) => id));
    if (!eligible.size) return deck;
    const result = await healPitchDeck(deck, { ...options, eligible, reservedPageIds: visualIds, signal,
      allowSplit: !onlySlideId && allowVisualSplit, write: writeVisualCompression, split: splitVisualPage });
    let parent: string | undefined;
    for (const { id } of result.deck.slides) {
      healed.add(id);
      if (originals.has(id)) parent = id;
      else if (parent) {
        visualIds.add(id);
        visualParents.set(id, parent);
      }
    }
    return result.deck;
  };
  const sourceVisualParents = (aiPages: Set<string>) => {
    for (const [id, parent] of visualParents) if (aiPages.has(parent)) aiPages.add(id);
  };
  const slideReady = async (page: PitchSlide, index: number, total: number, generation: PitchDeck['generation']) => {
    if (!onProgress || emitted.has(page.id)) return;
    const slide = pitchDeckSchema.parse({ title: page.title, slides: [resultPage(page)] }).slides[0];
    emitted.add(page.id);
    // Existing slots keep their outline indexes while added pages carry the insertion anchor.
    const afterSlideId = visualParents.get(slide.id);
    await publish({ type: 'slide_ready', index, total, slideId: slide.id, slide, ...(afterSlideId && { afterSlideId }),
      source: generation?.pageSources?.[slide.id] ?? 'structured',
      fallback: generation?.fallbackPageIds?.includes(slide.id) ?? false });
  };
  const assets = options.personalOnly || isPublicationHandoff(plan.handoff) ? [] : loadMediaCatalog();
  const mediaTopics = new Map(plan.slides.map(draft => [draft.id, [draft.customTopic, draft.purpose].filter(Boolean).join(' ')]));
  const mediaOptions = async (authorizedUrls?: Iterable<string>, keepPageIds?: ReadonlySet<string>, reserved?: Iterable<string>) => ({
    assets: await assets, topics: mediaTopics, title: plan.title, authorizedUrls, keepPageIds,
    excludeUrls: [...options.excludeMediaUrls ?? [], ...reserved ?? []],
  });
  let navigationSections: ReadonlyMap<string, string> = new Map();
  const remainingPages = async (deck: PitchDeck, assigned = false) => {
    if (plan.documentMode !== 'faithful' && !onlySlideId) {
      if (!isNonOfficePitchScenario(plan.scenario)) deck = { ...deck, slides: distinctGeneratedOfficePages(deck.slides,
        new Set([...plan.slides.map(page => page.id), ...emitted])) };
      const scheduled = scheduleVisualAnchors(deck.slides, new Set(plan.slides.filter(page => page.locked).map(page => page.id)))
        .map((page, i) => page !== deck.slides[i] && auditPitchDeck({ ...deck, slides: [page] }).some(issue => issue.kind === 'text-overflow') ? deck.slides[i] : page);
      const keep = new Set(deck.slides.filter((page, i) => page === scheduled[i]).map(page => page.id));
      deck = { ...deck, slides: consultingNavigation(scheduled, deck.title, navigationSections) };
      if (assigned && keep.size !== scheduled.length) deck = assignDeckMedia(deck, await mediaOptions(undefined, keep));
    }
    if (!assigned) deck = assignDeckMedia(deck, await mediaOptions());
    deck = { ...deck, slides: deck.slides.map(resultPage) };
    if (onProgress) {
      for (const [index, page] of deck.slides.entries()) await slideReady(page, index, deck.slides.length, deck.generation);
    }
    signal?.throwIfAborted();
    if (!deck.generation || !attemptedBody && !fallbackIds.size && !deck.generation.fallbackPageIds?.length) return deck;
    const fallbackPageIds = deck.slides.filter(page => isPitchFallbackBody(page)
      && (fallbackIds.has(page.id) || deck.generation?.fallbackPageIds?.includes(page.id))).map(({ id }) => id);
    return { ...deck, generation: { ...deck.generation, fallbackPageIds, fallback: fallbackPageIds.length > 0 } };
  };
  ports = pitchSourcePorts(ports, plan.commercialSources);
  const confirmed = paginateCandidatePages(pitchOutlinePlanSchema.parse(plan));
  const cleaned = cleanPitchIntake(confirmed.intake, confirmed.prompt);
  const intakeProvided = Boolean(cleaned.intake?.answers.length || cleaned.intake?.materials.length);
  const guided = confirmed.authoring === 'guided';
  if (cleaned.privateMaterial || (!guided && confirmed.briefMaterial) || confirmed.briefMaterial?.review?.includes('private-boundary')) {
    confirmed.privateBrief = true;
  }
  const sourceBound = Boolean(confirmed.handoff || confirmed.projectId || confirmed.handoffFingerprint || confirmed.candidates.length
    || confirmed.slides.some(slide => slide.aiEvidence || slide.handoffEvidence));
  // Personal authoring keeps user documents private without granting enterprise replay.
  const personal = options.personalOnly === true;
  if (personal && (sourceBound || confirmed.commercialSources !== false || confirmed.retrievedEvidence?.length
    || confirmed.marketSnapshot || confirmed.knowledgeHighlights?.length || ports.readReferences)) throw new Error('QUERY_DENIED');
  if (isPublicationHandoff(confirmed.handoff)) {
    const reviewed = await ports.readHandoff?.(confirmed);
    assertHandoffReplay(confirmed, reviewed);
    const [draft] = confirmed.slides;
    const source = reviewed?.compactPages?.[0];
    if (!source || reviewed?.compactPages?.length !== 1 || !reviewed.compactFingerprint
      || confirmed.handoffFingerprint !== reviewed.compactFingerprint || confirmed.slides.length !== 1
      || !draft.handoffEvidence || draft.id !== source.id || onlySlideId && onlySlideId !== source.id)
      throw new Error('PITCH_HANDOFF_CHANGED');
    const { title, themeId, language, tone, handoffFingerprint } = confirmed;
    const page = normalizePitchSlideSource({ ...source, title: draft.title,
      ...(draft.manualPurpose && { subtitle: draft.purpose }) }, language);
    const slide = normalizePitchSlideSource(localizePitchContent(page, language), language);
    const deck = pitchDeckSchema.parse({ title, themeId, language, tone, scenario: 'quarterly-brief',
      modelWithheld: true, restrictedSource: true, handoffFingerprint, slides: [slide],
      generation: { engineMode: 'structured', targetPageCount: 1, pageSources: { [slide.id]: 'structured' } } });
    assertHandoffReplay(confirmed, reviewed, deck);
    options.captureSources?.({ buildingIds: [], topics: [] });
    await outlineReady(confirmed, [slide]);
    await slideReady(slide, 0, 1, deck.generation);
    signal?.throwIfAborted();
    return deck;
  }
  const scenario = resolvePitchScenario(`${confirmed.prompt}\n${pitchIntakeText(cleaned.intake)}`, confirmed.scenario, false, guided && !sourceBound);
  // Older quarterly drafts used this page ID with an explicitly selected market and period.
  if (scenario === 'quarterly-brief' && confirmed.marketRequest?.period) {
    confirmed.slides = confirmed.slides.map(draft => {
      if (draft.id !== 'trend' || draft.kind !== 'chart-insight' || draft.marketMetric || draft.copySource === 'ai') return draft;
      const marketMetric = resolveOutlineMarketMetric(draft);
      return marketMetric ? { ...draft, marketMetric } : draft;
    });
  }
  const internal = isNonOfficePitchScenario(scenario);
  if (internal) confirmed.scenario = scenario;
  const publicSource = [confirmed.prompt, pitchIntakeText(cleaned.intake)]
    .some(text => /[\p{L}\p{N}]/u.test(publicPitchModelText(text, !internal)));
  if (!publicSource) confirmed.modelWithheld = true;
  const directedDocument = scenario === 'general-business' && confirmed.documentMode === 'enrich' && Boolean(confirmed.directorProfile);
  if (isDocumentOutline(confirmed) && !directedDocument) {
    const prompt = cleanPitchText(confirmed.prompt);
    confirmed.intake = cleaned.intake;
    confirmed.prompt = prompt.text || 'Presentation';
    confirmed.language ??= documentLanguage(confirmed.prompt, markdownSource(confirmed.prompt, confirmed.intake?.materials));
    const privateBrief = Boolean(confirmed.privateBrief || cleaned.privateMaterial || prompt.privateMaterial);
    if (privateBrief) confirmed.privateBrief = true;
    const mergedSources = confirmed.documentMode !== 'faithful'
      ? reconcilePitchAttachments(confirmed.prompt, confirmed.intake?.materials ?? [], confirmed.language) : undefined;
    const document = buildDocumentPresentation(mergedSources?.notes.length ? {
      ...confirmed, prompt: mergedSources.prompt, intake: confirmed.intake && { ...confirmed.intake, materials: mergedSources.materials },
    } : confirmed);
    const source = new Map(document.slides.map(slide => [slide.id, slide]));
    const byTitle = new Map(document.slides.map(slide => [JSON.stringify([slide.kind, slide.title]), slide]));
    const claimed = new Set<string>();
    const safe = (value: string) => documentText(value, confirmed.language);
    const fallback = pitchCopy(confirmed.language, '演示文档', 'Presentation');
    const allowed = confirmed.slides.flatMap(draft => {
      if (draft.buildingId || draft.aiEvidence || draft.handoffEvidence) return [];
      const previous = source.get(draft.id);
      // Older outlines can use a positional identifier from a different pagination.
      const matching = !draft.manualTitle && draft.id.startsWith('markdown-') && previous?.title !== draft.title
        ? byTitle.get(JSON.stringify([draft.kind, draft.title])) : undefined;
      const id = matching?.id ?? draft.id;
      const requestedChart = draft.kind === 'chart-insight' && confirmed.documentMode !== 'faithful';
      if (claimed.has(id) || !(confirmed.documentMode === 'faithful' && previous) && !requestedChart && !isBusinessSlideKind(draft.kind) && !isConsultingDiagramKind(draft.kind)
        && source.get(id)?.kind !== draft.kind) return [];
      claimed.add(id);
      return [{ ...draft, id }];
    });
    const slides = allowed.map((draft): PitchSlide => {
      const original = source.get(draft.id);
      const requestedTitle = safe(draft.title) || original?.title || fallback;
      const title = draft.kind === 'chapter-divider' ? pitchSectionTitle(requestedTitle) : requestedTitle;
      const purpose = safe(draft.purpose);
      const base = { id: draft.id, title, ...(draft.locked && { locked: draft.locked }) };
      const overrides = draft.manualPurpose && purpose
        ? draft.kind === 'chapter-divider' ? { verdict: purpose } : { subtitle: purpose } : {};
      if (original && confirmed.documentMode === 'faithful') return { ...original, id: draft.id,
        ...(draft.locked && { locked: true }), ...(draft.manualTitle && { title }), ...overrides };
      if (original && original.kind === draft.kind) {
        return { ...original, ...base, ...overrides, variant: draft.variant } as PitchSlide;
      }
      if (original && isConsultingDiagramKind(draft.kind)) return { ...original, ...base, ...overrides };
      if (draft.kind === 'chart-insight' && confirmed.documentMode !== 'faithful') {
        const chart = original?.kind === 'comparison' ? documentComparisonChart({
          headers: [original.rowHeading ?? '项目', ...original.columns.map(column => column.label)],
          rows: original.options.map(option => [option.name, ...original.columns.map(column => option.values[column.key] ?? '')].map(String)),
        }) : undefined;
        return chart ? { ...base, kind: 'chart-insight', variant: draft.variant as SlideOf<'chart-insight'>['variant'],
          chart, insights: [{ heading: chart.series[0].name, body: purpose || requestedTitle }], speakerNotes: original?.speakerNotes } : original
          ? { ...original, ...base } : failedPitchSlide(draft, confirmed.language);
      }
      if (original && draft.kind === 'key-points' && original.kind === 'freeform')
        return { ...base, ...overrides, kind: 'key-points', variant: draft.variant,
          points: original.sections, speakerNotes: original.speakerNotes } as PitchSlide;
      if (original && draft.kind === 'freeform' && original.kind === 'key-points')
        return { ...base, ...overrides, kind: 'freeform', variant: draft.variant,
          sections: original.points.slice(0, 4), speakerNotes: original.speakerNotes } as PitchSlide;
      if (isBusinessSlideKind(draft.kind)) {
        return { ...createBusinessSlide(draft.kind, draft.id, confirmed.themeId, confirmed.language, title),
          ...overrides, variant: draft.variant, speakerNotes: original?.speakerNotes } as PitchSlide;
      }
      return createDocumentPage({ ...base, blocks: purpose ? [{ kind: 'text', text: purpose }] : [] }, confirmed.language);
    });
    const navigation = orderDocumentNavigation(distinctDocumentTimelines(slides.length ? slides : document.slides), document.sectionTitles);
    const ordered = onlySlideId || confirmed.documentMode === 'faithful' ? navigation
      : consultingNavigation(navigation, confirmed.title, document.sectionTitles);
    const pages = onlySlideId ? ordered.filter(page => page.id === onlySlideId) : ordered;
    if (!pages.length) throw new Error('PITCH_RETRY_UNAVAILABLE');
    await outlineReady(confirmed, pages);
    const write = confirmed.modelWithheld ? undefined : writePage;
    const manualTitles = new Set(allowed.filter(draft => draft.manualTitle).map(({ id }) => id));
    const locked = new Set(allowed.filter(draft => draft.locked || draft.manualTitle || draft.manualPurpose).map(({ id }) => id));
    const requestedDiagrams = new Map(allowed.flatMap(({ id, kind }) => isConsultingDiagramKind(kind) ? [[id, kind] as const] : []));
    const translations = onlySlideId
      ? new Map([...document.translationSources].filter(([id]) => id === onlySlideId)) : document.translationSources;
    const translated = document.translationSources.size > 0;
    const generationResult: { slides: PitchSlide[]; generation: NonNullable<PitchDeck['generation']>; failedPageIds?: string[] } =
      translated ? translations.size ? await translateDocumentPages(pages, translations, write, manualTitles)
        : { slides: pages, generation: { engineMode: 'structured' } }
        : await enrichPitchDocument(pages, document, confirmed, write, manualTitles, locked, requestedDiagrams, {
          signal, onStart, onRetry,
          onPage: async (original, batchPages, ai, failure) => {
            if (failure) markFallback(original, failure);
            if (!onProgress) return;
            for (const [offset, page] of batchPages.entries()) {
              if (offset > 0) visualParents.set(page.id, batchPages[0].id);
              await slideReady(page, pages.indexOf(original), pages.length, {
                engineMode: ai ? 'ai' : 'structured', pageSources: { [page.id]: ai ? 'ai' : 'structured' },
                fallbackPageIds: [...fallbackIds],
              });
            }
          },
        });
    let written = generationResult;
    if (onlySlideId && written.slides.length !== 1) {
      written = { slides: pages, generation: { engineMode: 'structured', fallback: true }, failedPageIds: [onlySlideId] };
    } else if (onlySlideId && written.slides[0].id !== onlySlideId) {
      const [slide] = written.slides;
      written = { ...written, slides: [{ ...slide, id: onlySlideId }], generation: {
        ...written.generation, pageSources: { [onlySlideId]: written.generation.pageSources?.[slide.id] ?? 'structured' },
      } };
    }
    const failed = confirmed.documentMode === 'faithful' ? [] : written.failedPageIds ?? (translated && written.generation.fallback
      ? pages.filter(page => isPitchFallbackBody(page) && translations.has(page.id) && written.generation.pageSources?.[page.id] !== 'ai'
        && !written.slides.some(slide => slide.id.startsWith(`${page.id}-`) && written.generation.pageSources?.[slide.id] === 'ai'))
        .map(page => page.id) : []);
    for (const page of pages) if (failed.includes(page.id) && !fallbackIds.has(page.id)) markFallback(page, 'model_unavailable');
    const documentStatus = { ...written.generation };
    delete documentStatus.fallback;
    const translatedCover = !confirmed.manualTitle && confirmed.language === 'en' && document.translationSources.has('document-cover')
      && written.generation.engineMode === 'ai' && written.slides.find(slide => slide.id === 'document-cover');
    const sections = new Map(document.sectionTitles);
    navigationSections = sections;
    const reorganized = written.slides.some(slide => slide.sourcePageIds && (slide.sourcePageIds.length > 1 || slide.id !== slide.sourcePageIds[0]));
    if (reorganized) {
      for (const slide of written.slides) {
        if (slide.sourcePageIds) sections.set(slide.id, slide.sourcePageIds.length > 1 ? slide.title
          : document.sectionTitles.get(slide.sourcePageIds[0]) ?? source.get(slide.sourcePageIds[0])?.title ?? slide.title);
      }
    }
    const documentDeck = pitchDeckSchema.parse({
      slides: reorganized ? orderDocumentNavigation(written.slides, sections) : written.slides, generation: documentStatus, title: (translatedCover ? translatedCover.title : safe(confirmed.title)) || fallback,
      themeId: confirmed.themeId, tone: confirmed.tone, language: confirmed.language,
      scenario, restrictedSource: personal ? undefined : true, privateBrief: personal || privateBrief ? true : undefined, modelWithheld: confirmed.modelWithheld,
    });
    // The faithful document renderer paginates timelines and keeps raw URL targets in notes.
    const originalFormatting = new Set(documentDeck.slides.flatMap(slide => source.has(slide.id) && !slide.locked && !slide.sourcePageIds
      && (slide.kind === 'timeline' || slide.kind === 'comparison') ? [slide.id] : []));
    const formatted = fitGeneratedPitchDeck(documentDeck, originalFormatting, { sourceFormattingOnly: true,
      allowPagination: !onlySlideId && allowVisualSplit });
    const documentIds = new Set(document.slides.map(({ id }) => id));
    const sourceFormattingIds = formatted.slides.flatMap(({ id }) => (confirmed.documentMode !== 'enrich' && documentIds.has(id))
      || /-cont(?:-2)*$/.test(id) ? [id] : []);
    const fitted = await healGenerated({ ...formatted, slides: balancePitchRhythm(formatted.slides) }, {
      protectedPageIds: new Set([...sourceFormattingIds, ...locked]),
      ledger: buildVerifiedFactLedger({ plan: confirmed, sourceText: document.source }),
    });
    const slidesWithNotes = withDocumentSpeakerNotes(fitted.slides, document.slides, document.sectionTitles, confirmed.language);
    const firstBody = slidesWithNotes.findIndex(slide => !shellKinds.has(slide.kind));
    if (mergedSources?.notes.length && firstBody >= 0) {
      const page = slidesWithNotes[firstBody];
      slidesWithNotes[firstBody] = { ...page, speakerNotes: [page.speakerNotes, ...mergedSources.notes].filter(Boolean).join('\n\n') };
    }
    const aiPages = new Set(Object.entries(fitted.generation?.pageSources ?? {}).flatMap(([id, source]) => source === 'ai' ? [id] : []));
    sourceVisualParents(aiPages);
    return remainingPages(withPageSources({ ...fitted, slides: slidesWithNotes }, aiPages,
      documentStatus, written.slides));
  }
  let privateFields = cleaned.privateMaterial;
  let redactedContact = cleaned.redactedContact;
  const safeText = (text: string) => {
    const safe = cleanPitchText(text);
    privateFields ||= safe.privateMaterial;
    redactedContact ||= safe.redactedContact;
    return safe.redactedContact || safe.privateMaterial ? safe.text : text;
  };
  const fallback = pitchCopy(confirmed.language, '商务汇报', 'Business update');
  confirmed.prompt = safeText(confirmed.prompt) || fallback;
  const presentationCopy = (text: string, otherwise = '') => {
    const safe = safeText(text);
    if (pitchModelInstruction.test(safe) || internal && !directedDocument && officePitchContent.test(safe)) return otherwise;
    return (confirmed.language === 'en' ? englishPitchCopy(safe) : safe) || otherwise;
  };
  confirmed.title = presentationCopy(confirmed.title, fallback);
  confirmed.clientSummary = presentationCopy(confirmed.clientSummary, fallback);
  confirmed.slides = confirmed.slides.map(slide => {
    const defaults = internal ? { title: fallback, purpose: fallback } : outlineCopy(slide.kind, confirmed.language, undefined, undefined, slide.id);
    return { ...slide, title: presentationCopy(slide.title, defaults.title), purpose: presentationCopy(slide.purpose, defaults.purpose),
      customTopic: slide.customTopic && presentationCopy(slide.customTopic) || undefined };
  });
  const privateBrief = Boolean(confirmed.privateBrief || privateFields);
  confirmed.intake = cleaned.intake;
  if (privateBrief && !internal) confirmed.clientSummary = publicPitchBrief(confirmed.clientSummary) || fallback;
  const writer = confirmed.modelWithheld ? undefined : writePage;
  const finish = (slides: PitchSlide[], restrictedSource: boolean, handoffFingerprint?: PitchOutlinePlan['handoffFingerprint']) => pitchDeckSchema.parse({
    title: normalizePitchSourceCopy(confirmed.title, undefined, confirmed.language), themeId: confirmed.themeId, tone: confirmed.tone, language: confirmed.language, scenario: confirmed.scenario,
    slides: slides.map(slide => normalizePitchSlideSource(slide, confirmed.language)), ...((personal || privateBrief) && { privateBrief: true }), modelWithheld: confirmed.modelWithheld, ...(restrictedSource && !personal && { restrictedSource: true }), handoffFingerprint,
  });
  if (internal) {
    const sources = directedDocument ? reconcilePitchAttachments(confirmed.prompt, cleaned.intake?.materials ?? [], confirmed.language) : undefined;
    const sections = sources ? directorSourceSections(directorDocuments(sources.prompt, sources.materials)) : [];
    const bySection = new Map(sections.map(section => [section.id, section]));
    const business = { ...confirmed, candidates: [], quarterLabel: undefined, marketSnapshot: undefined, marketRequest: undefined, knowledgeHighlights: undefined,
      briefMaterial: undefined, handoff: undefined, projectId: undefined, handoffFingerprint: undefined,
      slides: confirmed.slides.map(raw => {
        const draft = nonOfficeDraft(raw, confirmed);
        if (draft.locked || !['freeform', 'key-points'].includes(draft.kind) || draft.sectionIds?.length !== 1) return draft;
        const source = bySection.get(draft.sectionIds[0]);
        if (!source || confirmed.language === 'en' && /\p{Script=Han}/u.test(source.title + source.blocks.map(markdownBlockText).join(''))) return draft;
        const visual = editorialVisual(source.title, source.blocks);
        return visual ? { ...draft, kind: visual.kind, variant: visual.variant } : draft;
      }) };
    const factLedger = buildVerifiedFactLedger({ plan: business });
    const targets = business.slides.filter(draft => !onlySlideId || draft.id === onlySlideId);
    await outlineReady(business, targets);
    const [writing, insights] = await Promise.all([
      preparePitchPageWriting({ plan: business, buildings: [], highlights: [], write: onProgress || onlySlideId ? undefined : writer,
        readReferences: ports.readReferences, signal }),
      writer && !onlySlideId ? writeScenarioInsights(writer, scenario, business, [], factLedger) : undefined,
    ]);
    const summary = advisoryCopy(business.aiSummary, 90, { factLedger, language: business.language });
    const recommendation = insights?.copy.get('opening.summary') ?? (summary && !officePitchContent.test(summary) ? summary : undefined)
      ?? authoredRecommendation(business, writing);
    const aiPages = new Set<string>();
    let chapter = 0;
    const chapters = new Map(business.slides.map(draft => [draft.id, draft.kind === 'chapter-divider' ? ++chapter : chapter]));
    const render = (draft: OutlineSlideDraft, pageWriting: typeof writing) => {
      const claim = draft.locked ? undefined : claimForPage(draft, business, factLedger);
      const selected = draft.sectionIds?.flatMap(id => bySection.get(id) ?? []) ?? [];
      const selectedBlocks = selected.flatMap(section => section.blocks);
      const notes = selectedBlocks.map(markdownBlockText).join('\n\n');
      let page = authoredPage(draft, pageWriting, business, [], chapters.get(draft.id) ?? 0,
        draft.locked ? authoredRecommendation(business, pageWriting) : recommendation, true, undefined, id => aiPages.add(id));
      if (selectedBlocks.length && !pageWriting.structured.has(draft.id)) {
        const language = business.language ?? 'zh';
        const visuals = selected.flatMap(section => {
          const editorial = !draft.locked && editorialVisual(section.title, section.blocks);
          return editorial ? [editorial] : documentVisuals(section.title, section.blocks, language);
        });
        const matching = visuals.find(candidate => candidate.kind === draft.kind);
        const tables = selectedBlocks.filter(block => block.kind === 'table');
        const chart = draft.kind === 'chart-insight' && tables.length === 1 ? documentComparisonChart(tables[0]) : undefined;
        const chartPage: SlideOf<'chart-insight'> | undefined = chart ? { id: draft.id, title: draft.title, kind: 'chart-insight',
          variant: draft.variant as SlideOf<'chart-insight'>['variant'], chart,
          insights: [{ heading: chart.series[0].name, body: draft.purpose }] } : undefined;
        const fallback = matching ?? (!draft.locked && visuals.length === 1 ? visuals[0] : undefined) ?? chartPage ?? createDocumentPage({ id: draft.id, title: draft.title, blocks: selectedBlocks }, language);
        if (!draft.locked && visuals.includes(fallback)) page = { ...fallback, id: draft.id,
          title: draft.manualTitle ? draft.title : fallback.title };
        else if (fallback.kind === draft.kind) page = { ...fallback, id: draft.id, title: draft.title, variant: draft.variant } as PitchSlide;
        else if (draft.kind === 'freeform' || draft.kind === 'key-points') {
          const items = selectedBlocks.filter(block => block.kind !== 'table').slice(0, 4).map(block => pitchNoteCopy(markdownBlockText(block)));
          if (items.length) page = draft.kind === 'freeform'
            ? { id: draft.id, title: draft.title, kind: 'freeform', variant: draft.variant as SlideOf<'freeform'>['variant'], sections: items }
            : { id: draft.id, title: draft.title, kind: 'key-points', variant: draft.variant as SlideOf<'key-points'>['variant'], points: items };
        }
      }
      const conflictNotes = draft.id === business.slides.find(item => !shellKinds.has(item.kind))?.id ? sources?.notes : undefined;
      if (notes || conflictNotes?.length) page = { ...page, speakerNotes: [...new Set([page.speakerNotes, notes, ...conflictNotes ?? []].filter(Boolean))].join('\n\n') };
      if (draft.locked) return { ...page, title: draft.title, locked: true };
      if (draft.manualTitle && page.title !== draft.title) page = { ...page, title: draft.title };
      if (pageWriting.structured.has(draft.id) || pageWriting.chartFallbacks.has(draft.id) || pageWriting.failedPages.has(draft.id)) return page;
      const subtitle = !draft.manualPurpose && insights?.copy.get(`${draft.id}.subtitle`);
      if (draft.copySource === 'ai' || subtitle || claim || displayedCopy(page, insights?.copy.get('opening.summary'))
        || displayedCopy(page, summary)) aiPages.add(page.id);
      return withCoreClaim(subtitle ? { ...page, subtitle } : page, claim);
    };
    const streaming = Boolean((onProgress || onlySlideId) && writer);
    const assign = streaming ? createDeckMediaAssigner(await mediaOptions()) : undefined;
    const streamBusinessPages = async () => {
      const slots = new Map(targets.map(draft => [draft.id, Promise.withResolvers<typeof writing>()]));
      const renderedPages = targets.map(async (draft, index) => {
        const prepared = await slots.get(draft.id)!.promise;
        const rendered = render(draft, prepared);
        const page = assign ? assign(rendered, finish([rendered], true), index) : rendered;
        const failure = prepared.failureReasons.get(draft.id);
        if (failure) markFallback(page, failure);
        const localized = business.language === 'en' ? ensureEnglishPitchContent(page) : page;
        const repaired = await healGenerated(finish([localized], true), { ledger: factLedger });
        sourceVisualParents(aiPages);
        await slideReady(repaired.slides[0], index, targets.length,
          { engineMode: prepared.engineMode, pageSources: { [page.id]: aiPages.has(page.id) ? 'ai' : 'structured' },
            fallbackPageIds: [...fallbackIds] });
        return repaired.slides;
      });
      const prepare = preparePitchPageWriting({ plan: business, buildings: [], highlights: [], write: writer, signal, onlySlideId,
        allocationBase: writing, readReferences: ports.readReferences, onStart, onRetry, onPageReady: (draft, result) => slots.get(draft.id)?.resolve(result) })
        .then(result => { for (const slot of slots.values()) slot.resolve(result); })
        .catch(error => { for (const slot of slots.values()) slot.reject(error); throw error; });
      const [, pages] = await Promise.all([prepare, Promise.all(renderedPages)]);
      return pages.flat();
    };
    const pages = streaming ? await streamBusinessPages() : targets.map(draft => render(draft, writing));
    for (const page of pages) {
      const failure = writing.failureReasons.get(page.id);
      if (failure) markFallback(page, failure);
    }
    const generation = {
      engineMode: aiPages.size || insights?.copy.size || writing.engineMode === 'ai' ? 'ai' as const : 'structured' as const,
      ...((attemptedBody || fallbackIds.size > 0) && { fallback: fallbackIds.size > 0, fallbackPageIds: [...fallbackIds] }),
    } as const;
    const deck = finish(directedDocument ? balancePitchRhythm(pages) : pages, true);
    const localized = confirmed.language === 'en' && !streaming ? ensureEnglishPitchContent(deck) : deck;
    const illustrated = streaming ? localized : assignDeckMedia(localized, await mediaOptions());
    const fitted = await healGenerated(illustrated, { ledger: factLedger });
    sourceVisualParents(aiPages);
    return remainingPages(withPageSources(fitted, aiPages, generation, pages), true);
  }
  const intent = pitchIntent(confirmed.prompt, pitchIntakeText(confirmed.intake), confirmed.scenario, guided && !sourceBound);
  confirmed.scenario ??= intent.scenario;
  const ids = confirmed.candidates.map(item => item.id);
  const handoff = confirmed.handoff || confirmed.projectId ? await ports.readHandoff?.(confirmed) : undefined;
  assertHandoffReplay(confirmed, handoff);
  const rows = await readPitchCandidates(ports, ids, handoff?.period ?? confirmed.marketRequest?.period, handoff?.periods);
  const handoffPages = new Map([...handoff?.pages ?? [], ...handoff?.compactPages ?? []].map(page => [page.id, page]));
  const compactIds = new Set(confirmed.slides.filter(isCompactHandoffPage).map(page => page.id));
  const firstCompactId = compactIds.values().next().value;
  const omittedEvidenceNotes = firstCompactId && handoff?.compactPages?.filter(page => !compactIds.has(page.id)).flatMap(page => {
    if (page.kind === 'comparison') return [page.title, ...page.columns.map(column =>
      [column.label, ...page.options.map(option => `${option.name} ${option.values[column.key] ?? '—'}`)].join(' · '))];
    if (page.kind === 'chart-insight') return [page.title, ...page.chart.series.map(series =>
      [series.name, page.chart.unit, ...page.chart.categories.map((category, index) => `${category} ${series.values[index]}`)].join(' · '))];
    return [];
  }).join('\n');
  const current = new Map(rows.map(row => [row.id, row]));
  let buildings = ids.map(id => {
    const row = current.get(id) ?? current.get(id.toLowerCase());
    if (!row) throw new Error('PITCH_BUILDING_UNAVAILABLE');
    return { ...row, photoSrc: undefined as string | undefined, photoAlternatives: undefined as PitchMedia[] | undefined };
  });
  confirmed.slides = confirmed.slides.map(draft => draft.handoffEvidence || draft.aiEvidence || !isSingleBuildingOutlineKind(draft.kind) ? draft
    : { ...draft, buildingId: resolveOutlineBuildingId(draft, buildings) });
  const galleryDrafts = confirmed.slides.filter(draft => !draft.handoffEvidence && !draft.aiEvidence
    && (draft.kind === 'property-gallery' || draft.kind === 'dual-showcase'));
  const detailedIds = new Set(confirmed.slides.flatMap(draft => !draft.handoffEvidence && !draft.aiEvidence && draft.buildingId
    && (draft.kind === 'spotlight' || draft.kind === 'monograph-spread') ? [draft.buildingId] : []));
  const sharedPhotoIds = [...new Set([...detailedIds, ...galleryDrafts.flatMap(draft => {
    const groups = pageGroups(draft.kind, buildings);
    return (guided ? groups.slice(0, 1) : groups).flatMap(group => {
      if (group.length < 2) return [];
      return group.filter(row => !row.photoSrc || detailedIds.has(row.id) && !row.photoAlternatives?.length).map(row => row.id);
    });
  })])];
  const byBuilding = new Map<string, PitchMedia[]>();
  if (ports.readBuildingPhotos && sharedPhotoIds.length && (!onlySlideId || galleryDrafts.some(draft => draft.id === onlySlideId)
    || confirmed.slides.some(draft => draft.id === onlySlideId && draft.buildingId && detailedIds.has(draft.buildingId)))) {
    const photos = await ports.readBuildingPhotos(sharedPhotoIds).catch(error => {
      signal?.throwIfAborted();
      if (error instanceof Error && error.message === 'QUERY_DENIED') throw error;
      return [];
    });
    const allowed = new Set(sharedPhotoIds);
    for (const photo of photos) {
      if (!allowed.has(photo.buildingId) || !pitchDataImage.test(photo.dataUrl) || !isPlausiblePitchImage(photo.dataUrl)) continue;
      const list = byBuilding.get(photo.buildingId) ?? [];
      list.push({ src: photo.dataUrl, alt: photo.caption, buildingId: photo.buildingId });
      byBuilding.set(photo.buildingId, list);
    }
    buildings = buildings.map(row => {
      const [first, ...rest] = byBuilding.get(row.id) ?? [];
      if (!first) return row;
      return { ...row, photoSrc: row.photoSrc ?? first.src, photoAlternatives: row.photoSrc ? [first, ...rest] : rest };
    });
  }
  confirmed.slides = confirmed.slides.map(draft => {
    if (draft.kind !== 'monograph-spread' || !draft.buildingId || buildings.some(row => row.id === draft.buildingId && row.photoSrc)) return draft;
    return { ...draft, kind: 'spotlight', variant: 'data-only' };
  });
  const missingMatch = buildings.length === 0;
  const missingSubject = intent.single && missingMatch ? pitchSingleBuildingTarget(confirmed, intent.named) : undefined;
  const forSubject = (name: string) => missingSubject !== undefined && briefNameKey(name) === briefNameKey(missingSubject);
  const writingPlan = missingSubject ? {
    ...confirmed,
    intake: confirmed.intake && { ...confirmed.intake, materials: confirmed.intake.materials.filter(({ text }) => {
      const projects = extractBriefMaterial(text).quotes;
      return projects.length > 0 && projects.every(({ name }) => forSubject(name));
    }) },
    briefMaterial: confirmed.briefMaterial && {
      ...confirmed.briefMaterial, quotes: confirmed.briefMaterial.quotes.filter(({ name }) => forSubject(name)),
    },
  } : confirmed;
  const topics = confirmed.slides.flatMap(slide => slide.customTopic ?? []);
  const marketPeriod = confirmed.marketRequest?.period ?? handoff?.period;
  const marketTargets = confirmed.marketRequest?.submarkets ?? pitchMarketTargets(intent, buildings);
  const hasMarketAccessContext = !missingMatch || confirmed.scenario === 'quarterly-brief' || Boolean(handoff);
  const needsPageMarket = hasMarketAccessContext && confirmed.slides.some(slide =>
    isOfficialPitchChart(slide) || confirmed.scenario === 'quarterly-brief' && slide.kind === 'executive-summary' || slide.kind === 'market-overview' || !guided && (slide.kind === 'cost-model' || slide.kind === 'cost-waterfall'));
  const needsModelMarket = confirmed.engineMode === 'ai' && Boolean(confirmed.marketSnapshot) || hasMarketAccessContext && Boolean(writer);
  const readMarket = () => ports.getMarketTrends(marketTargets, ...(marketPeriod ? [marketPeriod] : []));
  const sourceReferences = confirmed.retrievedEvidence ?? [];
  if (sourceReferences.length && !ports.replayEvidence) throw new Error('PITCH_SOURCE_CHANGED');
  const [marketRead, rawHighlights, retrieval] = await Promise.all([
    needsPageMarket ? readMarket() : needsModelMarket ? readMarket().catch(() => undefined) : undefined,
    buildings.length && !ports.readEvidence && !confirmed.modelWithheld ? ports.searchBrochureHighlights(
      buildings.map(row => row.name), [...topics, confirmed.prompt].map(text => publicPitchModelText(text, true)).filter(Boolean).join('；'), buildings.map(row => row.id),
    ) : [],
    Promise.all(sourceReferences.map(async reference => ({ reference, facts: await ports.replayEvidence!(reference) }))),
  ]);
  const retrievedFacts = retrieval.flatMap(item => item.facts);
  const highlights = cleanPitchKnowledgeHighlights(rawHighlights);
  const market = matchesPitchMarketPeriod(marketRead, confirmed.marketRequest?.period);
  if (market) confirmed.marketSnapshot = { ...market, provenance: market.provenance ?? 'unverified' };
  if (guided || missingMatch) {
    const quarters = [...new Set(buildings.flatMap(row => row.quarterLabel ?? []))];
    confirmed.quarterLabel = confirmed.marketRequest ? market?.quarterLabel : market?.quarterLabel ?? (quarters.length === 1 ? quarters[0] : undefined);
  }
  const factLedger = buildVerifiedFactLedger({ plan: writingPlan, buildings, market, highlights, retrievedFacts });
  const boundary = { language: confirmed.language, propertyEvidence: confirmed.prompt, factLedger, requireCalculatedCost: true };
  const costPageLedgers = new Map(confirmed.slides.flatMap(draft => {
    const costBuildings = draft.kind === 'cost-waterfall' && draft.buildingId ? buildings.filter(row => row.id === draft.buildingId)
      : candidatesForPage(confirmed, draft, buildings);
    return costBuildings.length < buildings.length
      ? [[draft.id, buildVerifiedFactLedger({ plan: writingPlan, buildings: costBuildings, market, highlights })] as const] : [];
  }));
  const pageLedger = (draft: OutlineSlideDraft) => costPageLedgers.get(draft.id) ?? factLedger;
  const aiCopy = (value: string, otherwise: string, pageFacts = factLedger) =>
    advisoryCopy(value, 300, { ...boundary, factLedger: pageFacts }) ?? otherwise;
  if (confirmed.engineMode === 'ai') {
    if (!confirmed.manualTitle) confirmed.title = aiCopy(confirmed.title, outlineCopy('cover', confirmed.language).title);
    if (confirmed.aiSummary && confirmed.clientSummary.endsWith(`\n${confirmed.aiSummary}`)) {
      confirmed.clientSummary = confirmed.clientSummary.slice(0, -(confirmed.aiSummary.length + 1));
    }
    confirmed.aiSummary = advisoryCopy(confirmed.aiSummary, 90, boundary);
    confirmed.slides = confirmed.slides.map(draft => {
      if (draft.copySource !== 'ai' || draft.aiEvidence || draft.handoffEvidence) return draft;
      const defaults = outlineCopy(draft.kind, confirmed.language, undefined, undefined, draft.id);
      const facts = pageLedger(draft);
      return { ...draft, title: draft.manualTitle ? draft.title : aiCopy(draft.title, defaults.title, facts),
        purpose: draft.manualPurpose ? draft.purpose : aiCopy(draft.purpose, defaults.purpose, facts),
        customTopic: draft.manualTitle ? draft.customTopic : draft.customTopic && advisoryCopy(draft.customTopic, 300, { ...boundary, factLedger: facts }),
      };
    });
  }
  if (handoff?.summary) confirmed.aiSummary = pitchOpeningSummary(handoff.summary, 90) ?? confirmed.aiSummary;
  const clientWritingPlan = guided ? {
    ...writingPlan,
    slides: confirmed.slides,
    quarterLabel: confirmed.quarterLabel,
  } : writingPlan;
  const topicCache = new Map<string, ReturnType<PitchDataPort['readTopic']>>();
  const evidenceReads = Promise.all(confirmed.slides.map(async slide => {
    if (onlySlideId && slide.id !== onlySlideId) return;
    if (slide.aiEvidence) return ports.readAiReference(slide.aiEvidence);
    if (slide.kind === 'stacking-plan') return;
    const topic = outlineEvidenceTopic(slide);
    if (!topic || missingMatch) return;
    if (!topicCache.has(topic)) topicCache.set(topic, ports.readTopic(topic, ids));
    return topicCache.get(topic);
  }));
  const stackingReads = Promise.all(confirmed.slides.filter(slide => slide.kind === 'stacking-plan' && !slide.handoffEvidence && (!onlySlideId || slide.id === onlySlideId))
    .map(async slide => {
      const buildingId = slide.buildingId;
      return [slide.id, buildingId && ports.readStacking ? await ports.readStacking(buildingId, confirmed.language).catch(error => {
        if (error instanceof Error && error.message === 'QUERY_DENIED') return [];
        throw error;
      }) : []] as const;
    }));
  const targets = confirmed.slides.filter(draft => !onlySlideId || draft.id === onlySlideId);
  const needsWriting = guided || missingMatch || targets.some(slide => isColliersBidKind(slide.kind) || isConsultingDiagramKind(slide.kind)
    || slide.kind === 'chart-insight' && !isOfficialPitchChart(slide) || slide.kind === 'decision-matrix' && slide.variant === 'weighted-bars');
  const pageInput = { plan: clientWritingPlan, buildings, market, highlights, retrievedFacts, signal, readReferences: ports.readReferences };
  const progressive = Boolean(onProgress || onlySlideId);
  const prepare = async () => {
    const [evidencePages, stackedPages, location] = await Promise.all([evidenceReads, stackingReads,
      !missingMatch && targets.some(slide => slide.kind === 'location-schematic')
        ? pitchLocationFromCandidates(buildings, confirmed.language) : undefined]);
    await outlineReady(confirmed, targets);
    return { evidencePages, stackedPages, location };
  };
  const insightTargets = resolveScenarioInsightSlots(confirmed.scenario, targets, onlySlideId);
  const modelPromise = writer && (!onlySlideId || insightTargets.length > 0 || targets.some(slide => Boolean(slide.customTopic && !slide.handoffEvidence && !slide.aiEvidence && !outlineEvidenceTopic(slide))))
    ? writeScenarioInsights(writer, confirmed.scenario, confirmed, buildings, factLedger, onlySlideId) : undefined;
  const [{ evidencePages, stackedPages, location }, baseWriting, legacyModel] = await Promise.all([
    prepare(),
    needsWriting ? preparePitchPageWriting({ ...pageInput, write: progressive ? undefined : writer }) : undefined,
    progressive ? undefined : modelPromise,
  ]);
  const recommendation = confirmed.aiSummary ?? ((guided || missingMatch) && baseWriting ? authoredRecommendation(confirmed, baseWriting) : undefined)
    ?? (missingSubject ? localizedTerm(missingSubject, confirmed.language) : undefined);
  const stacking = new Map(stackedPages);
  const reservedIds = new Set(confirmed.slides.map(({ id }) => id));
  const missingEvidence = (draft: OutlineSlideDraft) => {
    if (isOutlineSourcePage(draft)) return;
    if (draft.kind === 'cost-model' || draft.kind === 'cost-waterfall') {
      const rows = draft.kind === 'cost-waterfall' && draft.buildingId ? buildings.filter(row => row.id === draft.buildingId)
        : candidatesForPage(confirmed, draft, buildings);
      if (!rows.length || rows.some(row => {
        const quote = leaseCostQuote(row, confirmed.briefMaterial?.quotes);
        return quote.managementFeePerSqmMonth == null || quote.quoteRentPerSqmDay == null;
      })) return 'cost' as const;
    }
    if (isSingleBuildingOutlineKind(draft.kind) && !buildings.some(row => row.id === draft.buildingId)) return 'building' as const;
    if (isOfficialPitchChart(draft) && (!market?.series.length
      || (draft.marketMetric || resolveOutlineMarketMetric(draft)) && !resolveOutlineMarketMetric(draft, market))) return 'market' as const;
  };
  let chapter = 0;
  let topicIndex = 0;
  const positions = new Map(confirmed.slides.map((draft, position) => {
    const pending = missingEvidence(draft);
    const useNavigation = !pending && !draft.handoffEvidence;
    return [draft.id, { position, pending, chapter: useNavigation && draft.kind === 'chapter-divider' ? ++chapter : chapter,
      suggestion: useNavigation && draft.customTopic && !draft.aiEvidence && !outlineEvidenceTopic(draft)
        ? topicIndex++ : undefined }];
  }));
  const authored = new Set<string>();
  const aiPages = new Set<string>();
  const fixed = new Set<string>();
  const nativeStackingPurpose = new Map<string, string>();
  const renderedTopics = new Set<'transactions' | 'floors'>();
  const marketUses: PitchMarketUse[] = [];
  const recordMarket: RecordPitchMarketUse = use => { marketUses.push(use); };
  type ScenarioInsights = Awaited<typeof modelPromise>;
  const recordAiMarket = (copy: string, model?: ScenarioInsights) => {
    const matched = model?.marketUsesByCopy.get(copy) ?? verifiedAdvisoryCopy(copy, 300, boundary)?.marketUses;
    matched?.forEach(recordMarket);
  };
  if (confirmed.engineMode === 'ai' && !confirmed.manualTitle) recordAiMarket(confirmed.title);
  const draftCopy = (draft: OutlineSlideDraft) => draft.copySource === 'ai' ? [
    ...(draft.manualTitle ? [] : [draft.title, draft.customTopic]),
    ...(draft.manualPurpose ? [] : [draft.purpose]),
  ] : [];
  const recordDisplayedAiCopy = (page: PitchSlide, values: readonly (string | undefined)[], model?: ScenarioInsights) => {
    for (const value of values) if (value && displayedCopy(page, value)) {
      aiPages.add(page.id);
      recordAiMarket(value, model);
    }
    return page;
  };
  const appliedCopy = (page: PitchSlide, draft: OutlineSlideDraft, model?: ScenarioInsights, suggestion?: string) => {
    const claim = claimForPage(draft, confirmed, pageLedger(draft));
    page = withCoreClaim(page, claim);
    const copy = [
      ...draftCopy(draft),
      confirmed.aiSummary, claim, suggestion, ...[...model?.copy ?? []].flatMap(([key, value]) => key.startsWith(`${draft.id}.`) ? [value] : []),
    ];
    if (draft.copySource === 'ai') aiPages.add(page.id);
    return recordDisplayedAiCopy(page, copy, model);
  };
  const usesAuthoredPage = (draft: OutlineSlideDraft) => {
    const officeReady = readyForGuidedOfficePage(draft, confirmed, candidatesForPage(confirmed, draft, buildings), market);
    return (isColliersBidKind(draft.kind) && !(confirmed.commercialSources && officeReady))
      || (guided || missingMatch) && !officeReady;
  };
  const render = (draft: OutlineSlideDraft, writing = baseWriting, insightInput = legacyModel) => {
    const model = draft.locked ? undefined : insightInput;
    const { position, chapter, suggestion: topic, pending } = positions.get(draft.id)!;
    const suggestion = topic === undefined ? undefined : model?.actions[topic];
    if (draft.id.startsWith(PITCH_EVIDENCE_PAGE_ID)) {
      const item = retrieval.find(({ reference }) => draft.id === pitchRetrievedEvidencePageId(reference));
      const page = item && pitchRetrievedEvidencePage(item.reference, item.facts, confirmed.language);
      if (!page) throw new Error('PITCH_SOURCE_CHANGED');
      fixed.add(draft.id);
      return [page];
    }
    if (draft.handoffEvidence) {
      const page = handoffPages.get(draft.id);
      if (!page) throw new Error('PITCH_HANDOFF_CHANGED');
      fixed.add(draft.id);
      return [{ ...page, title: draft.title, ...(draft.manualPurpose && { subtitle: draft.purpose }),
        ...(page.id === firstCompactId && omittedEvidenceNotes && { speakerNotes: omittedEvidenceNotes }) }];
    }
    const boundBuilding = isSingleBuildingOutlineKind(draft.kind) ? buildings.find(row => row.id === draft.buildingId) : undefined;
    if (pending) {
      return [recordDisplayedAiCopy(failedPitchSlide(draft, confirmed.language, pending === 'market' ? undefined : pending), draftCopy(draft))];
    }
    const source = evidencePages[position];
    const history = stacking.get(draft.id);
    if (history?.length) return history.map((page, index) => {
      let id = index === 0 ? draft.id : `${draft.id}-floors-${index + 1}`;
      if (index) {
        while (reservedIds.has(id)) id += '-';
        reservedIds.add(id);
      }
      fixed.add(id);
      if (draft.manualPurpose) nativeStackingPurpose.set(id, draft.purpose);
      const native = { ...page, id, title: draft.title, ...(draft.manualPurpose && { subtitle: draft.purpose }) };
      return recordDisplayedAiCopy(native, draftCopy(draft));
    });
    if (source) {
      fixed.add(draft.id);
      const topic = outlineEvidenceTopic(draft);
      if (topic && 'available' in source && source.available) renderedTopics.add(topic);
      const sections = source.sections.flatMap(section => {
        const heading = cleanPitchText(section.heading);
        const body = cleanPitchText(section.body, section.heading);
        return heading.privateMaterial || heading.redactedContact || !heading.text || !body.text || pitchModelInstruction.test(section.body)
          ? [] : [{ ...section, body: body.redactedContact || body.privateMaterial ? body.text : section.body }];
      });
      if (!sections.length) return [recordDisplayedAiCopy(failedPitchSlide(draft, confirmed.language), draftCopy(draft))];
      const referenced = { id: draft.id, title: draft.title, subtitle: draft.purpose, kind: 'freeform' as const,
        variant: draft.kind === 'freeform' ? draft.variant as SlideOf<'freeform'>['variant'] : 'two-column-story' as const,
        sections, sourceNote: presentationCopy(source.caption) || undefined };
      return [draft.aiEvidence ? referenced : recordDisplayedAiCopy(referenced, draftCopy(draft))];
    }
    if (writing?.structured.has(draft.id) || writing?.chartFallbacks.has(draft.id)) {
      const page = writePitchPage(draft, writing, boundBuilding ? [boundBuilding] : buildings, recordMarket, id => aiPages.add(id));
      const tooSparseTopic = Boolean(draft.businessTopic && page?.kind === 'key-points' && page.points.length < 2);
      if (page && !tooSparseTopic) {
        authored.add(draft.id);
        return [page];
      }
    }
    if (writing && usesAuthoredPage(draft)) {
      authored.add(draft.id);
      const page = authoredPage(draft, writing, confirmed, boundBuilding ? [boundBuilding] : buildings, chapter,
        draft.kind === 'cover' ? model?.copy.get(`${draft.id}.summary`) ?? recommendation : recommendation, false, recordMarket,
        id => aiPages.add(id));
      const subtitle = !draft.manualPurpose && model?.copy.get(`${draft.id}.subtitle`);
      return [writing.failedPages.has(draft.id) ? page : appliedCopy(subtitle ? { ...page, subtitle } : page, draft, model)];
    }
    if (draft.kind === 'comparison' || draft.kind === 'cost-model') {
      const group = candidatesForPage(confirmed, draft, buildings);
      return [appliedCopy(buildSlide(draft, confirmed, group, market, highlights, chapter, model?.copy, suggestion, location, recordMarket),
        draft, model, suggestion)];
    }
    if (guided) {
      const group = (draft.kind === 'spotlight' || draft.kind === 'monograph-spread') && boundBuilding ? [boundBuilding] : pageGroups(draft.kind, buildings)[0];
      const shown = draft.buildingId ? group.find(row => row.id === draft.buildingId) : group[0];
      const page = draft.kind === 'spotlight' && !shown?.photoSrc ? { ...draft, variant: 'data-only' }
        : draft.kind === 'monograph-spread' && !shown?.photoSrc ? { ...draft, kind: 'spotlight' as const, variant: 'data-only' }
        : (draft.kind === 'dual-showcase' || draft.kind === 'property-gallery') && group.some(row => !row.photoSrc)
          ? { ...draft, kind: 'comparison' as const, variant: 'matrix-table' } : draft;
      const built = buildSlide(page, confirmed, pageGroups(page.kind, group)[0], market, highlights, chapter, model?.copy, suggestion, location, recordMarket);
      return [appliedCopy(built, draft, model, suggestion)];
    }
    const groups = pageGroups(draft.kind, buildings);
    return groups.map((group, index) => {
      if (!index) return appliedCopy(buildSlide(draft, confirmed, group, market, highlights, chapter, model?.copy, suggestion, location, recordMarket), draft, model, suggestion);
      let id = `${draft.id}-${index + 1}`;
      while (reservedIds.has(id)) id += '-';
      reservedIds.add(id);
      const title = pitchCopy(confirmed.language, `${draft.title}（续）`, `${draft.title} — continued`);
      return appliedCopy(buildSlide({ ...draft, id, title }, confirmed, group, market, highlights, chapter, undefined, suggestion, undefined, recordMarket), draft, model, suggestion);
    });
  };
  const explain = (slide: PitchSlide) => !authored.has(slide.id) && (slide.kind === 'executive-summary' || slide.kind === 'cost-waterfall')
    ? { ...slide, speakerNotes: confirmed.tone ? pitchCopy(confirmed.language, pitchTones[confirmed.tone].zh, pitchTones[confirmed.tone].focus)
      : pitchCopy(confirmed.language, '用同一面积和租期比较业主报价。确认交付与施工进场。', 'Compare offers on matched area and lease term. Confirm handover and early access.') }
    : slide;
  const localizePage = (page: PitchSlide) => {
    if (page.id.startsWith(PITCH_EVIDENCE_PAGE_ID)) return page;
    const explained = explain(page);
    const localized = localizePitchDeck(finish([explained], false), confirmed.language).slides[0];
    const manualPurpose = nativeStackingPurpose.get(page.id);
    const assembled = authored.has(page.id) ? explained : manualPurpose ? { ...localized, subtitle: manualPurpose } : localized;
    return confirmed.language === 'en' && !handoffPages.has(page.id)
      ? ensureEnglishPitchContent(assembled, new Set(buildings.map(row => row.name))) : assembled;
  };
  const sourceMedia = [...handoffPages.values()].flatMap(pitchSlideImageUrls);
  const primaryPhotoPages = new Map<string, string>();
  for (const draft of targets) {
    if (draft.kind !== 'spotlight' && draft.kind !== 'monograph-spread') continue;
    const photo = buildings.find(row => row.id === draft.buildingId)?.photoSrc;
    if (photo && !primaryPhotoPages.has(photo)) primaryPhotoPages.set(photo, draft.id);
  }
  const authorizedAlternatives = new Map<string, readonly PitchMedia[]>();
  const seenPhotoSources = new Set<string>();
  for (const row of buildings) {
    if (!row.photoSrc) continue;
    if (seenPhotoSources.has(row.photoSrc)) authorizedAlternatives.delete(row.photoSrc);
    else if (row.photoAlternatives?.length) authorizedAlternatives.set(row.photoSrc, row.photoAlternatives);
    seenPhotoSources.add(row.photoSrc);
  }
  const authorizedUrls = buildings.flatMap(row => [
    ...(row.photoSrc ? [row.photoSrc] : []), ...(row.photoAlternatives ?? []).map(photo => photo.src),
  ]);
  const mediaContext = { ...await mediaOptions(authorizedUrls, fixed, sourceMedia), primaryPhotoPages, authorizedAlternatives };
  const assignOfficeMedia = createDeckMediaAssigner(mediaContext);
  const ledgersByPage = new Map(targets.map(draft => [draft.id, pageLedger(draft)]));
  const streamOfficePages = async () => {
    const written = targets.map(() => Promise.withResolvers<typeof baseWriting>());
    const insightSlots = resolveScenarioInsightSlots(confirmed.scenario ?? intent.scenario, targets, onlySlideId).map(([key]) => key);
    const streamed = targets.map(async (draft, index) => {
      const writing = await written[index].promise;
      const { position, pending, suggestion } = positions.get(draft.id)!;
      const authored = writing && usesAuthoredPage(draft);
      const usesCopy = authored
        ? draft.kind === 'cover' && insightSlots.includes(`${draft.id}.summary`)
          || !draft.manualPurpose && !writing.failedPages.has(draft.id) && insightSlots.includes(`${draft.id}.subtitle`)
        : suggestion !== undefined || insightSlots.some(key => key.startsWith(`${draft.id}.`));
      const usesInsights = usesCopy && !draft.handoffEvidence && !pending && !evidencePages[position] && !stacking.get(draft.id)?.length
        && !writing?.structured.has(draft.id) && !writing?.chartFallbacks.has(draft.id);
      const model = usesInsights ? await modelPromise : undefined;
      signal?.throwIfAborted();
      const pages = render(draft, writing, draft.locked ? undefined : model).map(page => draft.locked ? { ...page, title: draft.title, locked: true as const } : page);
      const mediaDeck = finish(pages, false);
      const illustrated = pages.map((page, offset) => assignOfficeMedia(page, mediaDeck, index + offset));
      const failure = writing?.failureReasons.get(draft.id);
      if (failure) pages.forEach(page => markFallback(page, failure));
      const prepared = await healGenerated(finish(illustrated.map(localizePage), false), { protectedPageIds: fixed, ledger: pageLedger(draft) });
      sourceVisualParents(aiPages);
      const page = prepared.slides[0];
      if (page && onProgress) {
        await slideReady(page, index, targets.length, { engineMode: 'structured',
          pageSources: { [page.id]: aiPages.has(page.id) ? 'ai' : 'structured' }, fallbackPageIds: [...fallbackIds] });
      }
      return prepared.slides;
    });
    const indexById = new Map(targets.map(({ id }, index) => [id, index]));
    const prepare = needsWriting && writer
      ? preparePitchPageWriting({ ...pageInput, write: writer, onlySlideId, allocationBase: baseWriting, onStart, onRetry,
        onPageReady: (draft, result) => {
          const index = indexById.get(draft.id);
          if (index !== undefined) written[index].resolve(result);
        } }) : Promise.resolve(baseWriting);
    const settled = prepare.then(result => { written.forEach(slot => slot.resolve(result)); })
      .catch(error => { written.forEach(slot => slot.reject(error)); throw error; });
    const [, pages] = await Promise.all([settled, Promise.all(streamed)]);
    return pages.flat();
  };
  const slides = progressive ? await streamOfficePages() : targets.flatMap(draft => render(draft).map(page => draft.locked ? { ...page, title: draft.title, locked: true as const } : page));
  const model = progressive ? await modelPromise : legacyModel;
  const explanatory = progressive ? slides : slides.map(explain);
  const restricted = retrieval.length > 0 || (privateBrief && guided) || intakeProvided || redactedContact || handoffPages.size > 0 || fixed.size > 0 || byBuilding.size > 0
    || confirmed.slides.some(page => page.aiEvidence || !missingMatch && outlineEvidenceTopic(page));
  const localized = localizePitchDeck(finish(explanatory, restricted, confirmed.handoffFingerprint), confirmed.language);
  for (const page of localized.slides) {
    const failure = baseWriting?.failureReasons.get(page.id);
    if (failure) markFallback(page, failure);
  }
  const usedModel = Boolean(aiPages.size || model?.copy.size || model?.actions.some(Boolean) || baseWriting?.engineMode === 'ai');
  const generation = {
    engineMode: usedModel ? 'ai' : 'structured',
    ...((attemptedBody || fallbackIds.size > 0) && { fallback: fallbackIds.size > 0, fallbackPageIds: [...fallbackIds] }),
  } as const;
  const assembled = { ...localized, ...(guided && { title: normalizePitchSourceCopy(confirmed.title, undefined, confirmed.language) }), slides: progressive ? slides : localized.slides.map((slide, index) => {
    const manualPurpose = nativeStackingPurpose.get(slide.id);
    return authored.has(slide.id) || slide.id.startsWith(PITCH_EVIDENCE_PAGE_ID) ? explanatory[index] : manualPurpose ? { ...slide, subtitle: manualPurpose } : slide;
  }) };
  const officialBuildingNames = new Set(buildings.map(row => row.name));
  const deck = confirmed.language === 'en' && !progressive ? { ...assembled, slides: assembled.slides.map(slide =>
    handoffPages.has(slide.id) || slide.id.startsWith(PITCH_EVIDENCE_PAGE_ID) ? slide : ensureEnglishPitchContent(slide, officialBuildingNames)) } : assembled;
  options.captureSources?.({ buildingIds: buildings.map(({ id }) => id), topics: [...renderedTopics], retrievedEvidence: sourceReferences,
    market: market ? pitchMarketSource([...new Set(marketUses.map(({ name }) => name))], marketUses, marketPeriod ?? market.quarterLabel) : undefined });
  const attributed = { ...deck, slides: deck.slides.map(slide => normalizePitchSlideSource(slide, deck.language)) };
  const illustrated = progressive ? attributed : assignDeckMedia(attributed, mediaContext);
  const fitted = await healGenerated(illustrated, { protectedPageIds: fixed, ledger: factLedger, resolveLedger: slide => ledgersByPage.get(slide.id) });
  sourceVisualParents(aiPages);
  return remainingPages(withPageSources(fitted, aiPages, generation, deck.slides), true);
}
