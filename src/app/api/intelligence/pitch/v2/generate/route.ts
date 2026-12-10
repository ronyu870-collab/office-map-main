import { PITCH_EVIDENCE_PAGE_ID } from '@/src/lib/pitch-v2/evidence-contract';
import { pitchRetrievedEvidencePageId } from '@/src/lib/pitch-v2/retrieved-evidence-page';
import { pitchSlideImageUrls } from '@/src/lib/pitch-v2/image-source';
import { generateDeckFromOutline } from '@/src/lib/pitch-v2/generator';
import { pitchFallbackPageIds, type PitchGenerationEvent, type PitchGenerationProgress } from '@/src/lib/pitch-v2/generation-stream';
import { pitchFailure, pitchBriefWriting, pitchEvidenceDirection, pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { generateRequestSchema, outlineEvidenceTopic } from '@/src/lib/pitch-v2/outline-types';
import { planPitchOutline, type PitchGeneratedSources } from '@/src/lib/pitch-v2/planner';
import { issuePitchSourceReceipt, readPitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { checkPitchAuthority } from '@/src/lib/pitch-v2/server-data';
import { isPinnedPitchSourcePage } from '@/src/lib/pitch-v2/source-replay';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import { hasPitchVisualRegression } from '@/src/lib/pitch-v2/visual-audit';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const POST = withPitchRequest(async context => {
  const input = generateRequestSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请检查演示需求、大纲与页面版式。' }, 400);
  const data = input.data;
  const outlineOnly = 'plan' in data;
  const retry = 'retrySlideId' in data ? data : undefined;
  const previous = retry && readPitchSourceReceipt(retry.deck, context.actor.actorId);
  if (retry) {
    const original = retry.deck.slides.find(page => page.id === retry.retrySlideId);
    const draft = retry.plan.slides.find(page => page.id === retry.retrySlideId);
    if (!original || !draft || isPinnedPitchSourcePage(original) || draft.handoffEvidence || draft.aiEvidence
      || original.id.startsWith('handoff-reference-') || (previous?.handoffPageIds ?? []).includes(original.id)) {
      throw new Error('PITCH_RETRY_UNAVAILABLE');
    }
    if (retry.plan.retrievedEvidence?.some(reference => !previous?.retrievedEvidence?.some(item => item.signature === reference.signature))) {
      throw new Error('PITCH_SOURCE_CHANGED');
    }
    if (previous?.handoffFingerprint !== retry.plan.handoffFingerprint || retry.deck.handoffFingerprint !== retry.plan.handoffFingerprint
      || previous?.projectId !== retry.plan.projectId || JSON.stringify(previous?.handoff) !== JSON.stringify(retry.plan.handoff)
      || retry.deck.scenario && retry.plan.scenario && retry.deck.scenario !== retry.plan.scenario) {
      throw new Error('PITCH_SOURCE_CHANGED');
    }
  }
  const acceptsStream = context.request.headers.get('accept')?.split(',').some(value =>
    value.split(';', 1)[0].trim().toLowerCase() === 'text/event-stream');
  const run = async (signal: AbortSignal, onProgress?: (event: PitchGenerationProgress) => Promise<void>) => {
    const ports = context.ports(signal);
    const writer = pitchWriting(context);
    // Leave time to finish verified fallbacks and send the signed deck if model writing runs long.
    const modelDeadline = acceptsStream ? AbortSignal.timeout(85_000) : undefined;
    const write: typeof writer = input => {
      if (modelDeadline?.aborted) return Promise.resolve(undefined);
      return writer({ ...input, signal: AbortSignal.any([signal, ...[modelDeadline, input.signal].filter(Boolean) as AbortSignal[]]) });
    };
    const plan = outlineOnly ? data.plan : await planPitchOutline({ ...data.brief, authoring: 'guided' }, ports, { write, parseBrief: pitchBriefWriting(context),
      directEvidence: pitchEvidenceDirection(context), signal });
    signal.throwIfAborted();
    let sources: PitchGeneratedSources | undefined;
    const protectedPlan = retry ? { ...plan,
      ...(retry.deck.modelWithheld && { modelWithheld: true as const }),
      ...(retry.deck.privateBrief && { privateBrief: true as const }),
    } : plan;
    const references = protectedPlan.retrievedEvidence ?? [];
    const replay = ports.replayEvidence;
    const checkReference = async (reference: (typeof references)[number]) => {
      if (!replay) throw new Error('PITCH_SOURCE_CHANGED');
      await replay(reference);
    };
    const reportProgress = onProgress && (async (event: PitchGenerationProgress) => {
      if (event.type === 'slide_ready' && event.slideId.startsWith(PITCH_EVIDENCE_PAGE_ID)) {
        const reference = references.find(item => event.slideId === pitchRetrievedEvidencePageId(item));
        if (!reference) throw new Error('PITCH_SOURCE_CHANGED');
        await checkReference(reference);
      }
      await onProgress(event);
    });
    const generated = await generateDeckFromOutline(protectedPlan, ports, {
      write, signal, onProgress: retry ? undefined : reportProgress, onlySlideId: retry?.retrySlideId,
      excludeMediaUrls: retry?.deck.slides.filter(slide => slide.id !== retry.retrySlideId)
        .flatMap(pitchSlideImageUrls),
      captureSources: actual => { sources = actual; },
    });
    for (const reference of references) await checkReference(reference);
    if (!retry) return { plan, deck: issuePitchSourceReceipt(generated, plan, sources, context.actor.actorId) };
    const id = retry.retrySlideId;
    const page = generated.slides.find(slide => slide.id === id);
    if (!page || generated.slides.length !== 1 || isPinnedPitchSourcePage(page)
      || outlineEvidenceTopic(plan.slides.find(slide => slide.id === id)!) && !sources?.topics.length && previous?.topics.length) {
      throw new Error('PITCH_RETRY_UNAVAILABLE');
    }
    const generation = retry.deck.generation ?? { engineMode: 'structured' as const };
    const fallbackPageIds = pitchFallbackPageIds(retry.deck).filter(pageId => pageId !== id);
    const source = generated.generation?.pageSources?.[id] ?? 'structured';
    if (source !== 'ai' || generated.generation?.fallbackPageIds?.includes(id)) {
      return { plan, deck: { ...retry.deck, generation: { ...generation, fallback: true as const, fallbackPageIds: [...fallbackPageIds, id] } } };
    }
    const deck = pitchDeckSchema.parse({ ...retry.deck, slides: retry.deck.slides.map(slide => slide.id === id ? page : slide),
      restrictedSource: retry.deck.restrictedSource ?? generated.restrictedSource,
      privateBrief: retry.deck.privateBrief ?? generated.privateBrief,
      generation: { ...generation, fallbackPageIds,
        fallback: fallbackPageIds.length > 0 ? true : undefined,
        engineMode: 'ai', pageSources: { ...generation.pageSources, [id]: source } },
    });
    if (hasPitchVisualRegression(retry.deck, deck)) throw new Error('PITCH_RETRY_UNAVAILABLE');
    return { plan, deck: issuePitchSourceReceipt(deck, plan, sources, context.actor.actorId, { previous, slideId: id }) };
  };

  if (!acceptsStream) {
    const signal = outlineOnly ? context.request.signal : AbortSignal.any([context.request.signal, AbortSignal.timeout(110_000)]);
    const result = await run(signal);
    return pitchJson(outlineOnly ? result.deck : result);
  }

  const controller = new AbortController();
  const { signal: requestSignal } = context.request;
  const signal = AbortSignal.any([requestSignal, controller.signal, AbortSignal.timeout(110_000)]);
  const { readable: body, writable } = new TransformStream<Uint8Array>();
  const output = writable.getWriter();
  const encoder = new TextEncoder();
  const send = (event: PitchGenerationEvent) =>
    output.write(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
  void output.closed.catch(reason => controller.abort(reason));
  const abortDelivery = () => { void output.abort(requestSignal.reason).catch(() => undefined); };
  requestSignal.addEventListener('abort', abortDelivery, { once: true });

  void (async () => {
    try {
      signal.throwIfAborted();
      await send({ type: 'stage', stage: 'evidence' });
      // The first write waits for a reader. Recheck before releasing material and the final receipt.
      const { deck, plan } = await run(signal, async event => {
        if (event.type === 'slide_ready' || event.type === 'outline_ready') await checkPitchAuthority(context, signal);
        signal.throwIfAborted();
        await send(event);
      });
      await checkPitchAuthority(context, signal);
      signal.throwIfAborted();
      if (retry) {
        const index = deck.slides.findIndex(page => page.id === retry.retrySlideId);
        const slide = deck.slides[index];
        const { title, themeId, language, scenario } = deck;
        await send({ type: 'evidence_ready' });
        await send({ type: 'outline_ready', outline: { title, themeId, language, scenario, slides: [{ id: slide.id, title: slide.title }] } });
        await send({ type: 'slide_ready', index, total: deck.slides.length, slideId: slide.id, slide,
          source: deck.generation?.pageSources?.[slide.id] ?? 'structured',
          fallback: deck.generation?.fallbackPageIds?.includes(slide.id) ?? false });
      }
      await send({ type: 'done', deck, ...(!outlineOnly && { plan }) });
    } catch (error) {
      if (!controller.signal.aborted && !requestSignal.aborted) {
        controller.abort(error);
        const failure = pitchFailure(error);
        const payload = await failure.json();
        await send({ type: 'error', ...payload, status: failure.status, recoverable: failure.status !== 403 }).catch(() => undefined);
      }
    } finally {
      requestSignal.removeEventListener('abort', abortDelivery);
      await output.close().catch(() => undefined);
    }
  })();
  return new Response(body, { headers: {
    'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'private, no-store, no-transform',
    'X-Accel-Buffering': 'no', Vary: 'Authorization, X-Colliers-Impersonate-User, Accept',
  } });
});
