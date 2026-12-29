import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { randomUUID } from 'node:crypto';
import { paginateCandidatePages } from '@/src/lib/pitch-v2/candidate-pages';
import { startAiTrace } from '@/src/lib/intelligence/aiTrace';
import { PITCH_EVIDENCE_PAGE_ID } from '@/src/lib/pitch-v2/evidence-contract';
import { pitchRetrievedEvidencePageId } from '@/src/lib/pitch-v2/retrieved-evidence-page';
import { pitchSlideImageUrls } from '@/src/lib/pitch-v2/image-source';
import { generateDeckFromOutline } from '@/src/lib/pitch-v2/generator';
import { pitchFallbackPageIds, type PitchGenerationEvent, type PitchGenerationProgress } from '@/src/lib/pitch-v2/generation-stream';
import { pitchFailure, pitchBriefWriting, pitchEvidenceDirection, pitchJson, pitchRefineWriting, pitchVisualWriting, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { generateRequestSchema, outlineEvidenceTopic } from '@/src/lib/pitch-v2/outline-types';
import { planPitchOutline, type PitchGeneratedSources } from '@/src/lib/pitch-v2/planner';
import { issuePitchRegenerationReceipt, issuePitchSourceReceipt, readPitchSourceReceipt, retainVerifiedOfficialPitchPages } from '@/src/lib/pitch-v2/server-source-receipt';
import { revalidatePropertyMedia, applyRegeneratedPitchOutline, canRegeneratePitchSlide, mergeRegeneratedPitchDeck } from '@/src/lib/pitch-v2/regenerate';
import { refinePitchDeck } from '@/src/lib/pitch-v2/refine';
import { checkPitchAuthority } from '@/src/lib/pitch-v2/server-data';
import { isPinnedPitchSourcePage } from '@/src/lib/pitch-v2/source-replay';
import { pitchDeckSchema, type PitchDeck } from '@/src/lib/pitch-v2/types';
import { PitchWriteError } from '@/src/lib/pitch-v2/writing-batches';
import { hasPitchVisualRegression } from '@/src/lib/pitch-v2/visual-audit';

export const runtime = 'nodejs';
export const maxDuration = 130;

export const POST = withAuditOutcome('intelligence/pitch/v2/generate', withPitchRequest(async context => {
  const input = generateRequestSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请检查演示需求、大纲与页面版式。' }, 400);
  const data = input.data;
  const outlineOnly = !('brief' in data);
  const retry = 'retrySlideId' in data ? data : undefined;
  const regeneration = 'regenerateLocked' in data ? data : undefined;
  const applyEditedOutline = 'applyEditedOutline' in data && data.applyEditedOutline;
  const submittedPlan = 'plan' in data && data.plan ? paginateCandidatePages(data.plan) : undefined;
  const existing = retry ?? regeneration;
  const jobId = data.jobId ?? (retry ? undefined : randomUUID());
  const trace = context.trace = startAiTrace(context, 'ppt_generate', jobId ? { jobId } : undefined);
  if (existing || submittedPlan) trace.target(existing?.deck.slides ?? submittedPlan!.slides, retry?.retrySlideId);
  if (retry) trace.retry(retry.retrySlideId, 'manual');
  const previous = existing && readPitchSourceReceipt(existing.deck, context.actor.actorId);
  if (existing) existing.deck = retainVerifiedOfficialPitchPages(existing.deck, previous);
  if (retry) {
    const original = retry.deck.slides.find(page => page.id === retry.retrySlideId);
    const draft = submittedPlan?.slides.find(page => page.id === retry.retrySlideId);
    if (!original || !canRegeneratePitchSlide(original) || draft?.handoffEvidence || draft?.aiEvidence
      || (previous?.handoffPageIds ?? []).includes(original.id)) {
      throw new Error('PITCH_RETRY_UNAVAILABLE');
    }
  }
  if (existing && submittedPlan) {
    const { deck } = existing;
    const plan = submittedPlan;
    if (plan.retrievedEvidence?.some(reference => !previous?.retrievedEvidence?.some(item => item.signature === reference.signature))) {
      throw new Error('PITCH_SOURCE_CHANGED');
    }
    if (previous?.handoffFingerprint !== plan.handoffFingerprint || deck.handoffFingerprint !== plan.handoffFingerprint
      || previous?.projectId !== plan.projectId || JSON.stringify(previous?.handoff) !== JSON.stringify(plan.handoff)
      || deck.scenario && plan.scenario && deck.scenario !== plan.scenario) {
      throw new Error('PITCH_SOURCE_CHANGED');
    }
  }
  const acceptsStream = context.request.headers.get('accept')?.split(',').some(value =>
    value.split(';', 1)[0].trim().toLowerCase() === 'text/event-stream');
  const run = async (signal: AbortSignal, onProgress?: (event: PitchGenerationProgress) => Promise<void>) => {
    const ports = context.ports(signal);
    if (existing && existing.deck.slides.some(page => ['spotlight', 'monograph-spread', 'project-highlights',
      'property-gallery', 'dual-showcase'].includes(page.kind) && pitchSlideImageUrls(page).length)) {
      const ids = previous?.buildingIds ?? [];
      const photos = ids.length && ports.readBuildingPhotos ? await ports.readBuildingPhotos(ids) : [];
      signal.throwIfAborted();
      existing.deck = revalidatePropertyMedia(existing.deck, submittedPlan, photos.filter(photo => ids.includes(photo.buildingId)));
    }
    const writer = pitchWriting(context);
    // Leave time to finish verified fallbacks and send the signed deck if model writing runs long.
    const modelDeadline = AbortSignal.timeout(85_000);
    const immutable = new Set(existing?.deck.slides.filter(page => !canRegeneratePitchSlide(page)
      || previous?.handoffPageIds.includes(page.id)).map(page => page.id));
    const write: typeof writer = input => {
      if (modelDeadline?.aborted) return input.batch ? Promise.reject(new PitchWriteError('timeout')) : Promise.resolve(undefined);
      if (immutable.size && input.stage === 'pages') {
        const payload = JSON.parse(input.brief) as { pages?: { pageId: string }[] };
        if (payload.pages) {
          payload.pages = payload.pages.filter(page => !immutable.has(page.pageId));
          if (!payload.pages.length) return Promise.resolve(undefined);
          input = { ...input, brief: JSON.stringify(payload) };
        }
      }
      return writer({ ...input, signal: AbortSignal.any([signal, ...[modelDeadline, input.signal].filter(Boolean) as AbortSignal[]]) });
    };
    const plan = 'brief' in data ? await planPitchOutline({ ...data.brief, authoring: 'guided' }, ports,
      { write, parseBrief: pitchBriefWriting(context), directEvidence: pitchEvidenceDirection(context), signal }) : submittedPlan;
    signal.throwIfAborted();
    let sources: PitchGeneratedSources | undefined;
    if (plan && !existing) trace.target(plan.slides);
    const protectedPlan = plan && existing ? { ...plan,
      ...(existing.deck.modelWithheld && { modelWithheld: true as const }),
      ...(existing.deck.privateBrief && { privateBrief: true as const }),
    } : plan;
    const references = protectedPlan?.retrievedEvidence ?? [];
    const replay = ports.replayEvidence;
    const checkReference = async (reference: (typeof references)[number]) => {
      if (!replay) throw new Error('PITCH_SOURCE_CHANGED');
      await replay(reference);
    };
    if (existing) for (const reference of previous?.retrievedEvidence ?? []) await checkReference(reference);
    if (existing && !applyEditedOutline && (existing.deck.modelWithheld || regeneration && existing.deck.slides.every(page => immutable.has(page.id))))
      return { plan, deck: existing.deck };

    // Pages added after planning still have their own draft and can be rewritten in place.
    const planIds = new Set(protectedPlan?.slides.map(slide => slide.id));
    const rewriteDraftPages = async (deck: PitchDeck, pages: readonly string[]) => {
      const write = pitchRefineWriting(context);
      for (const id of pages) {
        const before = deck.slides.find(slide => slide.id === id);
        if (!before || immutable.has(id)) continue;
        const result = await refinePitchDeck({ deck, activeSlideId: id, scope: 'slide',
          instruction: '重写当前页的叙述，先给结论再排依据。保留底表、原有事实和页面结构。' }, { write, signal });
        if (result.rejected || result.mode !== 'ai' || !result.affectedSlideIds?.includes(id)) continue;
        const generated = { ...result.deck, generation: { engineMode: 'ai' as const, pageSources: { [id]: 'ai' as const }, fallbackPageIds: [] } };
        deck = mergeRegeneratedPitchDeck(deck, generated);
      }
      return deck;
    };
    if (existing && (!protectedPlan || retry && !planIds.has(retry.retrySlideId))) {
      const targets = retry ? [retry.retrySlideId] : existing.deck.slides.map(page => page.id);
      return { plan, deck: await rewriteDraftPages(existing.deck, targets) };
    }
    if (!protectedPlan) throw new Error('PITCH_RETRY_UNAVAILABLE');
    const reportProgress = onProgress && (async (event: PitchGenerationProgress) => {
      if (event.type === 'slide_ready' && event.slideId.startsWith(PITCH_EVIDENCE_PAGE_ID)) {
        const reference = references.find(item => event.slideId === pitchRetrievedEvidencePageId(item));
        if (!reference) throw new Error('PITCH_SOURCE_CHANGED');
        await checkReference(reference);
      }
      await onProgress(event);
      if (event.type === 'slide_ready') trace.ready(event.slideId);
    });
    const visual = protectedPlan.modelWithheld ? undefined : pitchVisualWriting(context, protectedPlan.scenario, modelDeadline);
    const generated = await generateDeckFromOutline(protectedPlan, ports, {
      write, signal, onProgress: existing ? undefined : reportProgress, onlySlideId: retry?.retrySlideId,
      onPageRetry: trace.retry,
      onPageFallback: (id, reason) => {
        trace.fail(id, reason);
        const pageNumber = protectedPlan.slides.findIndex(page => page.id === id) + 1 || undefined;
        console.warn(JSON.stringify({ event: 'pitch_page_fallback', jobId, pageNumber, reason }));
      },
      writeVisualCompression: visual?.compress, splitVisualPage: visual?.split, allowVisualSplit: !existing,
      excludeMediaUrls: existing?.deck.slides.filter(slide => retry ? slide.id !== retry.retrySlideId : immutable.has(slide.id) || !planIds.has(slide.id))
        .flatMap(pitchSlideImageUrls),
      captureSources: actual => { sources = actual; },
    });
    for (const reference of references) await checkReference(reference);
    if (regeneration) {
      if (applyEditedOutline) {
        const updated = applyRegeneratedPitchOutline(regeneration.deck, generated, immutable);
        const freshPageIds = new Set(generated.slides.filter(page => !immutable.has(page.id)).map(page => page.id));
        const signed = issuePitchRegenerationReceipt(updated, protectedPlan, sources, context.actor.actorId, previous, freshPageIds);
        readPitchSourceReceipt(signed, context.actor.actorId);
        return { plan, deck: signed };
      }
      const merged = mergeRegeneratedPitchDeck(regeneration.deck, generated);
      const deck = await rewriteDraftPages(merged, regeneration.deck.slides.filter(page => !planIds.has(page.id)).map(page => page.id));
      return { plan, deck: merged === regeneration.deck ? deck : issuePitchRegenerationReceipt(deck, protectedPlan, sources, context.actor.actorId, previous) };
    }
    if (!retry) return { plan, deck: issuePitchSourceReceipt(generated, protectedPlan, sources, context.actor.actorId) };
    const id = retry.retrySlideId;
    const page = generated.slides.find(slide => slide.id === id);
    if (!page || generated.slides.length !== 1 || isPinnedPitchSourcePage(page)
      || outlineEvidenceTopic(protectedPlan.slides.find(slide => slide.id === id)!) && !sources?.topics.length && previous?.topics.length) {
      throw new Error('PITCH_RETRY_UNAVAILABLE');
    }
    const generation = retry.deck.generation ?? { engineMode: 'structured' as const };
    const fallbackPageIds = pitchFallbackPageIds(retry.deck).filter(pageId => pageId !== id);
    const source = generated.generation?.pageSources?.[id] ?? 'structured';
    const recovered = retry.deck.slides.some(slide => slide.id === id && slide.generationStatus === 'failed')
      && page.generationStatus !== 'failed';
    if (source !== 'ai' && !recovered || page.generationStatus === 'failed' || generated.generation?.fallbackPageIds?.includes(id)) {
      return { plan, deck: { ...retry.deck, generation: { ...generation, fallback: true as const, fallbackPageIds: [...fallbackPageIds, id] } } };
    }
    const deck = pitchDeckSchema.parse({ ...retry.deck, slides: retry.deck.slides.map(slide => slide.id === id ? page : slide),
      restrictedSource: retry.deck.restrictedSource ?? generated.restrictedSource,
      privateBrief: retry.deck.privateBrief ?? generated.privateBrief,
      generation: { ...generation, fallbackPageIds,
        fallback: fallbackPageIds.length > 0,
        engineMode: source === 'ai' ? 'ai' : generation.engineMode, pageSources: { ...generation.pageSources, [id]: source } },
    });
    if (hasPitchVisualRegression(retry.deck, deck)) throw new Error('PITCH_RETRY_UNAVAILABLE');
    const signed = retry.deck.slides.some(slide => slide.locked)
      ? issuePitchRegenerationReceipt(deck, protectedPlan, sources, context.actor.actorId, previous)
      : issuePitchSourceReceipt(deck, protectedPlan, sources, context.actor.actorId, { previous, slideId: id });
    return { plan, deck: signed };
  };

  const recordDeck = (deck: PitchDeck) => {
    trace.target(deck.slides, retry?.retrySlideId);
    trace.result(deck);
  };
  if (!acceptsStream) {
    const signal = outlineOnly ? context.request.signal : AbortSignal.any([context.request.signal, AbortSignal.timeout(110_000)]);
    const result = await run(signal);
    recordDeck(result.deck);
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
        if (event.type === 'slide_ready' || event.type === 'outline_ready' || event.type === 'slide_retrying') await checkPitchAuthority(context, signal);
        signal.throwIfAborted();
        await send(event);
      });
      await checkPitchAuthority(context, signal);
      signal.throwIfAborted();
      if (existing) {
        const pages = deck.slides.flatMap((slide, index) => retry && slide.id !== retry.retrySlideId ? [] : [{ slide, index }]);
        const { title, themeId, language, scenario } = deck;
        await send({ type: 'evidence_ready' });
        await send({ type: 'outline_ready', outline: { title, themeId, language, scenario, slides: pages.map(({ slide }) => ({ id: slide.id, title: slide.title })) } });
        for (const { slide, index } of pages) {
          await send({ type: 'slide_ready', index, total: deck.slides.length, slideId: slide.id, slide,
            source: deck.generation?.pageSources?.[slide.id] ?? 'structured',
            fallback: deck.generation?.fallbackPageIds?.includes(slide.id) ?? false });
        }
      }
      await send({ type: 'done', deck, ...(!outlineOnly && { plan }) });
      recordDeck(deck);
      trace.finish('ok');
    } catch (error) {
      trace.finish('failed');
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
}));
