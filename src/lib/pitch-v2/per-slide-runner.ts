import { paginateCandidatePages } from './candidate-pages';
import { pitchOutlinePlanSchema, type PitchOutlinePlan } from './outline-types';
import { pitchDeckSchema, type PitchDeck } from './types';
import { pitchMediaIdentity, pitchSlideImageUrls } from './image-source';
import type { PitchGenerationProgress } from './generation-stream';
import { z } from 'zod';

export const slideRequest = z.strictObject({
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
          result = await input.generate(page, signal);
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
  index: z.number().int().min(0).max(119),
  pageId: z.string().trim().min(1).max(128),
  used: z.array(z.string().max(1024)).max(1200),
  prior: z.strictObject({
    sourceReceipt: z.string().max(65536), sourceRecordId: z.uuid(), slideIds: z.array(z.string().max(128)).max(120),
  }).optional(),
}).refine(({ plan, index, pageId }) => plan.slides[index]?.id === pageId);
export type PlannedSlideRequest = z.infer<typeof plannedSlideRequest>;

/** Each request is independent. Serialize the signed source chain, media reservations and cloud revision. */
export async function runPitchDeckPages(input: {
  plan: PitchOutlinePlan;
  resume?: PitchDeck;
  signal: AbortSignal;
  generate: (page: PlannedSlideRequest, signal: AbortSignal) => Promise<unknown>;
  checkpoint: (deck: PitchDeck, index: number) => Promise<void>;
  onProgress?: (event: PitchGenerationProgress) => void;
}) {
  const { signal, onProgress } = input;
  const plan = paginateCandidatePages(pitchOutlinePlanSchema.parse(input.plan));
  // Server re-reads these projections from the authorized catalog.
  for (const candidate of plan.candidates) delete candidate.photoSrc;
  let deck = input.resume && pitchDeckSchema.parse(input.resume);
  if (deck?.slides.some((slide, index) => plan.slides[index]?.id !== slide.id)) throw Error('INVALID_DRAFT_INDEX');
  const used = new Set(deck?.slides.flatMap(pitchSlideImageUrls).map(pitchMediaIdentity));
  onProgress?.({ type: 'outline_ready', outline: plan });
  const ready = (snapshot: PitchDeck, index: number) => {
    const slide = snapshot.slides[index];
    onProgress?.({ type: 'slide_ready', slide, index, total: plan.slides.length, slideId: slide.id,
      source: snapshot.generation?.pageSources?.[slide.id] ?? 'structured', fallback: slide.generationStatus === 'failed' });
  };
  if (deck) for (let i = 0; i < deck.slides.length; i++) ready(deck, i);
  for (let index = deck?.slides.length ?? 0; index < plan.slides.length; index++) {
    signal.throwIfAborted();
    const pageId = plan.slides[index].id;
    const prior = deck?.sourceReceipt && deck.sourceRecordId ? {
      sourceRecordId: deck.sourceRecordId, sourceReceipt: deck.sourceReceipt, slideIds: deck.slides.map(page => page.id),
    } : undefined;
    onProgress?.({ type: 'slide_writing', slideId: pageId });
    const request = { plan, index, pageId, used: [...used], prior };
    const result = pitchDeckSchema.parse(await input.generate(request, signal));
    const [page] = result.slides;
    if (result.slides.length !== 1 || page.id !== pageId || prior && result.sourceRecordId !== prior.sourceRecordId)
      throw Error('WRONG_SLIDE');
    pitchSlideImageUrls(page).forEach(url => used.add(pitchMediaIdentity(url)));
    const fallbackPageIds = [...deck?.generation?.fallbackPageIds ?? [], ...(page.generationStatus === 'failed' ? [pageId] : [])];
    const pageSources = { ...deck?.generation?.pageSources, ...result.generation?.pageSources };
    deck = pitchDeckSchema.parse({ ...deck, ...result, slides: [...deck?.slides ?? [], page],
      restrictedSource: deck?.restrictedSource ?? result.restrictedSource,
      privateBrief: deck?.privateBrief ?? result.privateBrief,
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
