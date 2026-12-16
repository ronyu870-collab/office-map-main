import { loadMediaCatalog } from '@/src/lib/media-library/catalog';
import { configuredMediaPrefix } from '@/src/lib/media-library/urls';
import { pitchSlideImages } from './image-source';
import { assignDeckMedia, pitchMediaBlock } from './deck-media';
import { colliersDefaultMedia, createColliersBidSlide, isColliersBidKind } from '@/src/lib/presentation/colliers-brand';
import { createBusinessSlide, isBusinessPitchDeck, isBusinessSlideKind } from './business-slides';
import { publicPitchModelText } from './model-input';
import { plainPitchText } from './emphasis';
import { z } from 'zod';
import { groundedDocumentCopy, officePitchContent, pitchModelInstruction, refineSentenceCopy, refineTitleCopy, verifiedAdvisoryCopy } from './copy-guard';
import { cleanPitchText, isPitchContactHeader } from './intake';
import { planRequestSchema } from './outline-types';
import { withDocumentSpeakerNotes } from './document-speaker-notes';
import { buildDocumentPresentation } from './guided-outline';
import { enrichPitchDocument } from './document-enrich';
import { translateDocumentPages } from './page-writing';
import type { PitchWritingPort } from './planner';
import { pitchWriteFailure, type PitchWriteFailureCode } from './writing-batches';
import { createCommercialTemplate, isCommercialKind } from './commercial-templates';
import { ensureEnglishPitchContent, localizePitchContent } from './localized-copy';
import { inferPitchTone, pitchCopy, type PitchLanguage, type PitchTone } from './locale';
import { pitchDeckSchema, pitchSlideSchema, pitchVariants, type PitchDeck, type PitchSlide } from './types';
import { auditPitchDeck, fitGeneratedPitchDeck, hasPitchVisualRegression, healPitchDeck, preservesPitchFigures, splitPitchDeckPage,
  type PitchVisualCompressionWriter, type PitchVisualSplitWriter } from './visual-audit';
import { isNonOfficePitchScenario, pitchScenarioSchema, resolvePitchScenario, type PitchScenario } from './scenarios';
import { collectPitchGaps, isRefineSourcePage } from './refine-gaps';
import { MAX_REFINE_CONTEXT_TURNS, sanitizeRefineTurn } from './refine-history';
import { canRestructureRefineSlide, fillRefineGap, mergeRefineSlides, preservesRefineFunnel, readRefinePageActions, readRefinePageCount, requestedRefinePagePatches, refineLayoutIntent,
  resizeRefinePages, switchRefineLayout } from './refine-operations';
import { applyPitchDeckPatches, pitchRefinePatchPlanSchema, refinePatchEvidence, refinePatchFactLedger,
  type DeckPatch, type PitchRefinePatchContext } from './refine-patches';
import { compactCatalogForScenario } from './layout-catalog';
import { buildVerifiedFactLedger, compactFactLedger, type VerifiedFactLedger } from './fact-ledger';
import { deckEditGuideSchema, makeDeckEditGuide, runPitchRefineWorkers, type DeckEditGuide, type PitchRefineCoordinator } from './refine-coordinator';
import type { PitchRefineProgress } from './refine-stream';
import { applyDataPresentation, permitsDataPresentation, preservesRefineData, refinePresentationOptions, requestsDataPresentation } from './refine-data';
import { fetchRefineEvidence, refineEvidenceTopic, type RefineEvidenceReader, type RefineEvidenceSelection } from './refine-evidence';
import type { PitchEvidenceReference } from './evidence-contract';
import { isReadOnlyNotePage, notePageLedger } from './refine-notes-evidence';

const refineTurnSchema = z.object({
  instruction: z.string().trim().min(1).max(600),
  summary: z.string().trim().max(400),
  scope: z.enum(['slide', 'deck']).optional(),
  slideId: z.string().trim().min(1).max(256).optional(),
});
export type PitchRefineTurn = z.infer<typeof refineTurnSchema>;

export type PitchRefineAudience = 'cfo' | 'management' | 'owner';

export const refineRequestSchema = z.object({
  deck: pitchDeckSchema,
  documentSource: planRequestSchema.pick({ prompt: true, intake: true, pageCount: true, documentMode: true, modelWithheld: true }).optional(),
  activeSlideId: z.string().trim().min(1).max(120),
  scope: z.enum(['slide', 'deck']).default('slide'),
  instruction: z.string().trim().min(2).max(600),
  scenario: pitchScenarioSchema.optional(),
  history: z.array(refineTurnSchema).transform(history => history.slice(-MAX_REFINE_CONTEXT_TURNS)).optional(),
  gapPath: z.string().min(1).max(256).optional(),
  visualRepair: z.literal(true).optional(),
  block: z.strictObject({ path: z.string().min(1).max(180), action: z.enum(['concise', 'strengthen', 'relayout', 'replace-image']) }).optional(),
});

export type RefinePitchRequest = z.infer<typeof refineRequestSchema>;

export type PitchRefineWritingPort = (input: {
  instruction: string;
  scope: 'slide' | 'deck';
  slots: { path: string; text: string; maxLength: number; kind?: PitchSlide['kind'] }[];
  language?: PitchLanguage;
  tone?: PitchTone;
  scenario?: PitchScenario;
  audience?: PitchRefineAudience;
  history?: readonly PitchRefineTurn[];
  sourceAudience?: string;
  signal?: AbortSignal;
  patchContext?: PitchRefinePatchContext;
  editGuide?: DeckEditGuide;
  notesOnly?: true;
  noteEvidence?: string;
  noteFacts?: ReturnType<typeof compactFactLedger>;
  shortenField?: true;
  blockEvidence?: string;
  // Server-only callbacks. Never serialize identifiers or tracing details into the model brief.
  pageIds?: string[];
  onFailure?: (reason: PitchWriteFailureCode) => void;
}) => Promise<unknown>;

export interface RefinePitchResult {
  deck: PitchDeck;
  summary: string;
  changes: string[];
  mode: 'ai' | 'structured';
  focusSlideId?: string;
  affectedSlideIds?: string[];
  rejected?: boolean;
  appliedScope?: 'slide' | 'deck';
  patches?: DeckPatch[];
}

type EditCopy = (path: string, text: string, max: number) => string;

const isRefineContactLabel = (value: string) => plainPitchText(value).split(/[/／|｜]/).some(isPitchContactHeader);

function visitCopy(slide: PitchSlide, edit: EditCopy) {
  if (isRefineSourcePage(slide) || isRefineContactLabel(slide.title)) return;
  const notes = (key: string, items?: { heading: string; body: string }[], short = false, editable?: ReadonlySet<string>) => items?.forEach((item, index) => {
    if (isRefineContactLabel(item.heading) || editable && !editable.has(item.heading)) return;
    item.heading = edit(`${key}.${index}.heading`, item.heading, short ? 32 : 38);
    item.body = edit(`${key}.${index}.body`, item.body, short ? 100 : 132);
  });
  slide.title = edit('title', slide.title, 85);
  if (slide.subtitle || refinePresentationOptions(slide)) slide.subtitle = edit('subtitle', slide.subtitle ?? '', 110) || undefined;
  switch (slide.kind) {
    case 'process-flow': case 'funnel-stages': case 'matrix-2x2': case 'layered-architecture': case 'pros-cons-split':
      slide.diagram.nodes.forEach((node, index) => {
        if (isRefineContactLabel(node.heading)) return;
        const path = `diagram.nodes.${index}`;
        if (slide.kind !== 'funnel-stages' || !slide.diagram.measure) node.heading = edit(`${path}.heading`, node.heading, 38);
        node.body = edit(`${path}.body`, node.body, 132);
      });
      break;
    case 'cover': slide.recommendation = edit('recommendation', slide.recommendation, 160); break;
    case 'agenda':
      slide.items.forEach((item, index) => {
        if (isRefineContactLabel(item.title)) return;
        item.title = edit(`items.${index}.title`, item.title, 36);
        if (item.summary) item.summary = edit(`items.${index}.summary`, item.summary, 68);
      });
      break;
    case 'executive-summary':
      slide.verdict = edit('verdict', slide.verdict, 115);
      if (slide.barsHeading) slide.barsHeading = edit('barsHeading', slide.barsHeading, 38);
      notes('rationale', slide.rationale, true); notes('actions', slide.actions, true);
      break;
    case 'dual-showcase':
      slide.takeaway = edit('takeaway', slide.takeaway, 110);
      slide.properties.forEach((item, index) => {
        if (isRefineContactLabel(item.name)) return;
        item.tagline = edit(`properties.${index}.tagline`, item.tagline, 45);
        for (const key of ['note', 'strength', 'watchout'] as const) {
          if (item[key]) item[key] = edit(`properties.${index}.${key}`, item[key], 66);
        }
      });
      break;
    case 'cost-waterfall': notes('actions', slide.actions, true); break;
    case 'positioning-matrix': case 'location-schematic': notes('insights', slide.insights, true); break;
    case 'stacking-plan':
      if (slide.delivery && !isRefineContactLabel(slide.delivery.label)) slide.delivery.value = edit('delivery.value', slide.delivery.value, 55);
      break;
    case 'credentials-team':
      notes('method', slide.method, true);
      slide.team.forEach((member, index) => {
        if (isRefineContactLabel(member.role)) return;
        member.experience = edit(`team.${index}.experience`, member.experience, 65);
      });
      if (slide.commitment && !isRefineContactLabel(slide.commitment.label)) slide.commitment.value = edit('commitment.value', slide.commitment.value, 65);
      break;
    case 'closing-contact':
      if (slide.message) slide.message = edit('message', slide.message, 100);
      break;
    case 'key-points': notes('points', slide.points); break;
    case 'chart-insight': notes('insights', slide.insights); break;
    case 'spotlight':
      notes('highlights', slide.highlights);
      break;
    case 'freeform':
      notes('sections', slide.sections, false);
      break;
    case 'timeline': notes('milestones', slide.milestones); break;
    case 'chapter-divider':
      slide.verdict = edit('verdict', slide.verdict, 80);
      slide.agenda = slide.agenda.map((item, index) => edit(`agenda.${index}`, item, 36));
      break;
    case 'kpi-showcase': case 'decision-matrix':
      slide.conclusion = edit('conclusion', slide.conclusion, 115);
      if (slide.kind === 'decision-matrix') notes('pillars', slide.pillars);
      break;
    case 'scenario-options':
      slide.scenarios.forEach((sc, index) => {
        if (isRefineContactLabel(sc.name)) return;
        sc.headline = edit(`scenarios.${index}.headline`, sc.headline, 48);
        sc.benefits = sc.benefits.map((b, bi) => edit(`scenarios.${index}.benefits.${bi}`, b, 46));
        sc.considerations = sc.considerations.map((c, ci) => edit(`scenarios.${index}.considerations.${ci}`, c, 46));
      });
      break;
    case 'case-study':
      slide.challenge = edit('challenge', slide.challenge, 110);
      slide.strategy = edit('strategy', slide.strategy, 110);
      slide.outcome = edit('outcome', slide.outcome, 110);
      break;
    case 'fee-structure':
      if (slide.basis) slide.basis = edit('basis', slide.basis, 88);
      if (slide.totalValue) slide.totalValue = edit('totalValue', slide.totalValue, 68);
      notes('commitments', slide.commitments, true);
      break;
    case 'workstream-roadmap':
      if (slide.checkpoint && !isRefineContactLabel(slide.checkpoint.label)) slide.checkpoint.value = edit('checkpoint.value', slide.checkpoint.value, 64);
      break;
    case 'market-overview':
      slide.takeaway = edit('takeaway', slide.takeaway, 88);
      slide.trends.forEach((item, index) => {
        if (isRefineContactLabel(item.trend)) return;
        item.trend = edit(`trends.${index}.trend`, item.trend, 48);
        item.impact = edit(`trends.${index}.impact`, item.impact, 84);
      });
      break;
    case 'project-highlights':
      slide.positioning = edit('positioning', slide.positioning, 64);
      slide.highlights.forEach((item, index) => {
        if (isRefineContactLabel(item.heading)) return;
        item.heading = edit(`highlights.${index}.heading`, item.heading, 36);
        item.body = edit(`highlights.${index}.body`, item.body, 78);
      });
      break;
    case 'team-roster':
      if (slide.governanceNote) slide.governanceNote = edit('governanceNote', slide.governanceNote, 84);
      if (slide.supportNote) slide.supportNote = edit('supportNote', slide.supportNote, 84);
      break;
    case 'value-proposition':
      slide.clientContext = edit('clientContext', slide.clientContext, 96);
      slide.commitment = edit('commitment', slide.commitment, 88);
      slide.demands.forEach((d, index) => {
        if (isRefineContactLabel(d.need)) return;
        d.need = edit(`demands.${index}.need`, d.need, 64);
        d.response = edit(`demands.${index}.response`, d.response, 74);
      });
      break;
    case 'comparison': case 'property-gallery': case 'cost-model': break;
  }
}

function collectEditableSlots(slide: PitchSlide) {
  const slots: Parameters<PitchRefineWritingPort>[0]['slots'] = [];
  visitCopy(structuredClone(slide), (path, text, maxLength) => {
    slots.push({ path, text, maxLength, kind: slide.kind });
    return text;
  });
  return slots;
}

function refineTitleFacts(slide: PitchSlide) {
  switch (slide.kind) {
    case 'spotlight':
      return { names: [slide.buildingName], facts: slide.facts.map(({ label, value }) => `${slide.buildingName} ${label}：${value}`) };
    case 'comparison':
      return { names: slide.options.map(({ name }) => name), facts: slide.options.flatMap(({ name, values }) => slide.columns
        .filter(column => !column.commentary && values[column.key] !== undefined)
        .map(column => `${name} ${column.label}：${values[column.key]}`)) };
    case 'property-gallery': case 'dual-showcase':
      return { names: slide.properties.map(({ name }) => name), facts: slide.properties.flatMap(({ name, facts }) =>
        facts.map(({ label, value }) => `${name} ${label}：${value}`)) };
    case 'location-schematic':
      return { names: slide.properties.map(({ name }) => name), facts: slide.commutes.map(({ label, value }) => `${label}：${value}`) };
    default:
      return { names: [], facts: [] };
  }
}

function applySlotUpdates(slide: PitchSlide, updates: Record<string, unknown>,
  boundary: Parameters<typeof refineSentenceCopy>[4], prefix = '', evidence?: string) {
  let count = 0;
  let rejected = false;
  const next = structuredClone(slide);
  visitCopy(next, (path, original, max) => {
    const key = prefix + path;
    const raw = Object.hasOwn(updates, key) ? updates[key] : undefined;
    const value = refineSentenceCopy(raw, original, max, evidence, boundary);
    if (value === undefined) {
      if (raw !== undefined && !(typeof raw === 'string' && raw.trim() === original.trim())) rejected = true;
      return original;
    }
    count++;
    return value;
  });
  return { slide: count ? next : slide, count, rejected };
}

const namedTemplates = [
  ['agenda', /目录|议程|agenda|contents/i, '方案目录', 'Agenda'],
  ['scenario-options', /三情景|情景策略|续租.*搬迁.*情景|scenario|options/i, '三情景战略比选', 'Three-scenario strategy'],
  ['case-study', /案例|业绩|履历|case study|track record/i, '同类标杆业绩案例', 'Selected case study'],
  ['fee-structure', /收费|报价方案|佣金|激励|proposed fee|fee structure/i, '服务收费与激励方案', 'Proposed fee structure'],
  ['workstream-roadmap', /跨条线|并行.*路线|工作流.*甘特|workstream|integrated timeline/i, '跨条线协同路线图', 'Integrated workstream roadmap'],
  ['market-overview', /市场概览|市场洞察|商圈快照|写字楼市场|market overview|market snapshot/i, '市场概览与洞察', 'Office market overview'],
  ['project-highlights', /项目亮点|楼宇亮点|核心亮点|资产亮点|project highlight|property highlight/i, '项目与楼宇亮点', 'Project highlights'],
  ['team-roster', /专属团队|团队介绍|服务团队|项目团队|team roster|project team|meet our team/i, '专属服务团队', 'Dedicated project team'],
  ['value-proposition', /项目理解|高力优势|核心优势|需求理解|value proposition|colliers difference|project understanding/i, '项目理解与高力优势', 'Project understanding & Colliers advantage'],
  ['cost-waterfall', /瀑布|waterfall/i, '谈判成本桥接', 'Negotiation cost bridge'],
  ['positioning-matrix', /四象限|定位矩阵|positioning matrix|quadrant/i, '候选楼宇定位', 'Shortlist positioning'],
  ['location-schematic', /区位(?:交通|示意)|交通示意|transit schematic|location map/i, '区位与通勤核验', 'Location and commute checks'],
  ['stacking-plan', /叠楼|楼层销控|stacking plan|floor availability/i, '楼层面积与交付', 'Floor availability and handover'],
  ['credentials-team', /顾问团队|方法论|advisory team|credentials/i, '顾问团队与服务安排', 'Team and scope of services'],
  ['closing-contact', /封底|联系方式|closing|contact page/i, '联系项目顾问', 'Contact your advisor'],
  ['executive-summary', /执行摘要|executive summary/i, '决策与推进建议', 'Decision and next steps'],
  ['dual-showcase', /楼宇对标|双楼|楼宇画册|building comparison|building showcase/i, '候选楼宇对比', 'Building comparison'],
] as const;

function commercialInsert(topic: string, deck: PitchDeck, id: string): PitchSlide | undefined {
  const template = namedTemplates.find(([, pattern]) => pattern.test(topic));
  if (!template) return;
  const [kind, , zh, en] = template;
  const title = pitchCopy(deck.language, zh, en);
  if (isCommercialKind(kind)) return { ...localizePitchContent(createCommercialTemplate(kind, id, zh), deck.language), title };
  if (isColliersBidKind(kind)) return createColliersBidSlide(kind, id, deck.language);
  const existing = deck.slides.find(slide => slide.kind === kind);
  if (existing) return { ...structuredClone(existing), id, title };
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  if (kind === 'agenda') return {
    id, title, kind, variant: 'colliers-agenda',
    subtitle: deck.title, activeIndex: 0, image: colliersDefaultMedia('agenda'),
    items: [
      { title: tr('项目理解与核心诉求', 'Project Understanding'), summary: tr('对齐面积配置、预算与核心决策条件', 'Align space, budget and decision priorities') },
      { title: tr('市场洞察与议价窗口', 'Market Insights'), summary: tr('核心商圈租金走势、空置与供给窗口', 'Submarket rent, vacancy and supply window') },
      { title: tr('候选楼宇与空间比选', 'Shortlist Evaluation'), summary: tr('短名单硬件标准、通勤与交付核验', 'Specs, commute access and handover review') },
      { title: tr('租赁成本与推进计划', 'Cost & Next Steps'), summary: tr('统一口径全周期测算与落地里程碑', 'Total occupancy cost and execution timeline') },
    ],
  };

}

function compactText(text: string, max: number): string {
  const cleaned = text.replace(/（[^）]{12,}）/g, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= max) return cleaned;
  const firstSentence = cleaned.split(/[。；]/)[0]?.trim();
  if (firstSentence && firstSentence.length >= 8 && firstSentence.length <= max) return `${firstSentence}。`;
  return cleaned.slice(0, max - 1).trimEnd() + '…';
}

const followUp = /刚才|上一轮|上次|照前|按前|照旧|同样|继续|再来|same|as before|previous|keep going/i;
const shorten = /精简|精炼|压缩|太长|简短|简洁|缩写|短一点|短一些|shorten|condense|concise/i;
const rewrite = /重写|深挖|改写|改稿|撰写|rewrite|rework|redraft/i;
const sharedAudience = /^(?:整套|全稿|请)?(?:换成|改成|改为)?\s*(?:给|面向)\s*(?:CFO|财务总监|财务负责人|管理层|董事会|老板|高管|业主|资管)(?:\s*看(?:的(?:语气|口吻)?)?|\s*改(?:口吻|语气|写))?\s*$/i;
const sharedEnglishAudience = /^(?:(?:rewrite|adapt|edit)(?: the (?:deck|copy))?\s+)?(?:for|to) (?:the )?(?:CFO|management|leadership|owner|board(?: of directors)?)$/i;
const sharedConciseness = /^(?:请\s*)?(?:再)?(?:短一些|短一点|简短(?:一些|一点)?|精[简炼](?:一些|一点|正文)?|简洁(?:一些|一点)?|shorten(?: it)?|(?:make it )?(?:more concise|shorter))$/i;

function refineAudience(instruction: string): PitchRefineAudience | undefined {
  if (/\bCFO\b|财务总监|财务负责人|chief financial officer/i.test(instruction)) return 'cfo';
  if (/管理层|董事会|老板|高管|senior management|leadership|executives?|board of directors/i.test(instruction)) return 'management';
  if (/业主|资管|landlords?|asset managers?|\bowners?\b/i.test(instruction)) return 'owner';
}

function reusableRefinePreference(instruction: string) {
  return instruction.split(/[，,。；;.!?\n]/).map(part => part.trim())
    .find(part => sharedAudience.test(part) || sharedEnglishAudience.test(part) || sharedConciseness.test(part));
}

function askRefineWriter<T extends { signal?: AbortSignal }>(provider: (input: T) => Promise<unknown>, input: T) {
  const signal = input.signal;
  signal?.throwIfAborted();
  return new Promise<unknown>((resolve, reject) => {
    const abort = () => reject(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => {
      signal?.throwIfAborted();
      return provider(input);
    }).then(resolve, () => {
      if (signal?.aborted) abort();
      else resolve(undefined);
    }).finally(() => signal?.removeEventListener('abort', abort));
  });
}

function addDetailFromNotes(slide: PitchSlide, language?: PitchLanguage): PitchSlide {
  if (slide.kind !== 'freeform' && slide.kind !== 'key-points' || !slide.speakerNotes) return slide;
  const current = slide.kind === 'freeform' ? slide.sections : slide.points;
  if (current.length >= 4) return slide;
  const normalized = (value: string) => value.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '');
  const visible = normalized([slide.subtitle, ...current.map(item => item.heading + item.body)].join(' '));
  const lines = cleanPitchText(slide.speakerNotes).text.match(/[^。！？\n]+[。！？]?/g) ?? [];
  const detail = lines.map(line => line.trim()).find(line => line.length >= 24 && line.length <= 105
    && !pitchModelInstruction.test(line) && !isRefineContactLabel(line) && !visible.includes(normalized(line)));
  if (!detail) return slide;
  const item = { heading: pitchCopy(language, '原稿细节', 'Source detail'), body: detail };
  return slide.kind === 'freeform' ? { ...slide, sections: [...current, { ...item, heading: '—' }] }
    : { ...slide, points: [...current, item] };
}

export async function refinePitchDeck(
  input: RefinePitchRequest,
  options: { localMediaOnly?: boolean; write?: PitchRefineWritingPort; documentWrite?: PitchWritingPort; signal?: AbortSignal;
    writeVisualCompression?: PitchVisualCompressionWriter; splitVisualPage?: PitchVisualSplitWriter;
    replaceImage?: (slide: PitchSlide, path: string) => Promise<PitchSlide | undefined>;
    loadFactLedger?: (input?: { noteSlides: readonly PitchSlide[] }) => Promise<VerifiedFactLedger | undefined>; coordinate?: PitchRefineCoordinator;
    fetchEvidence?: RefineEvidenceReader; selectEvidence?: RefineEvidenceSelection;
    captureEvidence?: (reference: PitchEvidenceReference) => void;
    onBatchPlan?: (ids: string[]) => void;
    onBatchStart?: (ids: string[]) => void;
    onPageFailure?: (id: string, reason: string) => void;
    onPageRetry?: (id: string, reason: string) => void;
    onProgress?: (event: PitchRefineProgress) => void | Promise<void> } = {},
): Promise<RefinePitchResult> {
  const { signal } = options;
  signal?.throwIfAborted();
  const { deck, activeSlideId, instruction: rawInstruction, scope: requestedScope, scenario: requestedScenario,
    history: submittedHistory = [], gapPath, documentSource, block, visualRepair } = refineRequestSchema.parse(input);
  const cleaned = cleanPitchText(rawInstruction);
  const instruction = cleaned.text;
  const explicitSlide = /(?:这|这一|当前|本)页|\b(?:this|current) slide\b/i.test(instruction);
  const explicitDeck = /整体|整套|整稿|全稿|全套|整个方案|\b(?:whole|entire) (?:deck|presentation)\b/i.test(instruction);
  const addressedPages = new Set([...instruction.matchAll(/第\s*(\d+)\s*页|\b(?:page|slide)\s+(\d+)\b/gi)]
    .map(match => Number(match[1] ?? match[2])));
  const scope = gapPath || explicitSlide ? 'slide' : explicitDeck || addressedPages.size > 1 ? 'deck' : requestedScope;
  const activeIndex = deck.slides.findIndex(slide => slide.id === activeSlideId);
  const active = deck.slides[activeIndex];
  const tr = (zh: string, en: string) => pitchCopy(deck.language, zh, en);
  if (!active) return { deck, summary: tr('指定页面不存在。', 'The specified slide does not exist.'),
    changes: [], affectedSlideIds: [], mode: 'structured', rejected: true };
  const inferred = resolvePitchScenario(deck.title);
  const expansion = /内容太少|信息太少|内容(?:有点)?少|太简(?:略|单)|再详细|更详细|详细(?:点|一些|些)|扩写|充实|展开(?:讲|写|说明)|\b(?:expand|elaborate|more detail|too (?:brief|short|thin))\b/i.test(instruction);
  const preserveCount = /(?:保持|保留|不改|不变更)(?:原有|当前)?(?:的)?(?:总)?页数|页数(?:保持)?不变|\b(?:keep|preserve) (?:the )?(?:current |same )?(?:page|slide) count/i.test(instruction);
  const documentDeck = Boolean(documentSource && (deck.scenario === 'general-business' || requestedScenario === 'general-business'));
  const recoveryTarget = documentSource?.pageCount ?? Math.max(deck.slides.length, 8);
  const scenario = deck.scenario ?? requestedScenario ?? (isBusinessPitchDeck(deck)
    ? (isNonOfficePitchScenario(inferred) ? inferred : 'executive-report') : /租赁|选址|写字楼|市场|招商/.test(deck.title) ? inferred : 'site-selection');
  const nonOffice = isNonOfficePitchScenario(scenario);
  let modelFallback = false;
  const withFallback = (current: PitchDeck) => modelFallback
    ? { ...current, generation: { engineMode: current.generation?.engineMode ?? 'structured' as const, ...current.generation, fallback: true as const } }
    : current;
  const reject = (summary: string): RefinePitchResult => ({
    deck, summary, changes: [], affectedSlideIds: [], mode: 'structured', focusSlideId: active.id, rejected: true,
  });
  if (scope === 'slide' && active.locked) return reject(tr('本页已锁定，解锁后可调整。', 'Unlock this slide to edit it.'));
  const finish = async (proposed: PitchDeck, summary: string, focusSlideId = active.id,
    mode: RefinePitchResult['mode'] = 'structured', appliedScope = scope, preserveMedia = false): Promise<RefinePitchResult> => {
    await options.onProgress?.({ type: 'stage', stage: 'validation' });
    const before = new Map(deck.slides.map(slide => [slide.id, slide]));
    const keepPageIds = new Set(proposed.slides.flatMap(slide => {
      const prior = before.get(slide.id);
      return isRefineSourcePage(slide) || prior?.kind === slide.kind && JSON.stringify(pitchSlideImages(prior)) === JSON.stringify(pitchSlideImages(slide))
        ? [slide.id] : [];
    }));
    if (!preserveMedia && proposed.slides.some(slide => !keepPageIds.has(slide.id))) {
      const assets = !options.localMediaOnly && configuredMediaPrefix() ? await loadMediaCatalog() : [];
      proposed = assignDeckMedia(proposed, { assets, keepPageIds, title: proposed.title });
    }
    signal?.throwIfAborted();
    const result = pitchDeckSchema.safeParse(withFallback(proposed));
    if (!result.success || hasPitchVisualRegression(deck, result.data)) return reject(tr(
      '这次调整会导致排版异常，已保留原稿。可缩短内容后重试。',
      'This edit would cause layout issues. Shorten the copy and try again.',
    ));
    const final = new Map(result.data.slides.map(slide => [slide.id, slide]));
    if (deck.slides.some((slide, index) => {
      const next = final.get(slide.id);
      return isRefineSourcePage(slide) ? JSON.stringify(next) !== JSON.stringify(slide)
        || Boolean(slide.locked && result.data.slides[index]?.id !== slide.id)
        : next && (!preservesRefineData(slide, next) || !preservesRefineFunnel(slide, next)
          || refinePresentationOptions(slide) && next.sourceNote !== slide.sourceNote);
    })) return reject(tr('来源页与原有数据需保留，已恢复本次修改前的内容。', 'Source pages and underlying data must be preserved. Your draft is intact.'));
    const previous = new Map(deck.slides.map((slide, index) => [slide.id, { slide, index }]));
    const changed = proposed.slides.filter((slide, index) => {
      const prior = previous.get(slide.id);
      return !prior || prior.index !== index
        || prior.slide !== slide && JSON.stringify(prior.slide) !== JSON.stringify(slide);
    });
    const currentIds = new Set(proposed.slides.map(slide => slide.id));
    const affected = [...changed, ...deck.slides.filter(slide => !currentIds.has(slide.id))];
    return { deck: affected.length || modelFallback ? result.data : deck, summary, mode, focusSlideId, appliedScope,
      affectedSlideIds: affected.map(slide => slide.id), changes: affected.map(slide => slide.title) };
  };

  const privateNotes = deck.slides.flatMap(slide => slide.speakerNotes?.trim().normalize('NFKC') || []);
  const safeText = (value: string, allowNotes = false) => {
    const safe = cleanPitchText(value);
    return !safe.privateMaterial && !safe.redactedContact && !isRefineContactLabel(safe.text)
      && (!nonOffice || !officePitchContent.test(safe.text)) && (allowNotes || !privateNotes.some(note => value.normalize('NFKC').includes(note)));
  };
  const visual = async () => {
    if (documentSource?.documentMode === 'faithful') return reject(tr('忠实原稿受保护，已保留原页。', 'The faithful source is protected.'));
    const hasFixedPosition = deck.slides.some(slide => slide.locked);
    const eligible = scope === 'slide' ? new Set([active.id]) : undefined;
    const needsWriter = options.writeVisualCompression && !deck.modelWithheld && !deck.privateBrief
      && auditPitchDeck(deck).some(issue => (issue.kind === 'text-overflow' || issue.kind === 'text-wall') && (!eligible || eligible.has(issue.slideId)));
    const result = await healPitchDeck(deck, {
      eligible, delivery: visualRepair,
      allowSplit: scope === 'deck' && !hasFixedPosition,
      write: options.writeVisualCompression, split: options.splitVisualPage,
      ledger: needsWriter ? await options.loadFactLedger?.() : undefined, signal,
    });
    return finish(result.deck, result.fixes.length
      ? result.fixes.join(' · ')
      : tr('当前页面没有可自动调整的排版问题。', 'There are no layout issues that can be fixed automatically.'), active.id, 'structured', scope, true);
  };
  if (visualRepair) return visual();

  if (block) {
    const noChange = () => reject(tr('此内容未找到合适的调整，已保留原稿。', 'Your original was preserved. No suitable edit was found.'));
    if (requestedScope !== 'slide' || gapPath || isRefineSourcePage(active)) return noChange();
    const accepted = await (async () => {
      if (block.action === 'replace-image') {
        if (!pitchMediaBlock(active, block.path)) return;
        return options.replaceImage?.(active, block.path);
      }
      if (block.action === 'relayout') {
        if (block.path === 'chart' || block.path === 'chart.type') {
          if (active.kind !== 'chart-insight') return;
          const choices = ['horizontal-bar', 'bar', 'line', 'stacked-bar'] as const;
          const current = choices.indexOf(active.chart.type as (typeof choices)[number]);
          for (let offset = 1; offset < choices.length; offset++) {
            const next = applyDataPresentation(active, { chartType: choices[(current + offset) % choices.length] }, () => false);
            if (next && !hasPitchVisualRegression(deck, { ...deck, slides: deck.slides.map(slide => slide.id === active.id ? next : slide) })) return next;
          }
          return;
        }
        if (block.path !== 'variant') return;
        for (const variant of pitchVariants[active.kind]) {
          if (variant === active.variant) continue;
          const next = pitchSlideSchema.safeParse({ ...active, variant });
          if (next.success && preservesRefineData(active, next.data)
            && !hasPitchVisualRegression(deck, { ...deck, slides: deck.slides.map(slide => slide.id === active.id ? next.data : slide) })) return next.data;
        }
        return;
      }
      const slots = collectEditableSlots(active);
      const slot = slots.find(item => item.path === block.path && safeText(item.text) && item.text.trim());
      if (!slot) return;
      if (!options.write || deck.modelWithheld) {
        if (block.action !== 'concise') return;
        const value = slot.text.replace(/^(?:值得注意的是|综上所述|需要说明的是)[，,：:\s]*/u, '').replace(/[ \t]{2,}/g, ' ').trim();
        return applySlotUpdates(active, { [slot.path]: value }, { language: deck.language, propertyEvidence: slot.text }).slide;
      }
      const evidence = (deck.privateBrief ? [slot] : slots.filter(item => safeText(item.text)))
        .map(item => item.text).join('\n');
      const output = await askRefineWriter(options.write, { scope: 'slide', slots: [slot], scenario, language: deck.language,
        instruction: block.action === 'concise' ? '精简这一处，保留原判断及所有事实和限定条件。'
          : '强化这一处的论证。先给结论，紧贴原稿已给证据，保留原判断与限定条件。',
        ...(block.action === 'strengthen' && !deck.privateBrief && { blockEvidence: evidence.slice(0, 1800) }), signal });
      if (!output || typeof output !== 'object' || Object.keys(output).some(key => key !== slot.path)) return;
      const value = (output as Record<string, unknown>)[slot.path];
      if (typeof value !== 'string' || !safeText(value)
        || block.action === 'concise' && (value.length >= slot.text.length || !preservesPitchFigures(slot.text, value))) return;
      const boundary = { language: deck.language, propertyEvidence: evidence };
      const ledger = buildVerifiedFactLedger({ sourceText: evidence, language: deck.language });
      const repaired = refineSentenceCopy(value, slot.text, slot.maxLength, evidence, { ...boundary, factLedger: ledger });
      if (!repaired) return;
      const updated = structuredClone(active);
      visitCopy(updated, (path, text) => path === slot.path ? repaired : text);
      return updated;
    })();
    if (!accepted || JSON.stringify(accepted) === JSON.stringify(active)) return noChange();
    return finish({ ...deck, slides: deck.slides.map(slide => slide.id === active.id ? accepted : slide) },
      tr('已准备本处调整。', 'This edit is ready to preview.'), active.id,
      options.write && !deck.modelWithheld && (block.action === 'concise' || block.action === 'strengthen') ? 'ai' : 'structured', 'slide', true);
  }
  const localInstructions: string[] = [];
  const history = submittedHistory.flatMap<PitchRefineTurn>(turn => {
    const cleaned = sanitizeRefineTurn(turn, privateNotes);
    const instruction = publicPitchModelText(cleaned.instruction, !nonOffice, cleaned.summary);
    const summary = publicPitchModelText(cleaned.summary, !nonOffice, cleaned.instruction);
    if (!safeText(instruction)) return [];
    if (scope === 'slide' && turn.scope !== 'deck' && turn.slideId === active.id) {
      localInstructions.push(instruction);
      return [{ instruction, summary: safeText(turn.summary) && safeText(summary) ? summary : '', scope: turn.scope }];
    }
    const preference = reusableRefinePreference(instruction);
    return preference ? [{ instruction: preference, summary: '', ...(turn.scope === 'deck' && { scope: 'deck' as const }) }] : [];
  });
  const previousInstructions = [...history].reverse().map(turn => turn.instruction);
  const sourceAudience = documentSource?.intake?.answers.find(({ id }) => /^(?:general-)?audience$/.test(id))?.value;
  const audience = refineAudience(instruction) ?? previousInstructions.map(refineAudience).find(Boolean)
    ?? (sourceAudience ? refineAudience(sourceAudience) : undefined);
  const toneInstruction = [instruction, ...previousInstructions].find(text => /语气|口吻|风格|tone|style/i.test(text) && inferPitchTone(text));
  const tone = audience === 'cfo' ? 'corporate-finance' : audience === 'owner' && !nonOffice ? 'owner-capital'
    : (toneInstruction ? inferPitchTone(toneInstruction) : undefined) ?? deck.tone;
  const modelInstruction = publicPitchModelText(instruction, !nonOffice);
  const provider = !deck.modelWithheld && modelInstruction && !privateNotes.some(note => modelInstruction.normalize('NFKC').includes(note))
    ? options.write : undefined;
  const deadline = provider && scope === 'deck' ? AbortSignal.timeout(100_000) : undefined;
  const writerSignal = deadline && signal ? AbortSignal.any([deadline, signal]) : deadline ?? signal;
  const deckGuide = async (notesOnly = false) => {
    await options.onProgress?.({ type: 'stage', stage: 'coordinator' });
    return makeDeckEditGuide({ language: deck.language, scenario, audience, instruction: modelInstruction, signal: writerSignal,
      pages: deck.slides.map((slide, index) => {
        const pinned = isRefineSourcePage(slide);
        const slots = pinned || notesOnly && isReadOnlyNotePage(slide) ? [] : collectEditableSlots(slide).filter(slot => safeText(slot.text));
        const point = slots.find(slot => !['title', 'subtitle'].includes(slot.path))?.text;
        const title = slots.find(slot => slot.path === 'title')?.text ?? (pinned ? tr('来源页', 'Source page') : tr('数据页', 'Data slide'));
        return { index, kind: slide.kind, title: title.slice(0, 90), point: point?.slice(0, 110), protected: pinned };
      }),
    }, options.coordinate && (async request => {
      try {
        const result = await askRefineWriter(options.coordinate!, request);
        const guide = deckEditGuideSchema.safeParse(result);
        if (guide.success && [guide.data.audienceFocus, ...guide.data.terminology, ...guide.data.pages.flatMap(page => [page.role, page.avoid ?? ''])]
          .every(value => safeText(value) && !pitchModelInstruction.test(value))) return guide.data;
      } catch (error) {
        if (signal?.aborted) throw error;
      }
    }));
  };
  const write = provider && (async (request: Parameters<PitchRefineWritingPort>[0]) => {
    const slots = request.slots.filter(slot => safeText(slot.text, request.notesOnly));
    if (!slots.length && !request.patchContext) return {};
    let result: unknown;
    try {
      result = await askRefineWriter(async input => {
        try { return await provider(input); }
        catch (error) { request.onFailure?.(pitchWriteFailure(error)); throw error; }
      }, { ...request, slots, scenario, audience, sourceAudience, history, signal: writerSignal });
    } catch (error) {
      if (!deadline?.aborted || signal?.aborted) throw error;
      request.onFailure?.('timeout');
    }
    if (result === undefined && !request.shortenField) modelFallback = true;
    if (result === undefined) return;
    if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
    if (request.patchContext && Object.hasOwn(result, 'patches')) return pitchRefinePatchPlanSchema.safeParse(result).data ?? null;
    const allowed = new Set(slots.map(slot => slot.path));
    const entries = Object.entries(result);
    if (entries.some(([key, value]) => !allowed.has(key) || typeof value !== 'string' || !safeText(value, request.notesOnly)
      || deck.language === 'en' && /\p{Script=Han}/u.test(value))) return null;
    return Object.fromEntries(entries);
  });
  const batchTrace = (pageIds: string[]) => {
    options.onBatchStart?.(pageIds);
    let reason: PitchWriteFailureCode | undefined;
    return {
      request: { pageIds, onFailure: (code: PitchWriteFailureCode) => { reason = code; } },
      fail: (fallback: string) => { for (const id of pageIds) options.onPageFailure?.(id, reason ?? fallback); },
    };
  };
  const shortenFields = async (slots: Parameters<PitchRefineWritingPort>[0]['slots'], updates: Record<string, string>,
    canShorten: (slot: (typeof slots)[number], value: string) => boolean, pageFor?: (path: string) => string | undefined) => {
    const next = { ...updates };
    let skipped = 0;
    for (const slot of slots) {
      const value = next[slot.path];
      if (value === undefined || value.trim().length <= slot.maxLength) continue;
      if (!canShorten(slot, value)) { delete next[slot.path]; skipped++; continue; }
      const pageId = pageFor?.(slot.path);
      if (pageId) options.onPageRetry?.(pageId, 'layout_overflow');
      const repair = await write?.({ pageIds: pageId ? [pageId] : undefined, instruction: tr(
        `只压缩这个字段。保留已经核实的事实，最多 ${slot.maxLength} 个字符。`,
        `Shorten only this field. Preserve verified facts and use at most ${slot.maxLength} characters.`),
        scope: 'slide', slots: [{ ...slot, text: value }], language: deck.language, tone, shortenField: true });
      signal?.throwIfAborted();
      const shortened = repair && 'patches' in repair ? undefined : repair?.[slot.path];
      if (typeof shortened === 'string' && shortened.trim() && shortened.trim().length <= slot.maxLength
        && canShorten(slot, shortened)) next[slot.path] = shortened;
      else { delete next[slot.path]; skipped++; }
    }
    return { updates: next, skipped };
  };
  const pageCount = readRefinePageCount(instruction);
  if (!gapPath && preserveCount && pageCount !== undefined && pageCount !== deck.slides.length)
    return reject(tr(`当前 ${deck.slides.length} 页。请确认是保留页数，还是改为 ${pageCount} 页。`,
      `The deck currently has ${deck.slides.length} slides. Choose whether to keep that count or change to ${pageCount}.`));
  const hasLayout = refineLayoutIntent.test(instruction);
  const hasNotes = /讲稿|口播|演讲稿|speaker notes|talking points|speaking script|(?<!自定义)备注(?!列)/i.test(instruction || rawInstruction);
  const evidenceStart = /(?:补充材料|补充信息|事实依据|参考资料|evidence|source material)\s*[:：]/i;
  const command = instruction.split(evidenceStart, 1)[0];
  const explicitTitleOnly = /(?:只|仅)(?:需要|允许)?(?:修改|改写|重写|改|润色|调整|优化|提炼)[^。；;，,]{0,12}(?<!副)标题|\b(?:only|just)\s+(?:edit|change|revise|rewrite|polish)\b[^.!?]{0,35}\btitle\b/i;
  const titleOnly = scope === 'slide' && !gapPath && /(?<!副)标题|\btitle\b/i.test(command)
    && (explicitTitleOnly.test(command)
      || /(?:润色|改写|重写|调整|改|优化|提炼)[^。；;，,]{0,12}(?<!副)标题|(?<!副)标题[^。；;，,]{0,8}(?:改为|改成)|\b(?:polish|rewrite|change|edit|refine)\b[^.!?]{0,35}\btitle\b/i.test(command)
      && !hasLayout && !hasNotes && !/(?:改写|调整|修改|重写)(?:正文|内容)|\b(?:rewrite|edit|change)\s+(?:the )?body\b/i.test(command));
  if (titleOnly) {
    const slots = collectEditableSlots(active).filter(slot => safeText(slot.text));
    const title = slots.find(slot => slot.path === 'title');
    if (!title || !write || pitchModelInstruction.test(command)) return reject(tr('当前标题未能调整。', 'Could not edit the current title.'));
    const { names, facts } = refineTitleFacts(active);
    const backing = [...facts, ...slots.map(slot => slot.text)].filter(text => safeText(text) && !pitchModelInstruction.test(text)).join('\n');
    const ledger = { ...buildVerifiedFactLedger({ sourceText: backing }), office: !nonOffice };
    ledger.propertyNames = [...new Set([...ledger.propertyNames, ...names.filter(name => safeText(name))])];
    options.onBatchPlan?.([active.id]);
    await options.onProgress?.({ type: 'stage', stage: 'editing' });
    const trace = batchTrace([active.id]);
    const output = await write({ ...trace.request, instruction: modelInstruction, scope, slots: [title], language: deck.language,
      tone, ...(!deck.privateBrief && { blockEvidence: publicPitchModelText(backing, !nonOffice).slice(0, 3500) }) });
    const raw = output && !('patches' in output) ? output.title : undefined;
    const revised = refineTitleCopy(raw, title.text, title.maxLength, backing, ledger, deck.language);
    if (!revised) {
      if (raw?.trim() !== title.text) trace.fail(raw && raw.length > title.maxLength ? 'layout_overflow'
        : raw ? 'fact_guard_rejected' : 'schema_invalid');
      return reject(tr('标题未通过事实或排版核对，已保留原稿。', 'The title did not pass content or layout checks. Your draft is intact.'));
    }
    await options.onProgress?.({ type: 'progress', completed: 1, total: 1 });
    return finish({ ...deck, slides: deck.slides.map(slide => slide.id === active.id ? { ...slide, title: revised } : slide) },
      tr('已调整当前页标题。', 'Updated this slide’s title.'), active.id, 'ai', 'slide', true);
  }
  const evidenceTopic = !nonOffice && !gapPath ? refineEvidenceTopic(command) : undefined;
  if (evidenceTopic && options.fetchEvidence && !hasNotes) {
    if (!modelInstruction || !safeText(modelInstruction) || pitchModelInstruction.test(instruction)) return reject(tr(
      '请仅填写需要查询的楼宇、商圈或研究主题。', 'Specify the building, submarket or research topic to search.'));
    await options.onProgress?.({ type: 'stage', stage: 'editing' });
    const result = await fetchRefineEvidence({ deck, active, instruction: modelInstruction, topic: evidenceTopic,
      read: options.fetchEvidence, select: deck.modelWithheld || !options.selectEvidence ? undefined
        : request => askRefineWriter(options.selectEvidence!, { ...request, buildingNames: request.buildingNames.filter(name => safeText(name)) }), signal });
    if (result.status !== 'ok') return reject({ selection: tr('请明确楼宇全名或商圈后重试。', 'Specify the full building or submarket name and try again.'),
      empty: tr('未找到可补充的资料，已保留原稿。', 'No supporting material was found. Your draft is intact.'),
      denied: tr('当前账号无法引用这份资料。', 'Your account cannot cite this material.'),
      error: tr('暂时无法查证资料，可稍后重试。', 'Evidence could not be verified. Try again later.'),
    }[result.status]);
    if (deck.slides.some(slide => slide.id === result.page.id)) return reject(tr('当前提案已引用这份资料。', 'The deck already cites this material.'));
    if (deck.slides.length >= 120) return reject(tr('已达到页数上限，请先精简提案。', 'Reduce the deck size before adding evidence.'));
    const slides = [...deck.slides];
    slides.splice(activeIndex + Number(active.kind !== 'closing-contact'), 0, result.page);
    const proposed = await finish({ ...deck, slides }, tr('已补充核实后的资料。', 'Added verified supporting evidence.'), result.page.id);
    if (!proposed.rejected) options.captureEvidence?.(result.reference);
    return proposed;
  }
  const reorder = /^(?:请|把)?(?:将|把)?\s*第\s*(\d+)\s*页\s*(?:移到|移动到|放到)\s*第\s*(\d+)\s*页\s*(之前|之后|前面|后面|前|后)[。.]?$/.exec(command);
  const remove = /^(?:请)?(?:删除|删掉|删|移除|去掉)\s*第\s*(\d+)\s*页[。.]?$/.exec(command);
  const merge = /^(?:请)?(?:合并|把)\s*第\s*(\d+)\s*页\s*(?:和|与|及)\s*第\s*(\d+)\s*页(?:合并)?[。.]?$/.exec(command);
  const pageActions = readRefinePageActions(command, deck, active.id);
  const insertIntent = /(?:加|新增|插入)(?:一页|1页)|\b(?:add|insert)\b.{0,20}\b(?:slide|page)\b/i;
  const pageOperation = /删除|删掉|删|移除|去掉|新增|插入|加一页|拆分|拆成|合并|移到|移动到|调序|换序|重排|\b(?:delete|remove|insert|add|split|merge|reorder|move|transform|convert)\b/i;
  const semanticLayout = /(?:改|变|重构|转|升级|换).{0,12}(?:柱状图|条形图|折线图|图表|对比页|比较页|表格|要点页|摘要页|时间轴)|\b(?:turn|convert|transform|change|make|switch)\b.{0,40}\b(?:bar chart|line chart|chart|comparison|timeline|summary|table)\b/i;
  const destructive = /删光|清空|(?:删除|删掉|移除|去掉)\s*(?:所有|全部|整套|全稿|封面|封底|尾页)|\b(?:delete|remove|drop|strip)\s+(?:(?:the )?(?:cover|closing)|(?:all|every)\b)/i;
  const editsToPages = destructive.test(command) || pageActions.some(action => action.op === 'delete_slides');
  const compound = command.split(/[，,。；;\n]|并且|并(?=重写|改|调)|然后|同时|顺便|再把|\b(?:and then|and also|also|and)\b/i)
    .filter(part => pageOperation.test(part) || semanticLayout.test(part) || refineLayoutIntent.test(part)
      || /重写|标题|文案|正文|rewrite|title|copy|body/i.test(part)).length > 1;
  const insertionOnly = scope === 'slide' && insertIntent.test(command) && !compound
    && (!nonOffice || Boolean(documentSource));
  const legacySourcedRewrite = scope === 'slide' && hasLayout && evidenceStart.test(instruction)
    && rewrite.test(command) && !semanticLayout.test(command);
  const presentationRequest = requestsDataPresentation(command);
  const shouldEditData = Object.values(presentationRequest).some(Boolean)
    && (scope === 'deck' ? deck.slides : [active]).some(refinePresentationOptions);
  const planPatches = !gapPath && !legacySourcedRewrite && Boolean(write) && !preserveCount && pageCount === undefined && !hasNotes && !merge && !reorder && !remove
    && (shouldEditData || insertionOnly || semanticLayout.test(command) || compound && (pageOperation.test(command) || hasLayout)
      || scope === 'deck' && pageOperation.test(command) && /页|slides?|pages?/i.test(command));
  if (planPatches) {
    if (destructive.test(command) || !modelInstruction || pitchModelInstruction.test(instruction)
      || nonOffice && officePitchContent.test(instruction)) return reject(tr(
      '这次调整超出可改范围，已保留原稿。', 'This edit exceeds the allowed scope. Your draft is intact.'));
    const originalById = new Map(deck.slides.map(page => [page.id, page]));
    const gaps = collectPitchGaps(deck);
    const patchSlots = (slide: PitchSlide) => collectEditableSlots(slide).filter(slot => safeText(slot.text)
      && !gaps.some(gap => gap.slideId === slide.id && (gap.path === slot.path
        || gap.completionHeading && gap.path.replace(/\.body$/, '.heading') === slot.path)));
    const originalSlots = (scope === 'slide' ? [active] : deck.slides).flatMap(slide =>
      patchSlots(slide).map(slot => ({ ...slot, path: scope === 'slide' ? slot.path : `${slide.id}.${slot.path}` })));
    const sources = [
      documentSource?.prompt,
      ...documentSource?.intake?.materials.filter(material => safeText(material.name)).map(material => material.text) ?? [],
      ...deck.slides.filter(page => canRestructureRefineSlide(page, deck)).flatMap(page => patchSlots(page).map(slot => slot.text)),
    ].filter((text): text is string => Boolean(text) && !privateNotes.some(note => text?.normalize('NFKC').includes(note)));
    const context = refinePatchEvidence(deck, scenario, sources);
    const official = await options.loadFactLedger?.();
    if (official) {
      context.ledger = { ...context.ledger, facts: [...official.facts, ...context.ledger.facts],
        propertyNames: official.propertyNames };
    }
    const patchScope = insertionOnly ? 'deck' : scope;
    const guide = scope === 'deck' ? await deckGuide() : undefined;
    if (scope === 'deck' && !guide) return reject(tr('未能确定各页改稿重点，已保留原稿。', 'Could not plan the edits by slide. Your draft is intact.'));
    await options.onProgress?.({ type: 'stage', stage: 'editing' });
    const output = await write!({ instruction: modelInstruction, scope: patchScope, slots: originalSlots.slice(0, 240),
      language: deck.language, tone, editGuide: guide, patchContext: {
        activeSlideId: active.id,
        pages: deck.slides.map((slide, index) => ({ id: slide.id, index: index + 1, kind: slide.kind, variant: slide.variant,
          ...(!isRefineSourcePage(slide) && { presentation: refinePresentationOptions(slide) }),
          ...(!canRestructureRefineSlide(slide, deck) && { protected: true }) })),
        layouts: compactCatalogForScenario(scenario).map(({ kind, variants, slots, charsPerSlot }) => ({ kind, variants, slots, charsPerSlot })),
        evidence: context.sources.join('\n\n').slice(0, 16_000).split('\n\n'),
        factLedger: refinePatchFactLedger(context).slice(0, 180),
      },
    });
    const parsed = pitchRefinePatchPlanSchema.safeParse(output);
    if (parsed.success) {
      const unauthorized = !requestedRefinePagePatches(pageActions, parsed.data.patches)
        || parsed.data.patches.some(patch => patch.op === 'set_data_presentation' && (!shouldEditData
          || addressedPages.size > 0 && !addressedPages.has(deck.slides.findIndex(slide => slide.id === patch.slideId) + 1)
          || !permitsDataPresentation(patch.presentation, presentationRequest, command, originalById.get(patch.slideId))))
        || insertionOnly && parsed.data.patches.some(patch => patch.op !== 'add_slide' || patch.anchorSlideId !== active.id);
      if (unauthorized) return reject(tr('拟议改动超出指令范围，已保留原稿。', 'The edit exceeds the requested scope. Your draft is intact.'));
      // Only original evidence can authorize a fact. Earlier patches are never promoted to evidence.
      const propertyEvidence = context.sources.join('\n');
      const copyBoundary = { language: deck.language, propertyEvidence, factLedger: context.ledger, requireCalculatedCost: !nonOffice };
      const transaction = await applyPitchDeckPatches(deck, parsed.data.patches, { scope: patchScope, scenario, activeSlideId: active.id, evidence: context, signal,
        validateAnalysis: value => safeText(value) && (!nonOffice || !officePitchContent.test(value))
          && (nonOffice ? groundedDocumentCopy(value, propertyEvidence, deck.language, copyBoundary)
            : Boolean(verifiedAdvisoryCopy(value, 110, copyBoundary))),
        updateFields: async (slide, fields) => {
          const slots = patchSlots(slide);
          if (Object.keys(fields).some(path => !slots.some(slot => slot.path === path))) return;
          const valid = (slot: (typeof slots)[number], value: string) => {
            if (!safeText(value) || deck.language === 'en' && /\p{Script=Han}/u.test(value)) return false;
            if (value.trim() === slot.text.trim()) return true;
            return Boolean(refineSentenceCopy(value, slot.text, 3000, undefined, copyBoundary))
              && (nonOffice ? groundedDocumentCopy(value, propertyEvidence, deck.language, copyBoundary)
                : Boolean(verifiedAdvisoryCopy(value, 3000, copyBoundary)));
          };
          const accepted: Record<string, string> = {};
          for (const slot of slots) {
            const candidate = refineSentenceCopy(fields[slot.path], slot.text, 3000, undefined, copyBoundary);
            if (candidate && valid(slot, candidate)) accepted[slot.path] = candidate;
          }
          const repaired = await shortenFields(slots, accepted, valid);
          if (!repaired) return;
          const edited = applySlotUpdates(slide, repaired.updates, copyBoundary);
          return { slide: edited.slide, fields: repaired.updates,
            skipped: Object.keys(fields).length - edited.count };
        },
      });
      if (!transaction || !transaction.applied.length) return reject(tr(
        '这次修改未通过事实或排版核对，已保留原稿。可调整要求后重试。',
        'The proposed edit failed content or layout checks. Your draft is intact.'));
      const { deck: proposed, focusSlideId, applied, skipped } = transaction;
      const labels: Record<DeckPatch['op'], string> = {
        update_slide_fields: tr('调整文案', 'Edit copy'), transform_slide_kind: tr('切换页型', 'Change layout'),
        set_data_presentation: tr('调整数据呈现', 'Edit data presentation'),
        add_slide: tr('新增页', 'Add slide'), delete_slides: tr('删除页', 'Delete slide'), reorder_slides: tr('移动页', 'Move slide'),
        split_slide: tr('拆分页', 'Split slide'), merge_slides: tr('合并页', 'Merge slides'),
      };
      const summary = applied.map(patch => {
        const ids = 'slideIds' in patch ? patch.slideIds : [patch.slideId];
        const titles = ids.map(id => originalById.get(id)?.title ?? proposed.slides.find(page => page.id === id)?.title ?? '')
          .map(title => plainPitchText(title).slice(0, 24)).filter(Boolean);
        return [labels[patch.op], titles.join(' / ')].join(' ');
      }).join(' · ').slice(0, 300) + (skipped ? tr(`。保留 ${skipped} 处原文`, `. Kept ${skipped} original fields`) : '');
      const result = await finish(proposed, summary, focusSlideId, 'ai', patchScope);
      return result.rejected ? result : { ...result, patches: applied };
    }
    if (insertionOnly || shouldEditData || semanticLayout.test(command) || pageActions.some(action => action.op !== 'add_slide') || compound && pageActions.length > 0 || editsToPages || output === null) return reject(tr(
      '未能形成可安全应用的修改，已保留原稿。可明确页码和修改要求后重试。',
      'A safe edit could not be prepared. Your draft is intact. Specify slides and try again.'));
  }
  if (!gapPath && merge) {
    if (scope !== 'deck') return reject(tr('请切换到「改整套」合并页面。', 'Switch to Edit deck to merge slides.'));
    const [left, right] = merge.slice(1).map(Number).sort((a, b) => a - b);
    const page = mergeRefineSlides(deck, left - 1, right - 1);
    if (!page) return reject(tr('请选择可以放进同一页的相邻正文页。表格、时间轴与原件仍单列。', 'Choose adjacent text slides that fit together. Tables, timelines and source pages stay separate.'));
    const slides = deck.slides.flatMap((slide, index) => index === left - 1 ? [page] : index === right - 1 ? [] : [slide]);
    return finish({ ...deck, slides }, tr(`拟将第 ${left}、${right} 页合并，保留两页讲稿。`,
      `Proposed merging slides ${left} and ${right}, keeping the notes from both.`), page.id, 'structured', 'deck');
  }
  if (!gapPath && (reorder || remove)) {
    if (scope !== 'deck') return reject(tr('请切换到「改整套」处理页面顺序或删除。', 'Switch to Edit deck to move or remove a slide.'));
    const from = Number((reorder ?? remove)![1]) - 1;
    const to = reorder ? Number(reorder[2]) - 1 : -1;
    const page = deck.slides[from], anchor = deck.slides[to];
    if (!page || reorder && !anchor || !canRestructureRefineSlide(page, deck) || reorder && (from === to
      || anchor.kind === 'cover' && /前/.test(reorder[3]) || anchor.kind === 'closing-contact' && /后/.test(reorder[3]))) {
      return reject(tr('请指定有效的正文页。封面、封底和引用原件需要保留。', 'Select a valid body slide. Cover, closing and source slides are retained.'));
    }
    const slides = deck.slides.filter(slide => slide.id !== page.id);
    if (anchor && reorder) slides.splice(slides.findIndex(slide => slide.id === anchor.id) + Number(/后/.test(reorder[3])), 0, page);
    return finish({ ...deck, slides }, anchor
      ? tr(`已预览第 ${from + 1} 页的新位置。`, `Previewed the new position of slide ${from + 1}.`)
      : tr(`拟移除「${page.title}」。`, `Proposed removal of “${page.title}”.`),
    anchor ? page.id : slides[Math.min(from, slides.length - 1)].id, 'structured', 'deck');
  }
  const insert = insertIntent;
  const split = /拆成两页|拆分页|拆分|分两页|\bsplit\b.{0,16}\b(?:slide|page)\b/i;
  const structural = command.split(/[。；;\n]|\b(?:and then|and also)\b|(?:并且|然后|同时)/i)
    .filter(part => readRefinePageCount(part) !== undefined || refineLayoutIntent.test(part) || insert.test(part) || split.test(part));
  const hasInsert = insert.test(command), hasSplit = split.test(command);
  if (editsToPages || !gapPath && (structural.length > 1
    || pageCount !== undefined && (hasLayout || hasNotes || !expansion && rewrite.test(command)
      || hasInsert || hasSplit)
    || hasInsert && hasSplit || (hasInsert || hasSplit) && (hasLayout || rewrite.test(command))
    || hasNotes && (structural.length || rewrite.test(command) && /正文|标题|body|title/i.test(command)))) {
    return reject(tr('请求包含冲突或无法安全应用的页面操作，已保留原稿。', 'The requested slide operations conflict or cannot be applied safely. Your draft is intact.'));
  }

  if (!gapPath && hasNotes) {
    if (pitchModelInstruction.test(instruction)) return reject(tr('请调整讲稿要求后重试。', 'Revise the speaker notes request and try again.'));
    if (write) {
      const targets = deck.slides.flatMap((slide, index) => !isRefineSourcePage(slide) && (scope === 'deck' || slide.id === active.id)
        && safeText(slide.speakerNotes ?? '', true) ? [{ slide, index }] : []);
      options.onBatchPlan?.(targets.map(({ slide }) => slide.id));
      const guide = scope === 'deck' ? await deckGuide(true) : undefined;
      if (scope === 'deck' && !guide) return reject(tr('未能确定整套讲稿的分工，已保留原稿。', 'Could not plan the speaker notes. Your draft is intact.'));
      const time = /(\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(分钟|秒(?:钟)?|minutes?\b|seconds?\b)/i.exec(instruction);
      const quantity = time && (/^\d/.test(time[1]) ? Number(time[1]) : readRefinePageCount(`保留${time[1]}页`));
      const minutes = time && quantity && quantity / (/秒|seconds?/i.test(time[2]) ? 60 : 1);
      // Roughly 220 Chinese characters or 125 English words per spoken minute.
      const perMinute = deck.language === 'en' ? 700 : deck.language === 'bilingual' ? 400 : 220;
      const maxLength = time ? Math.min(3000, Math.floor((minutes || 0) * perMinute / Math.max(1, targets.length))) : 1800;
      if (!targets.length || maxLength < 20) return reject(tr('请延长演讲时间或减少需改写的页面。', 'Allow more speaking time or select fewer slides.'));
      const noteSlides = targets.map(({ slide }) => slide).filter(isReadOnlyNotePage);
      const official = noteSlides.length ? await options.loadFactLedger?.({ noteSlides }) : undefined;
      signal?.throwIfAborted();
      await options.onProgress?.({ type: 'stage', stage: 'editing' });
      let completed = 0;
      const changed = await runPitchRefineWorkers(targets.length, async ordinal => {
        const { slide, index } = targets[ordinal];
        const factLedger = isReadOnlyNotePage(slide) ? notePageLedger(slide, official, deck.language) : undefined;
        const pageCopy = collectEditableSlots(slide).map(slot => slot.text).filter(value =>
          safeText(value) && (!factLedger || groundedDocumentCopy(value, '', deck.language, { factLedger })));
        const oldNotes = slide.speakerNotes ?? '';
        const existing = !factLedger || groundedDocumentCopy(oldNotes, '', deck.language, { factLedger }) ? oldNotes : '';
        const evidence = [existing, ...pageCopy].filter(Boolean).join('\n');
        if (!evidence.trim() && !factLedger?.facts.length) return slide;
        const path = scope === 'slide' ? 'speakerNotes' : `s${index}.speakerNotes`;
        const trace = batchTrace([slide.id]);
        const output = await write({ ...trace.request, instruction: modelInstruction, scope, language: deck.language, tone, notesOnly: true,
          slots: [{ path, text: existing, maxLength, kind: slide.kind }], noteEvidence: pageCopy.join('\n'),
          noteFacts: factLedger?.facts.length ? compactFactLedger(factLedger) : undefined,
          editGuide: guide && { ...guide, pages: guide.pages.filter(page => page.index === index) },
        });
        if (!output || 'patches' in output) {
          trace.fail(output === undefined ? 'model_unavailable' : 'schema_invalid');
          return;
        }
        const text = output[path]?.trim();
        if (text !== undefined && (!text || text.length > maxLength || !groundedDocumentCopy(text, evidence, deck.language, { factLedger }))) {
          trace.fail(text.length > maxLength ? 'layout_overflow' : 'fact_guard_rejected');
          return;
        }
        await options.onProgress?.({ type: 'progress', completed: ++completed, total: targets.length });
        return text && text !== slide.speakerNotes ? { ...slide, speakerNotes: text } : slide;
      }, signal);
      if (!changed?.some((slide, index) => slide !== targets[index].slide)) return reject(tr(
        '讲稿改写未通过核对，已保留原稿。', 'The revised speaker notes could not be verified. Your draft is intact.'));
      const byId = new Map(changed.map(slide => [slide.id, slide]));
      return finish({ ...deck, slides: deck.slides.map(slide => byId.get(slide.id) ?? slide) },
        tr('已更新口播讲稿。', 'Updated the speaker notes.'), active.id, 'ai');
    }
    const slides = deck.slides.map(slide => {
      if (isRefineSourcePage(slide) || (scope === 'slide' && slide.id !== active.id) || !slide.speakerNotes) return slide;
      const speakerNotes = slide.speakerNotes.split(/\r?\n/).map(line => line.trim().replace(/[ \t]+/g, ' '))
        .join('\n').replace(/\n{3,}/g, '\n\n').trim();
      return speakerNotes === slide.speakerNotes ? slide : { ...slide, speakerNotes };
    });
    const hasChange = slides.some((slide, index) => slide !== deck.slides[index]);
    return finish({ ...deck, slides }, hasChange ? tr('已整理讲稿段落与空格。', 'Tidied the speaker notes.')
      : tr('讲稿可在备注栏直接改写。', 'Edit the speaker notes in the notes field.'));
  }
  if (!instruction || pitchModelInstruction.test(instruction)) return reject(tr(
    '请使用可写入成稿的信息后重试。', 'Use information suitable for the deck and try again.',
  ));

  const officeRequest = nonOffice && officePitchContent.test(instruction);
  const rejectOfficeContent = () => reject(tr('当前是商务汇报，请使用本场景的内容继续改稿。',
    'This is a business report. Use material relevant to this report.'));

  const fill = fillRefineGap(deck, active, cleaned, scope, gapPath);
  if (fill.attempted) {
    if (officeRequest) return rejectOfficeContent();
    if (!fill.slide) return reject(tr(
      '未能定位到可补充的字段，请确认缺口和补充内容。', 'Choose the missing field and provide its value.',
    ));
    const filled = fill.slide;
    return finish({ ...deck, slides: deck.slides.map(slide => slide.id === filled.id ? filled : slide) },
      tr('已补全指定内容。', 'Updated the specified fields.'), filled.id, 'structured', 'slide');
  }

  if (!gapPath && expansion && (scope === 'slide' && pageCount === undefined || preserveCount)) {
    let updated = deck;
    for (const slide of scope === 'slide' ? [active] : deck.slides) {
      const detailed = addDetailFromNotes(slide, deck.language);
      if (detailed === slide) continue;
      const proposed = { ...updated, slides: updated.slides.map(page => page.id === detailed.id ? detailed : page) };
      if (!hasPitchVisualRegression(updated, proposed)) updated = proposed;
    }
    if (updated !== deck) return finish(updated, tr('已从原讲稿补回可放入正文的细节，页数保持不变。',
      'Brought detail from the original notes into the body. The slide count stays the same.'));
  }

  const requestedTotal = preserveCount ? deck.slides.length : pageCount ?? recoveryTarget;
  const recover = !gapPath && scope === 'deck' && documentDeck && documentSource
    && !preserveCount && (pageCount !== undefined && pageCount !== deck.slides.length || expansion && deck.slides.length < requestedTotal);
  if (recover && requestedTotal >= 1 && requestedTotal <= 30) {
    const before = deck.slides.length;
    try {
      const sourcePlan = { ...documentSource, ...(deck.modelWithheld && { modelWithheld: true as const }),
        pageCount: requestedTotal, language: deck.language ?? 'zh',
        themeId: deck.themeId, tone: deck.tone };
      const original = buildDocumentPresentation(sourcePlan);
      if (original.slides.length !== requestedTotal) return reject(tr(
        `当前 ${before} 页，目标 ${requestedTotal} 页。原稿可整理为 ${original.slides.length} 页。可返回需求补充章节、例子或执行细节，或按 ${original.slides.length} 页重试。`,
        `Current: ${before} slides. Target: ${requestedTotal}. The source supports ${original.slides.length}. Add sections, examples or implementation details, or retry with ${original.slides.length}.`,
      ));
      const write = !sourcePlan.modelWithheld && options.documentWrite
        ? (input: Parameters<PitchWritingPort>[0]) => options.documentWrite!({ ...input, signal }) : undefined;
      const result = original.translationSources.size
        ? await translateDocumentPages(original.slides, original.translationSources, write)
        : await enrichPitchDocument(original.slides, original, sourcePlan, write);
      const previous = new Map(deck.slides.filter(slide => slide.kind === 'cover' || slide.kind === 'closing-contact').map(slide => [slide.id, slide]));
      const slides = result.slides.map(slide => {
        const old = previous.get(slide.id);
        return old?.speakerNotes ? { ...slide, speakerNotes: old.speakerNotes } : slide;
      });
      const fitted = fitGeneratedPitchDeck({ ...deck, scenario: 'general-business', slides,
        generation: { ...result.generation, targetPageCount: requestedTotal } });
      const expanded = { ...fitted, slides: withDocumentSpeakerNotes(fitted.slides, original.slides, original.sectionTitles, deck.language) };
      if (expanded.slides.length !== requestedTotal) return reject(tr(
        `当前 ${before} 页，目标 ${requestedTotal} 页。按可读版式需要 ${expanded.slides.length} 页，可按此页数重试。`,
        `Current: ${before} slides. Target: ${requestedTotal}. The readable layout needs ${expanded.slides.length}. Retry with that count.`,
      ));
      return finish(expanded, result.generation.fallback
        ? tr(`原稿已恢复为 ${requestedTotal} 页，AI 充实暂未完成。当前 ${before} 页。`,
          `Source restored into ${requestedTotal} slides. AI expansion was unavailable. Currently ${before}.`)
        : tr(`已按原始章节拟定 ${requestedTotal} 页，当前 ${before} 页。`,
          `Proposed ${requestedTotal} slides from original sections. Currently ${before}.`),
      expanded.slides.find(slide => slide.id === active.id)?.id ?? expanded.slides.find(slide => !['cover', 'agenda'].includes(slide.kind))?.id,
      result.generation.engineMode, 'deck');
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof Error) || error.message !== 'PITCH_DOCUMENT_CONTENT_REQUIRED') throw error;
      return reject(tr(
        `当前 ${deck.slides.length} 页，目标 ${requestedTotal} 页。只有标题或缺少可用正文，请返回需求补充资料，或保留当前页数。`,
        `Current: ${deck.slides.length} slides. Target: ${requestedTotal}. Add source content in the brief or keep the current count.`,
      ));
    }
  }

  if (!gapPath && expansion && scope === 'deck' && !preserveCount && !documentDeck && deck.slides.length <= 3 && pageCount === undefined) {
    return reject(tr(
      `当前 ${deck.slides.length} 页，建议目标 ${requestedTotal} 页。可返回需求补充原文、例子或执行步骤，也可保留当前提案。`,
      `Current: ${deck.slides.length} slides. Suggested target: ${requestedTotal}. Add source text, examples or steps, or keep the current draft.`,
    ));
  }

  if (pageCount !== undefined && !(expansion && pageCount === deck.slides.length)) {
    if (scope === 'slide' && !explicitDeck) return reject(tr(
      '请切换到「改整套」，或明确新的总页数。', 'Switch to Edit deck, or specify that the page count is for the whole deck.',
    ));
    const resized = resizeRefinePages(deck, pageCount, active.id);
    if (!resized.deck) return reject(tr(
      `当前 ${deck.slides.length} 页，目标 ${pageCount} 页。`, `Current: ${deck.slides.length} slides. Target: ${pageCount}. `,
    ) + resized.error);
    const proposal = resized.deck === deck ? deck : { ...resized.deck,
      generation: { engineMode: 'structured' as const, ...resized.deck.generation, targetPageCount: pageCount } };
    return finish(proposal, resized.deck === deck ? tr(`当前已是 ${pageCount} 页。`, `The deck already has ${pageCount} slides.`)
      : tr(`已将整套调整为 ${pageCount} 页。`, `Adjusted the deck to ${pageCount} slides.`), resized.focusSlideId, 'structured', 'deck');
  }

  const explicitRewrite = rewrite.test(instruction) || expansion;
  const usedIds = new Set(deck.slides.map(slide => slide.id));
  const boundary = { language: deck.language, propertyEvidence: [instruction, ...deck.slides.flatMap(slide =>
    collectEditableSlots(slide).filter(slot => safeText(slot.text)).map(slot => slot.text))].join('\n') };

  const addTopicMatch = !explicitRewrite && (scope === 'deck'
    ? /(?:加|新增|补|插入)(?:一页|1页)(?:专门)?(?:讲|写|分析|补充|看)?[「“《]?([^」”》；;。！？\n]{2,40})/.exec(instruction)
    : /(?:加|新增|补|插入)(?:一页|1页)?(?:专门)?(?:讲|写|分析|补充|看)?[「“《]?([^」”》；;。！？\n]{2,40})/.exec(instruction));
  const addEnglish = !explicitRewrite && (scope === 'deck'
    ? /\b(?:add|insert|include)\s+(?:a |an )?slide\s+(?:(?:on|for|about)\s+)?(.{2,75})/i.exec(instruction)
    : /\b(?:add|insert|include)\s+(?:a |an )?(?:slide (?:on |for |about )?)?(.{2,75})/i.exec(instruction));
  const addedTopic = addTopicMatch ? addTopicMatch[1] : addEnglish ? addEnglish[1] : undefined;
  if (addedTopic && pageActions.some(action => action.op === 'add_slide') && deck.slides.length < 30) {
    const rawTopic = addedTopic.replace(/^(?:关于|一下|一页|一个)/, '').trim();
    let newId = `topic-${Date.now().toString(36)}`;
    while (usedIds.has(newId)) newId += 'x';

    const kind = namedTemplates.find(([, pattern]) => pattern.test(rawTopic))?.[0];
    if (kind === 'executive-summary' || kind === 'dual-showcase') return reject(tr(
      '未能依据现有资料生成这一页，已保留原稿。请补充资料或稍后重试。',
      'Could not produce a supported slide. Your draft is intact. Add evidence or try again.'));
    if (nonOffice) {
      // Legacy template names can still open a neutral topic page. A market claim cannot be carried into a business report.
      if (officeRequest && (!kind || /\d|空置(?:率|面积)|\bvacancy\b/i.test(rawTopic))) return rejectOfficeContent();
      const page = createBusinessSlide(kind && isBusinessSlideKind(kind) ? kind : 'freeform', newId, deck.themeId, deck.language, officePitchContent.test(rawTopic)
        ? tr('补充议题', 'Additional topic') : rawTopic);
      const slide = deck.language === 'en' ? ensureEnglishPitchContent(page) : page;
      const slides = [...deck.slides];
      slides.splice(activeIndex + 1, 0, slide);
      return finish({ ...deck, slides }, tr(`已新增「${slide.title}」。`, `Added “${slide.title}”.`), newId);
    }

    const commercial = commercialInsert(rawTopic, deck, newId);
    if (commercial) {
      const page = deck.language === 'en' ? ensureEnglishPitchContent(commercial) : commercial;
      const slides = [...deck.slides];
      slides.splice(activeIndex + 1, 0, page);
      return finish({ ...deck, slides }, tr(`已新增「${page.title}」。`, `Added “${page.title}”.`), newId);
    }
    return reject(tr('现有资料不足以新增这一页，已保留原稿。请补充资料或稍后重试。',
      'Could not add a supported slide. Your draft is intact. Add evidence or try again.'));
  }

  if (officeRequest && (!modelInstruction || officePitchContent.test(modelInstruction)
    && /空置|净吸纳|新供应|\bvacancy\b/i.test(modelInstruction))) return rejectOfficeContent();
  const splitRequested = scope === 'deck' ? /拆成两页|拆分页|拆分当前页|分两页/ : /拆成两页|拆分|太挤|分两页/;
  if (splitRequested.test(instruction) && deck.slides.length < 30 && !isRefineSourcePage(active)) {
    const split = splitPitchDeckPage(deck, active.id);
    if (split !== deck) return finish(split,
      tr(`已拆分第 ${activeIndex + 1} 页「${plainPitchText(active.title)}」。`, `Split slide ${activeIndex + 1}.`));
  }

  const layoutRequested = refineLayoutIntent.test(instruction);
  if (layoutRequested && !explicitRewrite && /优化排版|视觉体检|optimi[sz]e.{0,20}layout/i.test(instruction)) {
    return visual();
  }
  const layoutSlide = layoutRequested ? switchRefineLayout(deck, active, instruction) : active;
  if (layoutRequested && explicitRewrite && layoutSlide === active) return reject(tr(
    '当前页无法切换到合适的版式，已保留原稿。', 'The requested layout cannot be applied. Your draft is intact.',
  ));
  if (layoutRequested && !explicitRewrite) {
    return layoutSlide === active ? reject(tr('当前页没有另一种合适的版式。', 'No other layout fits this slide.'))
      : finish({ ...deck, slides: deck.slides.map(slide => slide.id === active.id ? layoutSlide : slide) },
        tr(`已为第 ${activeIndex + 1} 页切换版式。`, `Changed the layout of slide ${activeIndex + 1}.`), active.id, 'structured', 'slide');
  }

  const draft = layoutSlide === active ? deck : { ...deck, slides: deck.slides.map(slide => slide.id === active.id ? layoutSlide : slide) };
  const targets = scope === 'deck' ? draft.slides : [layoutSlide];
  const pending = new Map<string, Set<string>>();
  for (const gap of collectPitchGaps(deck)) {
    const paths = pending.get(gap.slideId) ?? new Set<string>();
    paths.add(gap.path);
    if (gap.completionHeading) paths.add(gap.path.replace(/\.body$/, '.heading'));
    pending.set(gap.slideId, paths);
  }
  const availableSlots = (slide: PitchSlide) => collectEditableSlots(slide).filter(slot => !pending.get(slide.id)?.has(slot.path));
  const edits = new Map<string, ReturnType<typeof applySlotUpdates>>();
  const isFollowUp = followUp.test(instruction);
  const writtenEvidence = (text: string) => {
    const marker = evidenceStart.exec(text);
    return marker ? text.slice(marker.index + marker[0].length).trim() : undefined;
  };
  const evidence = scope === 'slide' && (explicitRewrite || isFollowUp)
    ? writtenEvidence(modelInstruction) ?? (isFollowUp ? localInstructions.map(writtenEvidence).findLast(Boolean) : undefined)
    : undefined;
  const failedBatch = () => reject(tr('改稿未完成，已保留原稿。可以重试。', 'Refinement did not finish. Your draft is intact. Try again.'));
  if (write) {
    options.onBatchPlan?.(targets.filter(slide => availableSlots(slide).length).map(slide => slide.id));
    const guide = scope === 'deck' ? await deckGuide() : undefined;
    if (scope === 'deck' && !guide) return failedBatch();
    await options.onProgress?.({ type: 'stage', stage: 'editing' });
    const pageSlots = targets.map((slide, index) => availableSlots(slide).map(slot => ({
      ...slot, path: scope === 'slide' ? slot.path : `s${index}.${slot.path}`,
    })));
    // Four pages keep field rewrites within the response limit. Each worker shares the deck guide.
    const pagesPerWorker = 4;
    let completed = 0;
    let overflow = false;
    const batches = await runPitchRefineWorkers(Math.ceil(targets.length / pagesPerWorker), async index => {
      const start = index * pagesPerWorker;
      const end = start + pagesPerWorker;
      const group = targets.slice(start, end);
      const slots = pageSlots.slice(start, end).flat();
      const report = async () => options.onProgress?.({ type: 'progress', completed: completed += group.length, total: targets.length });
      if (!slots.length) {
        await report();
        return [];
      }
      const trace = batchTrace(group.filter((_, i) => pageSlots[start + i].length).map(slide => slide.id));
      const output = await write({ ...trace.request, instruction: modelInstruction, scope, slots, language: deck.language, tone,
        editGuide: guide && { ...guide, pages: guide.pages.filter(page => page.index >= start && page.index < end) },
      });
      if (output === undefined && scope === 'slide' && layoutSlide === active) return [];
      if (!output || 'patches' in output) {
        trace.fail(output === undefined ? 'model_unavailable' : 'schema_invalid');
        return;
      }
      const pageFor = (path: string) => scope === 'slide' ? active.id : targets[Number(/^s(\d+)\./.exec(path)?.[1])]?.id;
      const repaired = await shortenFields(slots, output, (slot, value) =>
        Boolean(refineSentenceCopy(value, slot.text, Math.max(value.length, slot.maxLength), evidence, boundary))
          || value.trim() === slot.text.trim(), pageFor);
      if (!repaired || repaired.skipped && !Object.keys(repaired.updates).length) {
        for (const path of Object.keys(output)) {
          const id = pageFor(path);
          if (id) options.onPageFailure?.(id, 'layout_overflow');
        }
        overflow = true;
        return;
      }
      const batch = group.map((slide, i) => applySlotUpdates(slide, repaired.updates, boundary, scope === 'slide' ? '' : `s${start + i}.`, evidence));
      for (const item of batch) if (item.rejected && !item.count) options.onPageFailure?.(item.slide.id, 'fact_guard_rejected');
      // A conflicting slot never rolls back valid edits from an earlier worker.
      await report();
      return batch;
    }, signal);
    if (!batches) return overflow ? reject(tr(
      '改写超出当前版式容量，已保留原稿。请缩短内容后重试。', 'The edit was too long for the layout. Shorten it and try again.',
    )) : failedBatch();
    batches.flat().forEach(item => edits.set(item.slide.id, item));
  }
  const aiUpdated = [...edits.values()].some(item => item.count > 0);
  if (!aiUpdated && (shorten.test(instruction) || isFollowUp && previousInstructions.some(text => shorten.test(text)))) {
    for (const slide of targets) {
      const updates = Object.fromEntries(availableSlots(slide).filter(slot => slot.path !== 'title')
        .map(slot => [slot.path, compactText(slot.text, Math.min(slot.maxLength, 70, Math.max(24, Math.floor(slot.text.length * .72))))]));
      edits.set(slide.id, applySlotUpdates(slide, updates, boundary));
    }
  }
  const changes = [...edits.values()].filter(item => item.count).length;
  if (changes > 0) return finish({ ...draft, slides: draft.slides.map(slide => edits.get(slide.id)?.slide ?? slide) },
    modelFallback ? tr(`暂未完成 AI 改写，已按现有内容精简 ${changes} 页。`, `AI editing was unavailable. Shortened ${changes} pages using the existing copy.`)
      : tr(`已调整 ${changes} 页文案。`, `Updated copy on ${changes} slides.`), active.id, aiUpdated ? 'ai' : 'structured');

  if (modelFallback) return failedBatch();
  if (expansion) return reject(tr(
    `当前 ${deck.slides.length} 页，目标 ${preserveCount || scope === 'slide' ? deck.slides.length : requestedTotal} 页。可补充适用于本次扩写的原文或例子后重试。`,
    `Current: ${deck.slides.length} slides. Target: ${preserveCount || scope === 'slide' ? deck.slides.length : requestedTotal}. Add source passages or examples and retry.`,
  ));
  return reject(tr('本次没有可采用的修改。可调整要求后重试。', 'No edits could be applied. Revise the request and try again.'));
}
