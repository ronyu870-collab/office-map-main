import { documentVisuals } from './document-visuals';
import { reconcilePitchAttachments } from './attachment-facts';
import { directorDocuments, directorSourceSections, publicDirectorSection } from './director-source';
import type { PitchRetrievedFact } from './evidence-contract';
import { buildVerifiedFactLedger, compactFactLedger, type VerifiedFactLedger } from './fact-ledger';
import { isScenarioLayout, pitchLayoutCatalog } from './layout-catalog';
import { outlineEvidenceTopic, type PitchOutlinePlan } from './outline-types';
import { pitchGroundingTables, pitchTableReferencesFact } from './chart-grounding';
import { acceptsStructuredPage, buildStructuredPage, pendingEvidencePage, structuredPageFields } from './structured-page';
import { pitchNoteCopy, visiblePitchCopy } from './document-copy';
import { z } from 'zod';
import { colliersDefaultMedia } from '@/src/lib/presentation/colliers-brand';
import { pitchTeamLeadRole } from './business-slides';
import { pitchCopy } from './locale';
import { cleanPitchText } from './intake';
import { isOfficialPitchChart } from './outline-copy';
import { englishPitchCopy, ensureEnglishPitchContent } from './localized-copy';
import { hasDocumentRule, officePitchContent, safeRefinedText } from './copy-guard';
import { briefNameKey, pitchBudgetText } from './brief-material';
import { publicPitchModelText, redactPitchForModel, withoutPitchPlaceholders } from './model-input';
import type { MarkdownTranslationSource } from './markdown-deck';
import type { RecordPitchMarketUse } from './market-request';
import { MAX_PITCH_OUTLINE_PAGES, type OutlineSlideDraft } from './outline-types';
import {
  authoredOutlinePurpose, collectPitchPageFacts, collectPublicPitchPageFacts, isPitchMetricValue, nonOfficePitchTableSource, pageFieldLabel, preferredPageFields, type EvidenceInput, type PageFact, type PageField,
} from './page-writing-evidence';
import type { PitchEngineOptions } from './planner';
import { isNonOfficePitchScenario } from './scenarios';
import type { PitchBuilding } from './server-data';
import { isConsultingDiagramKind, pitchSlideSchema, type PitchSlide } from './types';
import { isPitchFallbackBody } from './generation-stream';
import { consultingDiagramGuidance } from './consulting-diagram';
import { deckStorylineContext, deepPitchPage, pitchPageBatches, runPitchWritingBatches, type PitchWriteFailureCode } from './writing-batches';
import { pitchReferenceHints, type PitchReferenceReader } from './team-slides';

const pageCopySchema = z.object({
  pageId: z.string().min(1).max(128),
  body: z.never().optional(),
  factIds: z.array(z.string().regex(/^(?:f\d{1,4}|fact-[a-z0-9]{6}-[a-z0-9]{7})$/)).max(12).optional(),
  ...structuredPageFields,
});

export const pitchPageSelectionSchema = z.object({ pages: z.array(z.unknown()).max(30) });

export const pitchDocumentTranslationSchema = z.strictObject({
  pages: z.array(z.strictObject({
    pageId: z.string().min(1).max(128),
    title: z.string().min(1).max(100),
    body: z.string().min(1).max(240),
  })).max(30),
});

type SlideOf<K extends PitchSlide['kind']> = Extract<PitchSlide, { kind: K }>;
type Note = { heading: string; body: string };
type Fact = { label: string; value: string };
type Evidence = Pick<EvidenceInput, 'plan' | 'buildings' | 'market'>;
export type PitchPageWriting = {
  evidence: Evidence;
  facts: PageFact[];
  selection: Map<string, Set<string>>;
  allocations: Map<string, Map<string, string>>;
  engineMode: 'ai' | 'structured';
  structured: Map<string, NonNullable<ReturnType<typeof buildStructuredPage>>>;
  chartFallbacks: Map<string, PitchSlide>;
  failedPages: Set<string>;
  failureReasons: Map<string, PitchWriteFailureCode>;
  fallback?: true;
};

const gaps = {
  'market-overview': 'metric', 'project-highlights': 'strength', 'team-roster': 'member', 'value-proposition': 'response',
  'scenario-options': 'option', 'case-study': 'outcome', 'fee-structure': 'fee', 'workstream-roadmap': 'period',
  'executive-summary': 'decision', 'key-points': 'evidence', 'kpi-showcase': 'metric', 'decision-matrix': 'decision',
  timeline: 'period', freeform: 'evidence',
} as const satisfies Partial<Record<PitchSlide['kind'], PageField>>;
const isWrittenKind = (kind: PitchSlide['kind']): kind is keyof typeof gaps => Object.hasOwn(gaps, kind);
const dash = '—';
const worthComparing: PageField[] = ['budget', 'fee', 'total', 'lease', 'asking', 'rent', 'availability', 'period', 'goal', 'outcome'];

export async function preparePitchPageWriting(input: EvidenceInput & { write?: PitchEngineOptions['write']; onlySlideId?: string;
  allocationBase?: PitchPageWriting; retrievedFacts?: readonly PitchRetrievedFact[]; readReferences?: PitchReferenceReader;
  signal?: AbortSignal; onStart?: (id: string) => void | Promise<void>; onRetry?: (id: string) => void | Promise<void>; onPageReady?: (page: OutlineSlideDraft, writing: PitchPageWriting) => void | Promise<void> }): Promise<PitchPageWriting> {
  const { buildings, write } = input;
  let plan = input.plan;
  const directed = plan.scenario === 'general-document' && plan.documentMode !== 'faithful' && Boolean(plan.directorProfile);
  const merged = directed ? reconcilePitchAttachments(plan.prompt, plan.intake?.materials ?? [], plan.language) : undefined;
  const profile = plan.directorProfile;
  const sections = merged && profile ? new Map(directorSourceSections(directorDocuments(merged.prompt, merged.materials))
    .map(section => [section.id, publicDirectorSection(section)])) : undefined;
  if (merged) {
    plan = { ...plan, prompt: merged.prompt, intake: plan.intake && { ...plan.intake, materials: merged.materials } };
    input = { ...input, plan };
  }
  const nonOffice = isNonOfficePitchScenario(plan.scenario);
  const facts = input.allocationBase ? [...input.allocationBase.facts] : collectPitchPageFacts(input, !nonOffice);
  const selection: PitchPageWriting['selection'] = new Map();
  const writing: PitchPageWriting = {
    evidence: { plan, buildings: nonOffice ? [] : buildings, market: nonOffice ? undefined : input.market }, facts, selection,
    engineMode: 'structured', allocations: input.allocationBase?.allocations ?? new Map(), structured: new Map(), chartFallbacks: new Map(), failedPages: new Set(), failureReasons: new Map(),
  };
  const slides = plan.slides.filter(draft => (!input.onlySlideId || draft.id === input.onlySlideId) && !draft.handoffEvidence && !draft.aiEvidence && !draft.locked
    && (isWrittenKind(draft.kind) || acceptsStructuredPage(draft.kind)));
  const office = !nonOffice;
  const sources = sourceTexts(plan, office);
  const pageSources = (page: OutlineSlideDraft) => page.sectionIds?.flatMap(id => {
    const section = sections?.get(id);
    return section ? [publicPitchModelText(section, false).slice(0, 1800)] : [];
  }).slice(0, 3) ?? [];
  const ledger = buildVerifiedFactLedger({ ...input, sourceText: sources.join('\n') });
  const officialChart = (page: OutlineSlideDraft) => office && isOfficialPitchChart(page);
  const aiCharts = (page: OutlineSlideDraft) => page.kind === 'chart-insight' && !officialChart(page)
    || page.kind === 'decision-matrix' && page.variant === 'weighted-bars';
  const canWrite = (page: OutlineSlideDraft) => !officialChart(page)
    && (!office || !outlineEvidenceTopic(page)) && !(office && page.kind === 'cost-waterfall')
    && (!plan.scenario || isScenarioLayout(plan.scenario, page.kind, page.variant) || isWrittenKind(page.kind));
  const tables = pitchGroundingTables(sources, office);
  for (const page of slides.filter(aiCharts)) {
    if (office && !write && page.kind === 'decision-matrix') continue;
    writing.chartFallbacks.set(page.id, chartFallback(page, plan, tables, ledger));
  }
  const finalize = () => {
    if (!input.allocationBase) allocatePageClaims(writing, slides);
    return writing;
  };
  if (!slides.length || !write || plan.modelWithheld || !facts.length && !ledger.facts.length) return finalize();
  const { placeholders } = redactPitchForModel('', !nonOffice);
  const safe = (value: string) => redactPitchForModel(value, !nonOffice, '', placeholders).text;
  const factKey = (fact: PageFact) => JSON.stringify([fact.field, fact.label, fact.value, fact.source.id ?? fact.source.kind, fact.source.name, fact.buildingId]);
  const localFacts = new Map(facts.map(fact => [`${factKey(fact)}:${fact.record}`, fact]));
  const byValue = Map.groupBy(facts, factKey);
  const priorities = slides.map(slide => new Set(preferredPageFields(slide)));
  const usable = collectPublicPitchPageFacts(input, !nonOffice)
    .filter(fact => priorities.some(fields => fields.has(fact.field)))
    .map(fact => {
      const key = factKey(fact);
      const matches = byValue.get(key);
      const previous = localFacts.get(`${key}:${fact.record}`) ?? (matches?.length === 1 ? matches[0] : undefined);
      if (previous) return previous;
      const publicFact = { ...fact, id: `f${facts.length + 1}` };
      facts.push(publicFact);
      return publicFact;
    });
  // Spend the model context on distinct evidence and keep a full local set for fallback.
  const modeled = new Set<string>();
  const modelFacts: { id: string; field: PageField; label?: string; text: string; source: string; record: string }[] = [];
  let length = 0;
  const covered = distinct(usable, fact => `${fact.field}:${fact.source.id ?? fact.source.name}`);
  for (const fact of [...covered, ...usable]) {
    if (fact.value.length > 180 || modeled.has(fact.id)) continue;
    const proposed = {
      id: fact.id, field: fact.field, label: fact.label, text: fact.value, source: fact.source.name, record: fact.record,
    };
    const size = JSON.stringify(proposed).length;
    if (length + size > 12_000) break;
    length += size;
    modeled.add(fact.id);
    modelFacts.push(proposed);
  }
  const provided = new Map(usable.filter(fact => modeled.has(fact.id)).map(fact => [fact.id, fact]));
  const summary = safe(plan.aiSummary ?? plan.clientSummary).split('\n')
    .filter(line => office || !officePitchContent.test(line)).join('\n').slice(0, 400);
  const pending = slides.filter(page => canWrite(page) && safe(page.id) === page.id);
  const referenceSignal = AbortSignal.any([AbortSignal.timeout(3_000), ...(input.signal ? [input.signal] : [])]);
  const references = !plan.privateBrief && pending.length && plan.scenario && input.readReferences
    ? await input.readReferences(plan.scenario, referenceSignal).catch(() => []) : [];
  const kinds = new Map(pending.map(page => [page.id, deepPitchPage(page.kind, page.purpose)]));
  const positions = new Map(plan.slides.map((page, index) => [page.id, index]));
  const related = (previous: OutlineSlideDraft, next: OutlineSlideDraft) => positions.get(next.id)! === positions.get(previous.id)! + 1
    && kinds.get(previous.id) === kinds.get(next.id);
  await runPitchWritingBatches(pitchPageBatches(pending, related), {
    signal: input.signal,
    retryable: isPitchFallbackBody,
    onStart: page => input.onStart?.(page.id),
    onRetry: page => input.onRetry?.(page.id),
    deep: page => kinds.get(page.id) ?? false,
    async attempt(group, signal, deep, retry) {
      const failures = new Map<OutlineSlideDraft, PitchWriteFailureCode>();
      const reject = (page: OutlineSlideDraft, reason: PitchWriteFailureCode = 'fact_guard_rejected') => {
        if (isPitchFallbackBody(page)) failures.set(page, reason);
      };
      const batchFacts = modelFacts.filter(fact => group.some(page => {
        const original = provided.get(fact.id);
        return preferredPageFields(page).includes(fact.field)
          && (!page.buildingId || !original?.buildingId || page.buildingId === original.buildingId);
      }));
      const boundLedger = (page: OutlineSlideDraft) => {
        const building = input.buildings.find(row => row.id === page.buildingId);
        const authorizedIds = page.evidenceIds?.length ? new Set(page.evidenceIds) : undefined;
        return { ...ledger, facts: ledger.facts.filter(fact => fact.modelAllowed !== false && (!authorizedIds || authorizedIds.has(fact.id))
          && (!building || fact.source === 'brief' || fact.source === 'document' || fact.subject === building.name)) };
      };
      const authorized = new Set(group.flatMap(page => boundLedger(page).facts.map(fact => fact.id)));
      const output = await write!({
        stage: 'pages', scenario: plan.scenario, language: plan.language, tone: plan.tone, signal, batch: { deep, retry },
        brief: JSON.stringify({
          summary, storyline: deckStorylineContext(plan, group.map(page => page.id)),
          pages: group.map(page => {
            const { id, kind, variant, title, purpose, customTopic, coreClaim, evidenceIds, manualTitle, manualPurpose } = page;
            const excerpt = pageSources(page);
            const layout = pitchLayoutCatalog[kind];
            const styleReferences = pitchReferenceHints(references, plan.scenario, [title, purpose, customTopic].filter(Boolean).join('\n'), kind);
            return { pageId: id, kind, variant, title: safe(title), purpose: safe(purpose), coreClaim: coreClaim && safe(coreClaim),
              evidenceIds, manualTitle, manualPurpose, customTopic: customTopic && safe(customTopic),
              ...(excerpt.length && { sourceExcerpts: excerpt }),
              ...(styleReferences.length ? { styleReferences } : {}),
              capacity: { slots: layout.slots, charsPerSlot: layout.charsPerSlot,
                ...(isConsultingDiagramKind(kind) && { diagram: consultingDiagramGuidance[kind] }) } };
          }),
          facts: batchFacts,
          factLedger: compactFactLedger({ ...ledger, facts: ledger.facts.filter(fact => authorized.has(fact.id)) }),
          sources,
        }),
      });
      signal.throwIfAborted();
      const parsed = pitchPageSelectionSchema.safeParse(output);
      if (!parsed.success) return new Map(group.filter(isPitchFallbackBody).map(page => [page, output === undefined ? 'model_unavailable' : 'schema_invalid']));
      for (const page of group) {
        const results = parsed.data.pages.filter(item => item && typeof item === 'object' && 'pageId' in item && item.pageId === page.id);
        if (!results.length) {
          reject(page, 'schema_invalid');
          continue;
        }
        const item = pageCopySchema.safeParse(results[0]);
        if (!item.success || results.length > 1) {
          reject(page, 'schema_invalid');
          continue;
        }
        const { factIds = [], pageId, ...copy } = item.data;
        const allowed = preferredPageFields(page);
        const matching = factIds.filter(id => {
          const fact = provided.get(id);
          return fact && allowed.includes(fact.field) && (!page.buildingId || !fact.buildingId || page.buildingId === fact.buildingId);
        });
        if (Object.keys(copy).length) {
          const bound = boundLedger(page);
          const ids = new Set(factIds.filter(id => id.startsWith('fact-')));
          const scoped = ids.size ? { ...bound, facts: bound.facts.filter(fact => ids.has(fact.id)) } : bound;
          if (factIds.length !== matching.length + scoped.facts.filter(fact => ids.has(fact.id)).length) {
            reject(page);
            continue;
          }
          const local = [...scoped.facts.filter(fact => fact.source !== 'document').map(fact => [fact.subject, fact.label, fact.value].filter(Boolean).join('：')),
            ...matching.flatMap(id => {
              const fact = provided.get(id)!;
              return [fact.label ? `${fact.label}：${fact.value}` : fact.value];
            })];
          const originals = !page.evidenceIds?.length ? sources : sources.filter(source => scoped.facts.some(fact =>
            source.includes(fact.value) || fact.subject && source.includes(fact.subject) && source.includes(fact.label)));
          const evidence = [...pageSources(page), ...originals, ...local];
          if (page.manualTitle) delete copy.title;
          if (page.manualPurpose) delete copy.subtitle;
          const written = acceptsStructuredPage(page.kind) && buildStructuredPage(copy, {
            id: pageId, kind: page.kind, variant: page.variant, title: page.title, subtitle: page.manualPurpose ? page.purpose : undefined,
          }, { ledger: scoped, sources: evidence, language: plan.language, internal: nonOffice, allowOfficeTerms: directed });
          if (written) {
            writing.structured.set(pageId, written);
            writing.engineMode = 'ai';
          } else {
            reject(page);
          }
          continue;
        }
        if (matching.length) {
          selection.set(pageId, new Set(matching));
          writing.engineMode = 'ai';
        } else if (factIds.length) reject(page);
      }
      return failures;
    },
    async complete(page, failure) {
      if (failure) {
        writing.failedPages.add(page.id);
        writing.failureReasons.set(page.id, failure);
        writing.fallback = true;
      }
      await input.onPageReady?.(page, writing);
    },
  });
  for (const page of slides) if (!pending.includes(page)) await input.onPageReady?.(page, writing);
  return finalize();
}

function sourceTexts(plan: PitchOutlinePlan, office: boolean) {
  const originals = [plan.prompt, ...(plan.intake?.materials ?? []).filter(material => {
    const name = cleanPitchText(material.name);
    return !name.privateMaterial && !name.redactedContact;
  }).map(material => material.text)];
  const related = originals.join('\n');
  return originals.map(text => publicPitchModelText(text, office, related))
    .map(text => {
      if (office || plan.directorProfile) return text;
      const tables = nonOfficePitchTableSource(text);
      const budgets = text.split('\n').filter(line => pitchBudgetText.test(line) && !tables.includes(line));
      return [tables, ...budgets].join('\n').trim();
    })
    .map(text => text.length <= 7000 ? text : text.slice(0, Math.max(0, text.lastIndexOf('\n', 7000))))
    .filter(text => /[\p{L}\p{N}]/u.test(text)).slice(0, 3);
}

function chartFallback(draft: OutlineSlideDraft, plan: PitchOutlinePlan, tables: ReturnType<typeof pitchGroundingTables>,
  ledger: VerifiedFactLedger): PitchSlide {
  const ids = new Set(draft.evidenceIds);
  const related = ledger.facts.filter(fact => ids.has(fact.id));
  const topics = [draft.title, draft.purpose, draft.coreClaim, draft.customTopic].filter(Boolean).join(' ').normalize('NFKC').toLowerCase();
  const generic = /^(?:季度|期间|类别|阶段|指标|维度|权重|得分|方案|进度|完成情况|结果|数量|人数|金额|period|quarter|category|stage|metric|criteria|weight|score|option|progress|results?|count|amount)$/iu;
  const matches = tables.filter(table => {
    if (ids.size) return related.some(fact => pitchTableReferencesFact(table, fact));
    return [table.section, ...table.headers.slice(1)].some(label => {
      if (!label) return false;
      const topic = label.normalize('NFKC').replace(/\s*\([^()]+\)$/u, '').trim().toLowerCase();
      return !generic.test(topic) && (/\p{Script=Han}{2}/u.test(topic) || /[a-z]{4}/.test(topic)) && topics.includes(topic);
    });
  });
  const [table] = matches;
  if (table && matches.length === 1) {
    const visual = documentVisuals(table.section || draft.title, [{ ...table, kind: 'table' }], plan.language ?? 'zh')
      .find(page => page.kind === draft.kind);
    if (visual) return { ...visual, id: draft.id, title: draft.manualTitle ? draft.title : visual.title };
  }
  if (matches.length === 1 && table.rows.length <= 4 && table.headers.length <= 6) {
    const columns = table.headers.slice(1).map((label, index) => ({ key: `value-${index}`, label }));
    return { id: draft.id, title: draft.title, kind: 'comparison', variant: 'matrix-table',
      rowHeading: table.headers[0], columns, options: table.rows.map(([name, ...values]) => ({
        name, values: Object.fromEntries(values.flatMap((value, index) => value ? [[columns[index].key, value]] : [])),
      })) };
  }
  return pendingEvidencePage(draft, plan.language);
}

function orderedFacts(draft: OutlineSlideDraft, writing: PitchPageWriting, buildings: readonly PitchBuilding[]) {
  const order = preferredPageFields(draft);
  const ranks = new Map(order.map((field, rank) => [field, rank]));
  const chosen = [...(writing.selection.get(draft.id) ?? [])];
  const sourceRanks = { interview: 0, prompt: 1, material: 2, building: 3, market: 3, knowledge: 4 };
  const buildingIds = new Set(buildings.map(row => row.id));
  const topic = [draft.customTopic, authoredOutlinePurpose(draft)].filter(Boolean).join(' ');
  const terms = topic ? [...new Intl.Segmenter('zh', { granularity: 'word' }).segment(topic)]
    .filter(word => word.isWordLike && word.segment.length > 1 && !/^(?:请核对|核对|说明|关键|情况|要点|讨论|请|review|and|the|for|with|outline)$/i.test(word.segment))
    .map(word => word.segment.toLowerCase()) : [];
  const matches = new Map(writing.facts.map(fact => [fact.id, terms.reduce((count, term) =>
    count + Number(`${fact.label ?? ''} ${fact.value}`.toLowerCase().includes(term)), 0)]));
  return writing.facts.filter(fact => (ranks.has(fact.field) || fact.focusOn && ranks.has(fact.focusOn) || Number(matches.get(fact.id)) > 0) && (!fact.buildingId
    || buildingIds.has(fact.buildingId) && (!draft.buildingId || draft.buildingId === fact.buildingId)))
    .sort((a, b) => (matches.get(b.id) ?? 0) - (matches.get(a.id) ?? 0)
      || Number(b.field === 'decision') - Number(a.field === 'decision')
      || (chosen.indexOf(a.id) + 1 || 100) - (chosen.indexOf(b.id) + 1 || 100)
      || (ranks.get(a.field) ?? 99) - (ranks.get(b.field) ?? 99) || sourceRanks[a.source.kind] - sourceRanks[b.source.kind]);
}

const first = (facts: PageFact[], ...fields: PageField[]) => fields.flatMap(field => facts.find(fact => fact.field === field) ?? [])[0];
const recordOf = (facts: PageFact[], source: PageFact) => facts.filter(fact => fact.record === source.record);
const distinct = <T,>(values: T[], key: (item: T) => string) => {
  const seen = new Set<string>();
  return values.filter(item => {
    const id = key(item);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
};
function bilingualHalves(value: string) {
  const halves = value.split(' / ');
  if (halves.length !== 2 || !/\p{Script=Han}/u.test(halves[0])
    || /\p{Script=Han}/u.test(halves[1]) || !/[A-Za-z]{2,}/.test(halves[1])) return;
  return halves;
}

function evidenceSubject(value: string) {
  const line = value.split(' / ')[0].trim();
  if (line.length < 4 || isPitchMetricValue(line) || /[¥$€£\d]/u.test(line.slice(0, 2))) return;
  const chineseSubject = /^(?:已完成|完成|已提交|提交|已上线|已解决|推进|启动|新增|优化|改进|应对|确认|核查|统一|补齐)([^，。；、\d]{4,18})(?:[，。；、\d]|$)/u.exec(line)?.[1]
    ?? /^([^，。；、\d]{4,18}?)(?=已|通过|完成|改为|仍需|未通过|遇到|受阻|延期|超支|失败|低于|高于)/u.exec(line)?.[1];
  if (chineseSubject && /\p{Script=Han}/u.test(chineseSubject)) return chineseSubject;
  const englishSubject = /^(.{4,36}?)(?=\s+(?:is|was|were|has|have|remains?|blocked|delayed|completed|failed|passed|increased|decreased|needs?)\b)/i.exec(line)?.[1];
  if (englishSubject) return englishSubject;
  if (line.length >= 4 && line.length <= 16 && !/[，。；:：]/u.test(line) && !/^(?:各项|工作|已经|再次|部分)/.test(line)) return line;
}

const metricLabels = [
  ['季度营收', 'Quarterly revenue'], ['营收', 'Revenue'], ['收入', 'Revenue'], ['净利润', 'Net profit'],
  ['毛利率', 'Gross margin'], ['同比增长', 'Year-on-year growth'], ['同比下降', 'Year-on-year decline'],
  ['完成率', 'Completion rate'], ['达成率', 'Target attainment'], ['签约量', 'Signings'], ['转化率', 'Conversion rate'],
  ['续约率', 'Renewal rate'], ['成单量', 'Closed orders'],
] as const;

function metricHeading(value: string, language: Parameters<typeof pitchCopy>[0]) {
  const clean = value.replace(/\s*\([^()]+\)\s*$/u, '');
  const pair = metricLabels.find(([zh, en]) => clean === zh || clean.toLowerCase() === en.toLowerCase());
  return pair ? pitchCopy(language, pair[0], pair[1]) : clean;
}

const openHeadings = [
  ['主要成果与依据', 'Outcomes and evidence'], ['主要卡点与应对', 'Blockers and responses'],
  ['当前卡点与影响', 'Constraints and impact'], ['关键指标与实际达成', 'Key performance metrics'],
  ['指标与核对口径', 'Metrics and definitions'], ['风险与处置', 'Risks and responses'],
  ['经验与改进', 'Lessons and improvements'],
] as const;
const confirmationItems: Partial<Record<PageField, ReadonlyArray<readonly [string, string, string, string]>>> = {
  outcome: [
    ['核对实际成果', 'Verify results', '对照本期目标和实际完成量', 'Match actual results to the period targets'],
    ['验收依据', 'Acceptance evidence', '补充验收记录或交付清单', 'Attach sign-off or delivery records'],
  ],
  decision: [
    ['需拍板事项', 'Decision required', '列清需要批准的事项及取舍条件', 'Identify the approval and its trade-offs'],
    ['批准时点', 'Approval timing', '确认审批人与最晚决策日期', 'Confirm the approver and decision deadline'],
  ],
  blocker: [
    ['影响范围', 'Impact', '确认受阻的交付和受影响团队', 'Identify affected deliveries and teams'],
    ['处置与跟进', 'Mitigation', '确定处置负责人和复核节点', 'Assign the response owner and review point'],
  ],
  lesson: [
    ['适用范围', 'Where to apply it', '确认哪些团队适用同一改进做法', 'Identify teams that can adopt the same change'],
    ['改进验证', 'Verify improvement', '明确用哪项结果检验改进是否有效', 'Choose the measure that will test the change'],
  ],
  period: [
    ['工作安排', 'Work plan', '明确交付物、负责人和交接顺序', 'Confirm deliverables, owners and handoff order'],
    ['验收节点', 'Acceptance point', '补充到期时间和验收条件', 'Confirm due dates and acceptance criteria'],
  ],
  resource: [
    ['资源缺口', 'Resource gap', '确认所缺人员或预算及所需时段', 'Confirm the staffing or budget gap and timing'],
    ['审批条件', 'Approval conditions', '说明对交付的影响及可用替代安排', 'State the delivery impact and available alternatives'],
  ],
  action: [
    ['行动负责人', 'Action owner', '将每项行动交给明确的负责人', 'Assign a named owner to each action'],
    ['关闭条件', 'Close-out criteria', '确认提交要求、完成时间和回查方式', 'Confirm what to submit, when and how it will be checked'],
  ],
  member: [
    ['责任分工', 'Responsibilities', '确认各条线的主责人与交付边界', 'Confirm workstream owners and scope'],
    ['交接联系人', 'Handoff contacts', '补充跨团队对接人和升级渠道', 'Name cross-team contacts and escalation routes'],
  ],
  metric: [
    ['统计范围', 'Measurement scope', '注明指标的分母、单位和统计期间', 'Record denominators, units and reporting period'],
    ['核对实际值', 'Verify actuals', '核对原始记录与汇报数值', 'Reconcile reported figures with the underlying records'],
  ],
  option: [
    ['备选方案', 'Available options', '确认可执行的方案及适用条件', 'Confirm viable options and their conditions'],
    ['比较标准', 'Decision criteria', '用同一成本和交付口径比较方案', 'Use the same cost and delivery basis across options'],
  ],
  scope: [
    ['交付范围', 'Scope', '确认本轮交付边界和排除项', 'Agree what is in and out of scope'],
    ['验收标准', 'Acceptance criteria', '明确由哪方验收及判定条件', 'Confirm who signs off and on what criteria'],
  ],
};

function specificPageTitle(draft: OutlineSlideDraft, slide: PitchSlide, language?: Parameters<typeof pitchCopy>[0]) {
  if (draft.manualTitle || draft.customTopic || draft.manualPurpose || draft.title !== draft.purpose) return;
  if (!openHeadings.some(([zh, en]) => [zh, en, `${zh} / ${en}`].includes(draft.title))) return;
  const generic = new Set<PageField>(['decision', 'outcome', 'metric', 'blocker', 'lesson', 'response', 'action', 'evidence', 'impact']);
  const labels = new Set([...generic].map(field => pageFieldLabel(field, language)).concat(pitchCopy(language, '详见', 'See also')));
  const subjects = slide.kind === 'kpi-showcase' ? slide.metrics.map(metric => metric.label)
    : slide.kind === 'key-points' ? slide.points.map(point => point.heading)
    : slide.kind === 'freeform' ? slide.sections.map(section => section.heading) : [];
  const parts = [...new Set(subjects.filter(subject => !labels.has(subject) && subject.length <= 35))].slice(0, 2);
  const title = parts.join(language === 'bilingual' ? ' · ' : pitchCopy(language, '与', ' and '));
  return title.length > 0 && title.length <= 48 ? title : undefined;
}

const allocatable = new Set<PageField>(['decision', 'outcome', 'metric', 'blocker', 'lesson', 'response', 'strategy', 'action',
  'impact', 'need', 'goal', 'evidence', 'commitment', 'challenge', 'consideration', 'benefit', 'task', 'deliverable', 'checkpoint']);

function claimKeys(fact: PageFact, group: PageFact[]) {
  if (!allocatable.has(fact.field)) return [];
  const entity = first(group, 'market', 'project', 'client', 'option', 'stage', 'stream', 'member')?.value ?? '';
  const period = fact.period ?? first(group, 'period')?.value ?? '';
  const metric = isPitchMetricValue(fact.value) ? fact.label ?? fact.field : '';
  return [fact.value, ...(bilingualHalves(fact.value) ?? [])]
    .map(value => JSON.stringify([entity, period, metric, value.normalize('NFKC').trim().toLowerCase()]));
}

function shownFacts(page: PitchSlide, used: Set<PageFact>) {
  let visible: unknown = page;
  if (page.kind === 'market-overview') {
    visible = {
      title: page.title, metrics: page.metrics.slice(0, 4), takeaway: page.takeaway,
      footer: page.sourceNote ?? page.periodLabel,
      detail: page.variant === 'trend-implications' ? page.trends.slice(0, 4) : page.submarkets.slice(0, 5),
    };
  } else if (page.kind === 'executive-summary') {
    const target = page.target ?? page.metrics[2];
    visible = {
      title: page.title, metrics: page.metrics.slice(0, 2), rationale: page.rationale,
      verdict: page.verdict, actions: page.actions, target: target && { label: target.label, value: target.value },
      sourceNote: page.sourceNote,
    };
  }
  const printed = JSON.stringify(visible);
  return [...used].filter(fact => printed.includes(JSON.stringify(fact.value).slice(1, -1)));
}

function allocatePageClaims(writing: PitchPageWriting, slides: OutlineSlideDraft[]) {
  if (slides.length < 2 || !writing.facts.length) return;
  const seen = new Map<string, string>();
  const byRecord = new Map<string, PageFact[]>();
  for (const fact of writing.facts) {
    const row = byRecord.get(fact.record);
    if (row) row.push(fact);
    else byRecord.set(fact.record, [fact]);
  }
  const keys = new Map(writing.facts.map(fact => [fact.id, claimKeys(fact, byRecord.get(fact.record) ?? [])]));
  const priority = (page: OutlineSlideDraft) => {
    if (page.kind === 'kpi-showcase' || page.kind === 'value-proposition') return 0;
    if (page.customTopic || page.manualPurpose || page.id === 'outcomes'
      || page.kind === 'key-points' && preferredPageFields(page).includes('response') && !preferredPageFields(page).includes('decision')) return 1;
    if (page.kind === 'executive-summary') return 3;
    return ['freeform', 'key-points'].includes(page.kind) ? 4 : 2;
  };
  const buildings = writing.evidence.buildings;
  for (const draft of [...slides].sort((a, b) => priority(a) - priority(b))) {
    const blocked = new Map<string, string>();
    for (const [id, claims] of keys) {
      const owner = claims.map(key => seen.get(key)).find(Boolean);
      if (owner) blocked.set(id, owner);
    }
    writing.allocations.set(draft.id, blocked);
    const result = pageFromEvidence(draft, writing, buildings);
    if (!result) continue;
    const { page, used } = result;
    for (const fact of shownFacts(page, used)) {
      for (const key of keys.get(fact.id) ?? []) if (!seen.has(key)) seen.set(key, page.title);
    }
  }
}

function pageFromEvidence(draft: OutlineSlideDraft, writing: PitchPageWriting, buildings: readonly PitchBuilding[]) {
  const language = writing.evidence.plan.language;
  const tr = (zh: string, en: string) => pitchCopy(language, zh, en);
  const pending = tr('待补充', 'To confirm');
  const label = (field: PageField) => pageFieldLabel(field, language);
  const heading = (fact: PageFact) => {
    const provided = fact.label;
    if (fact.source.kind === 'building' || fact.source.kind === 'market' || fact.source.kind === 'knowledge') return provided ?? label(fact.field);
    if (provided && fact.field === 'metric' && provided.length <= 52) return metricHeading(provided, language);
    if (provided && /\p{Script=Han}/u.test(provided) === (language !== 'en')
      && (fact.field === 'spec' || fact.field === 'budget') && provided.length <= 42) return provided;
    return (allocatable.has(fact.field) ? evidenceSubject(fact.value) : undefined) ?? label(fact.field);
  };
  const longCopy = ['timeline', 'team-roster', 'key-points'].includes(draft.kind);
  const compatible = (fact: PageFact, max = longCopy ? 280 : 132) => fact.value.length <= max
    && (language !== 'en' || Boolean(englishPitchCopy(fact.value)));
  const optionRecords = new Set(writing.facts.filter(fact => fact.field === 'option').map(fact => fact.record));
  const considersOptions = draft.kind === 'scenario-options' || draft.kind === 'decision-matrix' || Boolean(draft.customTopic);
  const boundProject = draft.kind === 'project-highlights' && draft.buildingId
    ? buildings.find(row => row.id === draft.buildingId) : undefined;
  if (draft.kind === 'project-highlights' && draft.buildingId && !boundProject) return;
  const projectRecords = new Set(boundProject ? writing.facts.filter(fact =>
    fact.field === 'project' && !fact.buildingId && briefNameKey(fact.value) === briefNameKey(boundProject.name),
  ).map(fact => fact.record) : []);
  const considered = orderedFacts(draft, writing, buildings).filter(fact => compatible(fact)
    && (considersOptions || !optionRecords.has(fact.record))
    && (!boundProject || fact.buildingId === boundProject.id || !fact.buildingId && projectRecords.has(fact.record)));
  const allocated = writing.allocations.get(draft.id);
  const primarySummary = writing.evidence.plan.slides.find(page => page.kind === 'executive-summary');
  const ownDecision = !primarySummary || primarySummary.id === draft.id;
  const facts = considered.filter(fact => !allocated?.has(fact.id) && (ownDecision || fact.field !== 'decision'));
  const bilingual = new Map<string, PageFact>();
  for (const fact of facts) {
    for (const half of bilingualHalves(fact.value) ?? []) bilingual.set(`${fact.field}:${half}`, fact);
  }
  const canonical = (fact: PageFact) => language === 'bilingual' ? bilingual.get(`${fact.field}:${fact.value}`) ?? fact : fact;
  const used = new Set<PageFact>();
  const usedText = new Set<string>();
  const take = (fact?: PageFact, max?: number) => {
    if (!fact || !compatible(fact, max)) return;
    used.add(fact);
    usedText.add(fact.value);
    bilingualHalves(fact.value)?.forEach(half => usedText.add(half));
    return language === 'en' ? englishPitchCopy(fact.value) : fact.value;
  };
  const asNote = (fact: PageFact): Note => {
    const title = heading(fact);
    const body = take(fact)!;
    if (longCopy && (!fact.label || title === fact.value)) return pitchNoteCopy(body, title === fact.value ? label(fact.field) : title);
    return { heading: title === fact.value ? label(fact.field) : title, body };
  };
  const asFact = (fact: PageFact): Fact => ({ label: heading(fact), value: take(fact)! });
  const notes = (list: PageFact[], count: number) => {
    const selected = distinct(list.map(canonical), fact => fact.value)
      .filter(fact => !usedText.has(fact.value) && !bilingualHalves(fact.value)?.some(half => usedText.has(half)))
      .slice(0, count).map(asNote);
    if (!isNonOfficePitchScenario(writing.evidence.plan.scenario) || writing.evidence.plan.slides.length < 2) return selected;
    const grouped: Note[] = [];
    for (const item of selected) {
      const first = grouped.find(note => note.heading === item.heading && note.body.length + item.body.length <= 104);
      if (first) first.body += '\n' + item.body;
      else grouped.push(item);
    }
    return grouped;
  };
  const factList = (list: PageFact[], count: number) => distinct(list.filter(fact => !usedText.has(fact.value)), fact => `${heading(fact)}:${fact.value}`).slice(0, count).map(asFact);
  const field = (row: PageFact[], key: PageField, max?: number) => take(first(row, key), max);
  const value = (row: PageFact[], key: PageField, max?: number) => field(row, key, max) ?? dash;
  const group = (keys: PageField[], max = Infinity) => distinct(facts.filter(fact => keys.includes(fact.field)), fact => fact.record).slice(0, max)
    .map(fact => recordOf(facts, fact));
  const hits = (keys: PageField[]) => facts.filter(fact => keys.includes(fact.field) && !usedText.has(fact.value));
  const sourceNote = (page: PitchSlide) => {
    const meaningful = shownFacts(page, used).filter(fact => fact.source.kind !== 'market' || fact.marketUse);
    const periods = distinct(meaningful.filter(fact => fact.period), fact => fact.period!).map(fact => fact.period!);
    const names = [...new Set(meaningful.map(fact => fact.source.name))].slice(0, 3).map(name => name.slice(0, 50));
    const source = names.length ? [tr('资料', 'Sources'), names.join(' · '), periods.slice(0, 3).join(' / ')].filter(Boolean).join(' · ') : undefined;
    const matching = considered.filter(fact => worthComparing.includes(fact.field) && meaningful.some(item => item.field === fact.field));
    const entityOf = (fact: PageFact) => first(recordOf(considered, fact), 'market', 'project', 'client', 'option', 'stage', 'stream', 'member')?.value;
    const periodOf = (fact: PageFact) => fact.period ?? first(recordOf(considered, fact), 'period')?.value;
    for (const item of matching) {
      const period = periodOf(item);
      const entity = entityOf(item);
      if (['rent', 'asking', 'availability', 'fee', 'outcome'].includes(item.field) && !entity) continue;
      const conflict = matching.find(other => other.field === item.field && other.value !== item.value
        && periodOf(other) === period && entityOf(other) === entity
        && (item.source.kind !== 'building' || other.source.kind !== 'building')
        && (item.label === other.label || ['asking', 'rent', 'budget', 'lease', 'goal', 'availability', 'fee', 'total'].includes(item.field)));
      if (conflict && item.value.length + conflict.value.length < 115) {
        used.add(item);
        used.add(conflict);
        return `${label(item.field)} · ${tr('口径待确认', 'Basis to confirm')} · ${item.source.name.slice(0, 42)} ${item.value} / ${conflict.source.name.slice(0, 42)} ${conflict.value}`;
      }
    }
    return source;
  };
  const base = { id: draft.id, title: draft.title };
  const metricValues = () => hits(['metric', 'outcome', 'rent', 'vacancy', 'area', 'availability'])
    .filter(fact => !optionRecords.has(fact.record) && fact.value.length <= 36 && isPitchMetricValue(fact.value));

  const references = () => {
    const pages = [...new Set(considered.flatMap(fact => allocated?.get(fact.id) ?? []))].slice(0, 2);
    return pages.length ? [{ heading: tr('详见', 'See also'), body: pages.join(' · ') }] : [];
  };
  const extendedInternal = isNonOfficePitchScenario(writing.evidence.plan.scenario) && writing.evidence.plan.slides.length >= 7;
  function openItems(gap: PageField) {
    return (confirmationItems[gap] ?? confirmationItems.evidence ?? confirmationItems.scope ?? []).map(([zh, en, detail, english]) =>
      ({ heading: tr(zh, en), body: tr(detail, english) }));
  }

  function relevantResponses() {
    const pairs = group(['blocker', 'lesson', 'need'], 4).flatMap(row => {
      const issue = first(row, 'blocker', 'lesson', 'need');
      const response = first(row, 'response', 'action', 'strategy');
      if (!issue || !response) return [];
      return [{ issue, response }];
    });
    return distinct(pairs, pair => `${pair.issue.value}:${pair.response.value}`);
  }

  function responseNotes(pairs: ReturnType<typeof relevantResponses>) {
    return pairs.slice(0, 3).map(({ issue, response }) => {
      const subject = take(issue)!;
      const action = take(response)!;
      const title = heading(issue);
      return { heading: title, body: title === subject ? action : `${subject}\n${tr('应对', 'Response')} · ${action}` };
    });
  }

  function fallback(gap: PageField): SlideOf<'freeform' | 'key-points'> {
    used.clear();
    usedText.clear();
    const recordKeys: PageField[] = ['member', 'option', 'stage', 'stream', 'client', 'project', 'market', 'need'];
    const paired = group(recordKeys, 3).flatMap(row => {
      const title = first(row, ...recordKeys);
      if (!title) return [];
      const details = distinct(row.filter(fact => fact !== title && fact.value.length <= 85), fact => fact.value).slice(0, 2);
      if (!details.length) return [];
      return [{ heading: take(title, 68) ?? heading(title), body: details.map(fact => take(fact)!).join(' · ') }];
    });
    const selected = [...paired, ...notes(facts.filter(fact => !usedText.has(fact.value)), 3 - paired.length)];
    const related = references();
    if (extendedInternal && selected.length < 2) {
      return { ...base, kind: 'key-points', variant: 'numbered-brief', points: [
        ...selected, ...openItems(gap), ...related,
      ].slice(0, 4) };
    }
    if (selected.length) selected.push({ heading: label(gap), body: pending });
    else selected.push(...(related.length ? related : [{ heading: label(gap), body: pending }]));
    return { ...base, kind: 'freeform', variant: 'two-column-story', sections: selected };
  }

  function construct(): PitchSlide | undefined {
    const { kind } = draft;
    switch (kind) {
      case 'freeform':
      case 'key-points': {
        const pairs = relevantResponses();
        const paired = isNonOfficePitchScenario(writing.evidence.plan.scenario) && draft.id === 'constraints'
          ? pairs.slice(0, 2).flatMap(({ issue, response }) => [asNote(issue), asNote(response)]) : responseNotes(pairs);
        const selected = [...paired, ...notes(facts, 4 - paired.length)];
        if (!selected.length) return;
        if (facts.every(fact => fact.field === 'focus')) {
          selected.splice(3);
          selected.push({ heading: label(facts[0].focusOn ?? 'evidence'), body: pending });
        }
        if (extendedInternal && selected.length === 1) selected.push(...openItems(preferredPageFields(draft)[0]));
        if (kind === 'freeform' && !paired.length
          && (selected.length > 1 || !isNonOfficePitchScenario(writing.evidence.plan.scenario))) {
          return { ...base, kind, variant: draft.copySource === 'ai' ? draft.variant as SlideOf<'freeform'>['variant'] : 'two-column-story',
            sections: selected };
        }
        if (kind === 'freeform') return { ...base, kind: 'key-points', variant: 'numbered-brief', points: selected };
        return { ...base, kind, variant: draft.variant as SlideOf<'key-points'>['variant'], points: selected };
      }
      case 'executive-summary': {
        const verdict = take(first(facts, 'decision', 'outcome', 'context'));
        const scheduled = new Set(writing.facts.filter(fact => ['task', 'stage', 'stream', 'checkpoint', 'option'].includes(fact.field))
          .map(fact => fact.record));
        const period = hits(['period']).find(fact => !scheduled.has(fact.record) && fact.value.length <= 22);
        const metrics = factList([...metricValues(), ...(period ? [period] : [])], 3);
        const rationale = notes(hits(['outcome', 'blocker', 'lesson', 'context', 'scope', 'goal', 'resource', 'need', 'evidence']), 3);
        const actions = notes(hits(['action', 'decision']), 2);
        const gaps = Number(metrics.length === 0) + Number(rationale.length === 0) + Number(actions.length === 0);
        if (verdict && gaps <= 1) {
          return { ...base, kind, variant: draft.variant as SlideOf<'executive-summary'>['variant'], verdict, metrics, rationale, actions,
            partialEvidence: metrics.length < 2 || rationale.length < 2 || !actions.length ? true : undefined };
        }
        used.clear();
        usedText.clear();
        const decision = first(facts, 'decision', 'outcome', 'context');
        const internal = isNonOfficePitchScenario(writing.evidence.plan.scenario);
        const proof = internal ? first(considered, 'outcome', 'metric') : undefined;
        const available = notes(distinct([decision, proof, ...facts].filter(fact => fact !== undefined), fact => fact.value), 4);
        if (!available.length) return;
        if (!decision && available.length < 4) available.push({ heading: label('decision'), body: pending });
        const related = references();
        if (available.length === 1 && related.length) available.push(...related);
        return internal
          ? { ...base, kind: 'key-points', variant: 'structured-grid', points: available }
          : { ...base, kind: 'freeform', variant: 'two-column-story', sections: available };
      }
      case 'kpi-showcase': {
        const metrics = factList(metricValues(), 4);
        if (!metrics.length) return;
        const period = first(facts, 'period');
        const hasSummary = writing.evidence.plan.slides.some(slide => slide.kind === 'executive-summary');
        const anchor = hasSummary ? period : first(facts, 'decision', 'period', 'outcome');
        return { ...base, kind, variant: draft.variant as SlideOf<'kpi-showcase'>['variant'], metrics,
          conclusion: take(anchor) ?? pending };
      }
      case 'decision-matrix': {
        const conclusion = take(first(facts, 'decision'));
        const pillars = notes(hits(['blocker', 'action', 'need', 'option', 'outcome', 'benefit', 'consideration']), 3);
        if (pillars.length < 3) return;
        return { ...base, kind, variant: 'three-pillar-verdict', conclusion: conclusion ?? pending, pillars };
      }
      case 'timeline': {
        const milestones = group(['checkpoint', 'action', 'task', 'deliverable'], 6).flatMap(row => {
          const task = first(row, 'checkpoint', 'action', 'task', 'deliverable');
          const period = field(row, 'period', 35) ?? field(row, 'timing', 35) ?? field(row, 'end', 35);
          if (!task || !period) return [];
          return [{ ...asNote(task), period }];
        });
        if (!milestones.length) return;
        return { ...base, kind, variant: draft.variant as SlideOf<'timeline'>['variant'], milestones };
      }
      case 'team-roster': {
        const members = group(['member', 'role']).map(row => {
          const credentials = distinct(row.filter(fact => fact.field === 'credential' && compatible(fact, 48)), fact => fact.value)
            .slice(0, 2).map(fact => take(fact)!);
          const roleTag = value(row, 'role', 45);
          const lead = pitchTeamLeadRole.test(roleTag);
          return { name: value(row, 'member', 42), title: value(row, 'job', 52), roleTag, lead: lead || undefined,
            experience: value(row, 'experience', 260), credentials: credentials.length ? credentials : [dash] };
        });
        const named = distinct(members.filter(member => visiblePitchCopy(member.name)), member => member.name);
        const roles = members.filter(member => !visiblePitchCopy(member.name) && !member.lead
          && visiblePitchCopy(member.roleTag) && visiblePitchCopy(member.experience))
          .map(member => ({ ...member, name: member.roleTag, roleTag: dash }));
        const leads = [...named.filter(member => member.lead), ...members.filter(member => member.name === dash && member.lead)];
        const people = [...leads, ...named.filter(member => !member.lead), ...roles].slice(0, 4);
        if (people.length < 3) return;
        return { ...base, kind, variant: draft.variant as SlideOf<'team-roster'>['variant'], members: people,
          governanceNote: take(first(facts, 'governance')), supportNote: take(first(facts, 'support')),
        };
      }
      case 'fee-structure': {
        const rows = group(['stage'], 5).flatMap(row => {
          const stage = field(row, 'stage', 44);
          const fee = field(row, 'fee', 60);
          return stage && fee ? [{ stage, fee, deliverable: value(row, 'deliverable', 62), trigger: value(row, 'trigger', 62) }] : [];
        });
        const stages = distinct(rows, row => row.stage).map(row => rows.some(other => other.stage === row.stage && other.fee !== row.fee)
          ? { ...row, fee: tr('待核对', 'Verify fee') } : row);
        if (stages.length < 2) return;
        const commitments = notes(hits(['commitment']), 3);
        const totalValue = take(first(facts, 'total'), 72);
        return { ...base, kind, variant: draft.variant as SlideOf<'fee-structure'>['variant'], rows: stages,
          basis: take(first(facts, 'basis'), 115), totalLabel: totalValue ? label('total') : undefined, totalValue,
          commitments: commitments.length ? commitments : [{ heading: label('commitment'), body: pending }],
        };
      }
      case 'scenario-options': {
        const decision = take(first(facts, 'decision'), 72);
        const recommendation = first(considered, 'decision')?.value;
        const scenarios = group(['option'], 3).flatMap(row => {
          const name = field(row, 'option', 46);
          if (!name) return [];
          return [{ name, headline: value(row, 'description', 80), metric: value(row, 'metric', 55), timing: field(row, 'timing', 46),
            recommended: recommendation === name || undefined, benefits: [value(row, 'benefit', 84)],
            considerations: [value(row, 'consideration', 84)] }];
        });
        if (scenarios.length < 2) return;
        return { ...base, kind, variant: draft.variant as SlideOf<'scenario-options'>['variant'], scenarios,
          ...(decision && !usedText.has(draft.title) && { subtitle: decision }) };
      }
      case 'case-study': {
        const cases = group(['client'], 4);
        const records = cases.flatMap(row => {
          const client = field(row, 'client', 70);
          const highlight = field(row, 'outcome', 100);
          return client && highlight
            ? [{ row, client, highlight, location: value(row, 'location', 60), service: value(row, 'scope', 70), scale: value(row, 'area', 50) }]
            : [];
        });
        if (!records.length) return;
        const editorial = draft.variant === 'editorial-case' && records.find(({ row }) => {
          const challenge = first(row, 'challenge');
          const strategy = first(row, 'strategy');
          return challenge && strategy && compatible(challenge) && compatible(strategy);
        });
        const featured = editorial || records[0];
        return { ...base, kind, variant: editorial ? 'editorial-case' : 'track-record',
          ...(editorial ? { image: colliersDefaultMedia('brand-rings') }
            : records.length > 1 && { records: records.map(({ client, highlight, location, service, scale }) => ({ client, highlight, location, service, scale })) }),
          client: featured.client, outcome: featured.highlight,
          facts: [{ label: label('location'), value: featured.location }, { label: label('scope'), value: featured.service },
            { label: label('area'), value: featured.scale }],
          challenge: value(featured.row, 'challenge'), strategy: value(featured.row, 'strategy'),
        };
      }
      case 'workstream-roadmap': {
        const tasks = group(['task'], 12).flatMap(row => {
          const task = field(row, 'task', 60), name = field(row, 'stream', 46), period = field(row, 'period', 38);
          return task && name && period ? [{ task, name, period, end: field(row, 'end', 38), ordinal: Number(first(row, 'period')!.id.slice(1)) }] : [];
        });
        const sourceOrder = [...tasks].sort((a, b) => a.ordinal - b.ordinal);
        const periods = [...new Set(sourceOrder.flatMap(({ period, end }) => end ? [period, end] : [period]))].slice(0, 6);
        // Lexical sort is chronological only for ISO dates and ISO-style quarter keys.
        if (periods.every(period => /^\d{4}-(?:Q[1-4]|\d{2}(?:-\d{2})?)$/.test(period))) periods.sort();
        const streams = [...new Set(tasks.map(({ name }) => name))].slice(0, 4).flatMap(name => {
          const timed = tasks.filter(task => task.name === name && periods.includes(task.period) && (!task.end || periods.includes(task.end))).slice(0, 3)
            .flatMap(({ task, period, end }) => {
              const start = periods.indexOf(period);
              const finish = end ? periods.indexOf(end) : start;
              return finish < start ? [] : [{ label: task, start, span: finish - start + 1 }];
            });
          return timed.length ? [{ name, tasks: timed }] : [];
        });
        if (periods.length < 3 || streams.length < 2) return;
        const checkpoint = first(facts, 'checkpoint');
        return { ...base, kind, variant: draft.variant as SlideOf<'workstream-roadmap'>['variant'], periods, streams,
          checkpoint: checkpoint ? asFact(checkpoint) : undefined };
      }
      case 'market-overview': {
        const quarter = writing.evidence.market?.quarterLabel ?? writing.evidence.plan.quarterLabel;
        const marketFacts = facts.filter(fact => fact.source.kind !== 'building');
        const baseMetrics = marketFacts.filter(fact => fact.field === 'metric');
        const metrics = distinct(baseMetrics, fact => `${heading(fact)}:${fact.value}`).slice(0, 4).map(fact => ({
          label: fact.period && fact.period !== quarter ? `${heading(fact)} · ${fact.period}` : heading(fact), value: take(fact)!,
        }));
        const submarkets = group(['market'], 5).flatMap(row => {
          const item = first(row, 'market');
          const name = take(item, 65);
          if (!name) return [];
          return [{ name: item?.period && item.period !== quarter ? `${name} · ${item.period}` : name,
            rent: value(row, 'rent', 55), vacancy: value(row, 'vacancy', 55), supply: value(row, 'supply', 55),
            signal: value(row, 'impact', 65),
          }];
        });
        const trends = distinct(marketFacts.filter(fact => fact.field === 'trend'), fact => fact.value).slice(0, 4).map(fact => ({
          trend: take(fact)!, impact: field(recordOf(marketFacts, fact), 'impact', 60) ?? heading(fact),
        }));
        if (metrics.length < 3 || submarkets.length < 2 || trends.length < 2) return;
        return { ...base, kind, variant: draft.variant as SlideOf<'market-overview'>['variant'],
          periodLabel: quarter ?? take(first(facts, 'period'), 55), metrics, submarkets, trends,
          takeaway: take(first(facts, 'decision'), 94) ?? pending };
      }
      case 'project-highlights': {
        const namedRecords = facts.filter(fact => fact.field === 'project' && fact.source.kind !== 'building');
        const [mentioned] = namedRecords;
        const row = boundProject ?? (mentioned ? buildings.find(row => briefNameKey(row.name) === briefNameKey(mentioned.value)) : buildings[0]);
        const projectName = take(mentioned ?? facts.find(fact => fact.field === 'project' && fact.buildingId === row?.id), 65);
        const hasSeveralProjects = new Set(namedRecords.map(fact => briefNameKey(fact.value))).size > 1;
        const sourceFacts = facts.filter(fact => fact.buildingId ? fact.buildingId === row?.id
          : !hasSeveralProjects || fact.record === mentioned?.record);
        const positioning = take(first(sourceFacts, 'positioning', 'context'), 90);
        const specs = factList(sourceFacts.filter(fact => ['location', 'spec', 'area', 'availability', 'rent', 'asking', 'vacancy'].includes(fact.field)
          && compatible(fact, 65)), 4);
        const highlights = sourceFacts.filter(fact => fact.field === 'strength' && !usedText.has(fact.value)).slice(0, 4).map(fact => {
          const details = field(recordOf(sourceFacts, fact), 'description', 95);
          return details ? { heading: take(fact, 48) ?? label('strength'), body: details }
            : asNote(fact);
        });
        if (!projectName || specs.length < 3 || highlights.length < 3) return;
        return { ...base, kind, variant: draft.variant as SlideOf<'project-highlights'>['variant'], projectName, positioning: positioning ?? pending,
          specs, highlights, image: row?.photoSrc ? { src: row.photoSrc, alt: row.name } : colliersDefaultMedia('brand-rings') };
      }
      case 'value-proposition': {
        const pairs = relevantResponses();
        const pillars = group(['strength'], 3).flatMap(row => {
          const heading = field(row, 'strength', 45), body = field(row, 'description', 100);
          return heading && body ? [{ heading, body, stat: value(row, 'metric', 46) }] : [];
        });
        if (pairs.length < 3 || pillars.length < 3) {
          used.clear();
          usedText.clear();
          const selected = responseNotes(pairs);
          if (!selected.length) return;
          return { ...base, kind: 'key-points', variant: 'anchor-split', points: [...selected, ...notes(hits(['impact', 'blocker', 'response', 'lesson', 'action']), 4 - selected.length)] };
        }
        const demands = pairs.map(({ issue, response }) => ({ need: take(issue)!, response: take(response)! }));
        return { ...base, kind, variant: draft.variant as SlideOf<'value-proposition'>['variant'],
          clientContext: take(first(facts, 'context', 'scope', 'goal'), 110) ?? dash, demands, pillars,
          commitment: take(first(facts, 'commitment'), 110) ?? pending };
      }
    }
  }

  if (!isWrittenKind(draft.kind)) return;
  const gap = ['freeform', 'key-points'].includes(draft.kind) ? preferredPageFields(draft)[0] : gaps[draft.kind];
  let authored = construct() ?? fallback(gap);
  const manual = authoredOutlinePurpose(draft);
  if (manual && !usedText.has(manual) && manual !== authored.subtitle
    && (!isNonOfficePitchScenario(writing.evidence.plan.scenario) || !officePitchContent.test(manual))) {
    const note = { heading: tr('本页要点', 'Discussion point'), body: manual };
    if (authored.kind === 'freeform') authored = { ...authored, sections: [note, ...authored.sections].slice(0, 4) };
    else if (authored.kind === 'key-points') authored = { ...authored, points: [note, ...authored.points].slice(0, 6) };
    else authored = { ...authored, subtitle: manual };
  }
  const title = specificPageTitle(draft, authored, language);
  if (title) authored = { ...authored, title };
  const gapNote = authored.kind === 'executive-summary' && (!authored.metrics.length || !authored.actions.length || !authored.rationale.length)
    ? tr('待核验：', 'Verify: ') + label(!authored.metrics.length ? 'metric' : !authored.rationale.length ? 'evidence' : 'action')
    : undefined;
  return { page: { ...authored, sourceNote: [sourceNote(authored), gapNote].filter(Boolean).join(' · ') || undefined }, used };
}

export function writePitchPage(
  draft: OutlineSlideDraft, writing: PitchPageWriting, buildings?: readonly PitchBuilding[], recordMarket?: RecordPitchMarketUse,
  markAi?: (pageId: string) => void,
): PitchSlide | undefined {
  if (draft.handoffEvidence || draft.aiEvidence) return;
  const structured = writing.structured.get(draft.id);
  if (structured) {
    structured.marketUses.forEach(use => recordMarket?.(use));
    markAi?.(draft.id);
    const source = structured.marketUses.length
      ? pitchCopy(writing.evidence.plan.language, '高力国际正式季度数据', 'Colliers official quarterly data') : undefined;
    return { ...structured.page, sourceNote: [source, structured.page.sourceNote].filter(Boolean).join(' · ') || undefined };
  }
  if (writing.chartFallbacks.has(draft.id)) return writing.chartFallbacks.get(draft.id);
  if (!isWrittenKind(draft.kind)) return;
  const eligible = isNonOfficePitchScenario(writing.evidence.plan.scenario) ? [] : buildings ?? writing.evidence.buildings;
  const result = pageFromEvidence(draft, writing, eligible);
  if (!result) return;
  const page = pitchSlideSchema.parse(writing.evidence.plan.language === 'en' ? ensureEnglishPitchContent(result.page) : result.page);
  if (recordMarket || markAi) {
    for (const fact of shownFacts(page, result.used)) {
      if (fact.marketUse) recordMarket?.(fact.marketUse);
      if (writing.selection.get(page.id)?.has(fact.id)) markAi?.(page.id);
    }
  }
  return page;
}

export async function translateDocumentPages(slides: PitchSlide[], sources: ReadonlyMap<string, MarkdownTranslationSource>,
  write?: PitchEngineOptions['write'], manualTitles?: ReadonlySet<string>) {
  const bilingual = [...sources.values()].some(source => source.target);
  if (!write) return { slides, generation: { engineMode: 'structured' as const, ...(bilingual && { fallback: true as const }) } };
  const translatable = (slide: PitchSlide) => bilingual || slide.kind === 'cover' || slide.kind === 'freeform' || slide.kind === 'key-points';
  type TranslationInput = MarkdownTranslationSource & { pageId: string };
  const batches: { target: 'en' | 'zh'; pages: TranslationInput[] }[] = [];
  let batch: TranslationInput[] = [];
  let target: 'en' | 'zh' = 'en';
  let size = 0;
  for (const slide of slides) {
    const source = sources.get(slide.id);
    if (!source || slide.locked || !translatable(slide)) continue;
    if (bilingual && hasDocumentRule(source.title + '\n' + source.body)) continue;
    const { text: title, placeholders } = redactPitchForModel(source.title, false, source.body);
    const body = redactPitchForModel(source.body, false, source.title, placeholders).text;
    if (!withoutPitchPlaceholders(title).trim() || !withoutPitchPlaceholders(body).trim()) continue;
    const page = { pageId: slide.id, title, body, target: source.target };
    const length = JSON.stringify(page).length;
    if (length > 12_000) continue;
    const nextTarget = source.target ?? 'en';
    if (batch.length && (nextTarget !== target || size + length > 12_000 || batch.length === 30)) {
      batches.push({ target, pages: batch });
      batch = [];
      size = 0;
    }
    target = nextTarget;
    batch.push(page);
    size += length;
  }
  if (batch.length) batches.push({ target, pages: batch });
  const fallback = { slides, generation: { engineMode: 'structured' as const, fallback: true as const } };
  if (!batches.length) return fallback;
  try {
    const results = await Promise.all(batches.map(async ({ target, pages }) => {
      try {
        const output = pitchDocumentTranslationSchema.parse(await write({
          stage: 'document-translation', scenario: 'general-document', language: target,
          brief: JSON.stringify({ pages: pages.map(({ pageId, title, body }) => ({ pageId, title, body })) }),
        }));
        const requested = new Set(pages.map(({ pageId }) => pageId));
        if (new Set(output.pages.map(({ pageId }) => pageId)).size !== output.pages.length
          || output.pages.some(({ pageId }) => !requested.has(pageId))) return [];
        return output.pages;
      } catch { return []; }
    }));
    const requested = new Map(batches.flatMap(({ pages }) => pages.map(page => [page.pageId, page] as const)));
    const translations = new Map(results.flat().map(page => [page.pageId, page]));
    const translatedCopy = (value: string, source: string, max: number, locale: 'en' | 'zh') => {
      if (!(locale === 'zh' ? /\p{Script=Han}/u : /[a-z]/i).test(value)) return;
      if (bilingual && hasDocumentRule(value)) return;
      const boundary = { language: locale, propertyEvidence: source } as const;
      return value.trim() === source.trim()
        ? safeRefinedText(value, '', max, source, boundary)
        : safeRefinedText(value, source, max, undefined, boundary);
    };
    const translatedPages = new Set<string>();
    let addedPages = 0;
    const result = slides.flatMap((slide): PitchSlide[] => {
      const source = requested.get(slide.id);
      const copy = translations.get(slide.id);
      if (!source || !copy || !translatable(slide)) return [slide];
      const target = source.target ?? 'en';
      const keepTitle = manualTitles?.has(slide.id) && (!bilingual || slide.kind === 'cover');
      const title = keepTitle ? slide.title : translatedCopy(withoutPitchPlaceholders(copy.title), withoutPitchPlaceholders(source.title), 100, target);
      const body = translatedCopy(withoutPitchPlaceholders(copy.body), withoutPitchPlaceholders(source.body), 240, target);
      if (!title || !body) return [slide];
      if (bilingual) {
        if (slide.kind === 'cover') {
          if (keepTitle && source.title === source.body) return [slide];
          translatedPages.add(slide.id);
          const merge = (original?: string) => [original, body].filter(Boolean).join('\n');
          return [{ ...slide, title: keepTitle ? slide.title : slide.title + ' / ' + title,
            ...(source.title !== source.body && { subtitle: merge(slide.subtitle), speakerNotes: merge(slide.speakerNotes) }) }];
        }
        if (slides.length + addedPages >= MAX_PITCH_OUTLINE_PAGES) return [slide];
        addedPages++;
        const id = `${slide.id}-${target}`;
        translatedPages.add(id);
        return [slide, { id, title, speakerNotes: body, kind: 'freeform',
          variant: 'two-column-story', sections: [{ heading: dash, body }] }];
      }
      translatedPages.add(slide.id);
      if (slide.kind === 'cover') return [{ ...slide, title, ...(source.title !== source.body && { subtitle: body, speakerNotes: body }) }];
      const notes = [{ heading: dash, body }];
      const base = { title, speakerNotes: body };
      return [slide.kind === 'freeform' ? { ...slide, ...base, sections: notes }
        : slide.kind === 'key-points' ? { ...slide, ...base, points: notes } : slide];
    });
    if (!translatedPages.size) return fallback;
    return { slides: result, generation: { engineMode: 'ai' as const,
      pageSources: Object.fromEntries([...translatedPages].map(id => [id, 'ai' as const])),
      ...(translatedPages.size < sources.size && { fallback: true as const }) } };
  } catch {
    return fallback;
  }
}
