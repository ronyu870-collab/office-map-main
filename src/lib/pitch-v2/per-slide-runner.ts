import { paginateCandidatePages } from './candidate-pages';
import { failedPitchSlide } from './classic-generation';
import { pitchOutlinePlanSchema, type PitchOutlinePlan } from './outline-types';
import { pitchDeckSchema, type PitchDeck } from './types';
import { pitchMediaIdentity, pitchSlideImageUrls } from './image-source';
import { pitchFallbackPageIds, type PitchGenerationProgress } from './generation-stream';
import { canRegeneratePitchSlide } from './regenerate';
import { z } from 'zod';

export const slideRequest = z.strictObject({
  jobId: z.uuid().optional(),
  jobPageCount: z.number().int().min(1).max(120).optional(),
  index: z.number().int().min(0).max(119),
  pageId: z.string().regex(/^[\w.-]{1,100}$/),
  title: z.string().trim().min(1).max(120),
  source: z.string().trim().min(1).max(6000),
  storyline: z.string().max(500).optional(),
  language: z.enum(['zh', 'en', 'bilingual']).default('zh'),
});
export const slideCopy = z.strictObject({
  title: z.string().trim().min(1).max(120),
  points: z.array(z.strictObject({
    heading: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(300),
  })).min(1).max(5),
});
export type SlideRequest = z.infer<typeof slideRequest>;
export type SlideResult = Pick<SlideRequest, 'index' | 'pageId'> & (
  { copy: z.infer<typeof slideCopy>; generationStatus?: undefined }
  | { generationStatus: 'failed'; failureMessage: string }
);
type Generate = (request: SlideRequest, signal: AbortSignal) => Promise<SlideResult>;

class RejectedSlide extends Error {}
export function createSlideGenerator(authenticatedFetch: typeof fetch): Generate {
  return async (page, signal) => {
    const response = await authenticatedFetch('/api/intelligence/pitch/v2/generate-slide', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(page), signal,
    });
    if (!response.ok) {
      if (response.status < 500) throw new RejectedSlide('SLIDE_DENIED_' + response.status);
      throw new Error('SLIDE_UNAVAILABLE');
    }
    return response.json();
  };
}

/** Zero-based indices belong to a single draft revision. Save callbacks serialize cloud CAS updates. */
async function runSlideCopies(input: {
  pages: readonly SlideRequest[];
  jobId?: string;
  completed?: readonly number[];
  concurrency?: number;
  retries?: number;
  signal?: AbortSignal;
  generate: Generate;
  checkpoint: (result: SlideResult) => Promise<void>;
}) {
  const pages = z.array(slideRequest).max(120).parse(input.pages);
  const concurrency = z.number().int().min(1).max(3).parse(input.concurrency ?? 2);
  const retries = z.number().int().min(0).max(2).parse(input.retries ?? 1);
  const completed = new Set(input.completed);
  const indexes = new Set(pages.map(page => page.index));
  if (indexes.size !== pages.length || new Set(pages.map(page => page.pageId)).size !== pages.length
    || [...completed].some(index => !indexes.has(index))) throw new Error('INVALID_DRAFT_INDEX');
  const jobId = input.jobId ?? globalThis.crypto.randomUUID();
  const pending = pages.filter(page => !completed.has(page.index));
  const controller = new AbortController();
  const signal = input.signal ? AbortSignal.any([input.signal, controller.signal]) : controller.signal;
  let writes = Promise.resolve();
  async function worker() {
    while (pending.length) {
      signal.throwIfAborted();
      const page = pending.shift()!;
      for (let attempt = 0; ; attempt++) {
        let result: SlideResult;
        try {
          result = await input.generate({ ...page, jobId, jobPageCount: pages.length }, signal);
          if (result.pageId !== page.pageId || result.index !== page.index) throw new Error('WRONG_SLIDE');
          if (result.generationStatus === 'failed') {
            result = { pageId: page.pageId, index: page.index, generationStatus: 'failed',
              failureMessage: z.string().min(1).max(500).parse(result.failureMessage) };
          } else result = { pageId: page.pageId, index: page.index, copy: slideCopy.parse(result.copy) };
        } catch (error) {
          signal.throwIfAborted();
          if (error instanceof RejectedSlide || attempt === retries) throw error;
          continue;
        }
        // Commit complete results even if disconnected while an earlier write was in flight.
        writes = writes.then(async () => {
          await input.checkpoint(result);
          completed.add(page.index);
        });
        await writes;
        break;
      }
    }
  }
  await Promise.allSettled(Array.from({ length: concurrency }, () => worker().catch(error => controller.abort(error))));
  signal.throwIfAborted();
  return [...completed].sort((a, b) => a - b);
}

export const plannedSlideRequest = z.strictObject({
  plan: pitchOutlinePlanSchema,
  jobId: z.uuid().optional(),
  attempt: z.literal(2).optional(),
  index: z.number().int().min(0).max(119),
  pageId: z.string().trim().min(1).max(128),
  used: z.array(z.string().max(1024)).max(1200),
  retained: z.array(z.string().max(128)).max(120).optional(),
  prior: z.strictObject({
    sourceReceipt: z.string().max(65536), sourceRecordId: z.uuid(), slideIds: z.array(z.string().max(128)).max(120),
    preserveScope: z.literal(true).optional(),
  }).optional(),
}).refine(({ plan, index, pageId, retained = [] }) => plan.slides[index]?.id === pageId
  && !retained.includes(pageId) && new Set(retained).size === retained.length
  && retained.every(id => plan.slides.some(page => page.id === id)));
export type PlannedSlideRequest = z.infer<typeof plannedSlideRequest>;

export const preparePitchRegenerationRequest = z.strictObject({
  operation: z.literal('prepare-regeneration'), plan: pitchOutlinePlanSchema, retainedDeck: pitchDeckSchema,
});

/** Recover a failed placeholder by asking the authorized page generator to replay the original outline. */
export async function retryPlannedPitchPage(input: {
  plan: PitchOutlinePlan; deck: PitchDeck; pageId: string; jobId?: string; signal: AbortSignal;
  generate: (request: PlannedSlideRequest, signal: AbortSignal) => Promise<unknown>;
}) {
  const { deck, pageId, jobId, signal } = input;
  const target = deck.slides.find(page => page.id === pageId);
  if (target?.generationStatus !== 'failed' || target.locked) throw new Error('本页不能重新生成。');
  const plan = paginateCandidatePages(pitchOutlinePlanSchema.parse({
    ...input.plan, modelWithheld: deck.modelWithheld ?? input.plan.modelWithheld, privateBrief: deck.privateBrief ?? input.plan.privateBrief,
  }));
  const index = plan.slides.findIndex(page => page.id === pageId);
  if (index < 0) throw new Error('原大纲中找不到此页，请返回大纲核对。');
  for (const candidate of plan.candidates) delete candidate.photoSrc;
  const other = deck.slides.filter(page => page.id !== pageId);
  const prior = deck.sourceReceipt && deck.sourceRecordId ? {
    sourceReceipt: deck.sourceReceipt, sourceRecordId: deck.sourceRecordId,
    slideIds: other.filter(page => page.generationStatus !== 'failed').map(page => page.id),
  } : undefined;
  const used = [...new Set(other.flatMap(pitchSlideImageUrls).map(pitchMediaIdentity))];
  const page = pitchDeckSchema.parse(await input.generate({ plan, pageId, index, jobId, prior, used }, signal));
  signal.throwIfAborted();
  const [updated] = page.slides;
  if (page.slides.length !== 1 || updated.id !== pageId || Boolean(page.sourceRecordId) !== Boolean(page.sourceReceipt)
    || prior && (page.sourceRecordId !== prior.sourceRecordId || !page.sourceReceipt)) throw new Error('本页来源无法核对，当前稿件已保留。');
  if (updated.generationStatus === 'failed' || pitchFallbackPageIds(page).includes(pageId)) return deck;
  const fallbackPageIds = pitchFallbackPageIds(deck).filter(id => id !== pageId);
  const pageSources = { ...deck.generation?.pageSources, [pageId]: page.generation?.pageSources?.[pageId] ?? 'structured' as const };
  return pitchDeckSchema.parse({ ...deck, slides: deck.slides.map(slide => slide.id === pageId ? updated : slide),
    sourceReceipt: page.sourceReceipt, sourceRecordId: page.sourceRecordId,
    restrictedSource: deck.restrictedSource ?? page.restrictedSource,
    generation: { ...deck.generation, engineMode: Object.values(pageSources).includes('ai') ? 'ai' : 'structured',
      pageSources, fallbackPageIds, fallback: fallbackPageIds.length > 0 },
  });
}

/** Keep locked and source pages at their existing positions, even when the edited outline omits them. */
export function orderPitchRegeneration(plan: PitchOutlinePlan, deck: PitchDeck, origin?: PitchOutlinePlan) {
  const retained = new Map(deck.slides.flatMap((page, index) => canRegeneratePitchSlide(page) ? [] : [[index, page] as const]));
  if (!retained.size) return plan;
  const retainedIds = new Set([...retained.values()].map(page => page.id));
  const changed = plan.slides.filter(page => !retainedIds.has(page.id));
  const total = retained.size + changed.length;
  if ([...retained.keys()].some(index => index >= total)) {
    throw new Error('新版页数不足以保留锁页位置，请补足大纲页数或解锁相应页面。');
  }
  let cursor = 0;
  const slides = Array.from({ length: total }, (_, index) => {
    const page = retained.get(index);
    if (!page) return changed[cursor++];
    const old = origin?.slides.find(slide => slide.id === page.id) ?? plan.slides.find(slide => slide.id === page.id);
    return { ...old, id: page.id, title: page.title, kind: old?.kind ?? page.kind, variant: old?.variant ?? page.variant, locked: true,
      purpose: old?.purpose ?? page.title.slice(0, 300) };
  });
  return pitchOutlinePlanSchema.parse({ ...plan, slides,
    ...(deck.privateBrief && { privateBrief: true }), ...(deck.modelWithheld && { modelWithheld: true }) });
}

function isTransientSlideFailure(error: unknown) {
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    return error.status >= 500 && error.status <= 599;
  }
  return error instanceof TypeError || error instanceof Error && error.name === 'TimeoutError';
}

/** Each request is independent. Serialize the signed source chain, media reservations and cloud revision. */
export async function runPitchDeckPages(input: {
  plan: PitchOutlinePlan;
  jobId?: string;
  resume?: PitchDeck;
  retainedDeck?: PitchDeck;
  retryPageIds?: ReadonlySet<string>;
  signal: AbortSignal;
  generate: (page: PlannedSlideRequest, signal: AbortSignal) => Promise<unknown>;
  checkpoint: (deck: PitchDeck, index: number) => Promise<void>;
  onProgress?: (event: PitchGenerationProgress) => void;
}) {
  const { signal, onProgress } = input;
  const jobId = input.jobId ?? globalThis.crypto.randomUUID();
  const plan = paginateCandidatePages(pitchOutlinePlanSchema.parse(input.plan));
  // Server re-reads these projections from the authorized catalog.
  for (const candidate of plan.candidates) delete candidate.photoSrc;
  let deck = input.resume && pitchDeckSchema.parse(input.resume);
  if (deck?.slides.some((slide, index) => plan.slides[index]?.id !== slide.id)) throw Error('INVALID_DRAFT_INDEX');
  const retained = new Map(input.retainedDeck?.slides.map(slide => [slide.id, slide]));
  const fallbackIds = new Set(deck ? pitchFallbackPageIds(deck) : []);
  const pageSources = { ...deck?.generation?.pageSources };
  onProgress?.({ type: 'outline_ready', outline: plan });
  const ready = (snapshot: PitchDeck, index: number) => {
    const slide = snapshot.slides[index];
    onProgress?.({ type: 'slide_ready', slide, index, total: plan.slides.length, slideId: slide.id,
      source: snapshot.generation?.pageSources?.[slide.id] ?? 'structured', fallback: fallbackIds.has(slide.id) });
  };
  if (deck) for (let i = 0; i < deck.slides.length; i++) ready(deck, i);
  for (let index = 0; index < plan.slides.length; index++) {
    signal.throwIfAborted();
    const draft = plan.slides[index];
    const pageId = draft.id;
    const kept = retained.get(pageId);
    const existing = deck?.slides[index];
    if (existing && (kept || !input.retryPageIds?.has(pageId))) continue;
    const binding = deck?.sourceReceipt ? deck : input.retainedDeck;
    const prior = binding?.sourceReceipt && binding.sourceRecordId ? {
      sourceRecordId: binding.sourceRecordId, sourceReceipt: binding.sourceReceipt,
      slideIds: [...new Set([...retained.keys(), ...(deck?.slides ?? []).filter(page => page.generationStatus !== 'failed').map(page => page.id)])],
      preserveScope: input.retainedDeck?.sourceReceipt ? true as const : undefined,
    } : undefined;
    let result: PitchDeck | undefined;
    if (!kept) {
      const used = [...new Set([...retained.values(), ...(deck?.slides ?? [])].filter(page => page.id !== pageId)
        .flatMap(pitchSlideImageUrls).map(pitchMediaIdentity))];
      const request = { plan, index, pageId, jobId, used, prior, retained: retained.size ? [...retained.keys()] : undefined };
      onProgress?.({ type: 'slide_writing', slideId: pageId });
      let raw: unknown;
      for (const attempt of [1, 2] as const) {
        try {
          raw = await input.generate({ ...request, attempt: attempt === 2 ? attempt : undefined }, signal);
          signal.throwIfAborted();
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (!isTransientSlideFailure(error)) throw error;
          if (attempt === 1) onProgress?.({ type: 'slide_retrying', slideId: pageId });
          else raw = { title: plan.title, themeId: plan.themeId, language: plan.language, scenario: plan.scenario, tone: plan.tone,
            handoffFingerprint: plan.handoffFingerprint, sourceReceipt: prior?.sourceReceipt, sourceRecordId: prior?.sourceRecordId,
            slides: [failedPitchSlide(draft, plan.language, error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'model')] };
        }
      }
      result = pitchDeckSchema.parse(raw);
      if (result.slides.length !== 1 || result.slides[0].id !== pageId
        || prior && (result.sourceRecordId !== prior.sourceRecordId || !result.sourceReceipt)) throw Error('WRONG_SLIDE');
    }
    const page = kept ?? result!.slides[0];
    const slides = [...deck?.slides ?? []];
    slides[index] = page;
    if (page.generationStatus === 'failed' || result?.generation?.fallbackPageIds?.includes(pageId)
      || kept && input.retainedDeck?.generation?.fallbackPageIds?.includes(pageId)) fallbackIds.add(pageId);
    else fallbackIds.delete(pageId);
    pageSources[pageId] = (kept ? input.retainedDeck?.generation : result?.generation)?.pageSources?.[pageId] ?? 'structured';
    const fallbackPageIds = [...fallbackIds];
    deck = pitchDeckSchema.parse({ ...input.retainedDeck, title: plan.title, themeId: plan.themeId, language: plan.language,
      scenario: plan.scenario, tone: plan.tone, ...deck, ...result, slides,
      clientLogo: input.retainedDeck?.clientLogo ?? deck?.clientLogo ?? result?.clientLogo,
      restrictedSource: input.retainedDeck?.restrictedSource ?? deck?.restrictedSource ?? result?.restrictedSource,
      privateBrief: plan.privateBrief ?? input.retainedDeck?.privateBrief ?? deck?.privateBrief ?? result?.privateBrief,
      modelWithheld: plan.modelWithheld ?? input.retainedDeck?.modelWithheld ?? deck?.modelWithheld ?? result?.modelWithheld,
      generation: { engineMode: Object.values(pageSources).includes('ai') ? 'ai' : 'structured',
        pageSources, fallbackPageIds, fallback: !!fallbackPageIds.length, targetPageCount: plan.slides.length } });
    await input.checkpoint(deck, index);
    ready(deck, index);
  }
  signal.throwIfAborted();
  if (!deck) throw Error('INVALID_DRAFT_INDEX');
  return deck;
}

type PlannedRun = Parameters<typeof runPitchDeckPages>[0];
type CopyRun = Parameters<typeof runSlideCopies>[0];

// Planned pages need ordered media reservations and revision receipts. Standalone copy jobs can run concurrently.
export function runPerSlide(input: PlannedRun): Promise<PitchDeck>;
export function runPerSlide(input: CopyRun): Promise<number[]>;
export function runPerSlide(input: PlannedRun | CopyRun) {
  return 'plan' in input ? runPitchDeckPages(input) : runSlideCopies(input);
}
