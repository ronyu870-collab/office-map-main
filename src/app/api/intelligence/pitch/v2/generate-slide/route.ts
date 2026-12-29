import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { startAiTrace } from '@/src/lib/intelligence/aiTrace';
import { requireStackingPlanManagement } from '@/src/lib/business-core';
import { generatePitchSlide as generatePlannedPitchSlide } from '@/src/lib/pitch-v2/generator';
import { classicOutline, failedPitchSlide, isDocumentOutline } from '@/src/lib/pitch-v2/classic-generation';
import { readPitchCandidates, type PitchGeneratedSources } from '@/src/lib/pitch-v2/planner';
import { appendPitchPageReceipt, issuePitchRegenerationReceipt, readPitchSourceReceipt, retainVerifiedOfficialPitchPages } from '@/src/lib/pitch-v2/server-source-receipt';
import { canRegeneratePitchSlide, revalidatePropertyMedia } from '@/src/lib/pitch-v2/regenerate';
import { assertHandoffReplay, pitchDisplayedEvidenceTopics } from '@/src/lib/pitch-v2/source-replay';
import { pitchSlideImages, pitchSlideImageUrls } from '@/src/lib/pitch-v2/image-source';
import type { PitchSlide } from '@/src/lib/pitch-v2/types';
import { MAX_PITCH_CANDIDATES } from '@/src/lib/pitch-v2/outline-types';
import { PITCH_EVIDENCE_PAGE_ID } from '@/src/lib/pitch-v2/evidence-contract';
import { matchesRetrievedEvidencePage, pitchRetrievedEvidencePage, refreshLegacyEvidencePage } from '@/src/lib/pitch-v2/retrieved-evidence-page';
import { PITCH_REGENERATION_DECODED_BYTES, PITCH_REGENERATION_GZIP_MEDIA_TYPE, PITCH_REGENERATION_WIRE_BYTES,
  PITCH_SINGLE_PAGE_REQUEST_BYTES } from '@/src/lib/pitch-v2/regeneration-transport';
import { errorDetails } from '@/src/features/colliers-ai/server/errors';
import { readBoundedBody } from '@/src/lib/media-library/bounded-body';
import { generatePitchSlide, pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { plannedSlideRequest, preparePitchRegenerationRequest, slideRequest } from '@/src/lib/pitch-v2/per-slide-runner';

export const runtime = 'nodejs';
export const maxDuration = 75;
const decompress = promisify(gunzip);

export const POST = withAuditOutcome('intelligence/pitch/v2/generate-slide', withPitchRequest(async context => {
  const { request } = context;
  const compressed = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === PITCH_REGENERATION_GZIP_MEDIA_TYPE;
  const body = await readBoundedBody(new Response(request.body, { headers: request.headers }),
    compressed ? PITCH_REGENERATION_WIRE_BYTES : PITCH_SINGLE_PAGE_REQUEST_BYTES)
    .then(async bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(
      compressed ? await decompress(bytes, { maxOutputLength: PITCH_REGENERATION_DECODED_BYTES }) : bytes,
    )) as unknown).catch(() => undefined);
  request.signal.throwIfAborted();
  if (compressed || body && typeof body === 'object' && 'operation' in body) {
    const input = preparePitchRegenerationRequest.safeParse(body);
    if (!input.success) return pitchJson({ error: '请核对大纲与保留页面。' }, 400);
    const { plan, retainedDeck } = input.data;
    if (retainedDeck.slides.some(page => canRegeneratePitchSlide(page) || !plan.slides.some(slide => slide.id === page.id))) {
      return pitchJson({ error: '请核对大纲与保留页面。' }, 400);
    }
    const previous = readPitchSourceReceipt(retainedDeck, context.actor.actorId);
    if (previous?.handoffFingerprint !== plan.handoffFingerprint || retainedDeck.handoffFingerprint !== plan.handoffFingerprint
      || previous?.projectId !== plan.projectId || JSON.stringify(previous?.handoff) !== JSON.stringify(plan.handoff)
      || retainedDeck.scenario && plan.scenario && retainedDeck.scenario !== plan.scenario
      || previous?.language && previous.language !== plan.language
      || plan.retrievedEvidence?.some(reference => !previous?.retrievedEvidence?.some(item => item.signature === reference.signature))) {
      throw new Error('PITCH_SOURCE_CHANGED');
    }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(52_000)]);
    const ports = context.ports(signal);
    if (retainedDeck.slides.some(page => page.kind === 'stacking-plan' && page.stackingReference)
      || pitchDisplayedEvidenceTopics(retainedDeck).includes('floors')) {
      await requireStackingPlanManagement(context, context.authority.permissionRevision);
    }
    const references = previous?.retrievedEvidence ?? [];
    const evidence = new Map<string, ReturnType<typeof pitchRetrievedEvidencePage>>();
    for (const reference of references) {
      if (!ports.replayEvidence) throw new Error('PITCH_SOURCE_CHANGED');
      const facts = await ports.replayEvidence(reference);
      const bindings = previous?.evidencePages?.filter(page => page.signature === reference.signature)
        ?? [{ refined: false, language: previous?.language }, { refined: true, language: previous?.language }];
      for (const binding of bindings) {
        const page = pitchRetrievedEvidencePage(reference, facts, binding.language, binding.refined);
        if (page) evidence.set(page.id, page);
      }
    }
    const refreshed = new Map<string, PitchSlide>();
    for (const page of retainedDeck.slides) {
      if (!page.id.startsWith(PITCH_EVIDENCE_PAGE_ID)) continue;
      const source = evidence.get(page.id);
      if (matchesRetrievedEvidencePage(page, source)) continue;
      const replacement = refreshLegacyEvidencePage(page, source);
      if (!replacement) throw new Error('PITCH_SOURCE_CHANGED');
      refreshed.set(page.id, replacement);
    }
    if (plan.handoffFingerprint || plan.handoff || plan.projectId) {
      assertHandoffReplay(plan, await ports.readHandoff?.(plan), retainedDeck, { signedPageIds: previous?.handoffPageIds });
    }
    const ids = previous?.buildingIds ?? [];
    for (let start = 0; start < ids.length; start += MAX_PITCH_CANDIDATES) {
      const batch = ids.slice(start, start + MAX_PITCH_CANDIDATES);
      const rows = await readPitchCandidates(ports, batch, previous?.markets[0]?.period);
      if (batch.some(id => !rows.some(row => row.id === id))) throw new Error('PITCH_BUILDING_UNAVAILABLE');
    }
    const deck = retainVerifiedOfficialPitchPages(retainedDeck, previous);
    if (deck !== retainedDeck) throw new Error('PITCH_SOURCE_CHANGED');
    const linkedImages = deck.slides.flatMap(pitchSlideImages).filter(image => !!image?.buildingId);
    const propertyImages = deck.slides.some(page => ['spotlight', 'monograph-spread', 'project-highlights',
      'property-gallery', 'dual-showcase'].includes(page.kind) && pitchSlideImageUrls(page).length);
    if (propertyImages || linkedImages.length) {
      const photos = (ids.length && ports.readBuildingPhotos ? await ports.readBuildingPhotos(ids) : [])
        .filter(photo => ids.includes(photo.buildingId));
      revalidatePropertyMedia(deck, plan, photos);
      if (linkedImages.some(image => !image || image.origin === 'client-upload' || image.fallbackSrc
        || !photos.some(photo => photo.buildingId === image.buildingId && photo.dataUrl === image.src))) {
        throw new Error('PITCH_SOURCE_CHANGED');
      }
    }
    signal.throwIfAborted();
    if (refreshed.size) {
      // A compatible old note is replaced with the authorized source on the canvas.
      // Only newly replayed pages may acquire a new official binding.
      const signed = issuePitchRegenerationReceipt({ ...deck, slides: deck.slides.map(page => refreshed.get(page.id) ?? page) },
        plan, undefined, context.actor.actorId, previous, new Set(refreshed.keys()));
      readPitchSourceReceipt(signed, context.actor.actorId);
      return pitchJson({ prepared: true, sourceReceipt: signed.sourceReceipt,
        refreshed: signed.slides.filter(page => refreshed.has(page.id)) });
    }
    return pitchJson({ prepared: true });
  }
  if (body && typeof body === 'object' && 'plan' in body) {
    const input = plannedSlideRequest.safeParse(body);
    if (!input.success) return pitchJson({ error: '请核对大纲和当前页码。' }, 400);
    const { pageId, used, prior, jobId, retained, attempt } = input.data;
    const plan = classicOutline(input.data.plan, isDocumentOutline(input.data.plan));
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(52_000)]);
    const ports = context.ports(signal);
    let sources: PitchGeneratedSources | undefined;
    const trace = context.trace = startAiTrace(context, 'ppt_generate',
      jobId ? { jobId, expectedPages: plan.slides.length - (retained?.length ?? 0) } : undefined);
    trace.target(plan.slides, pageId);
    if (attempt === 2) trace.retry(pageId, 'request_failed');
    const page = await generatePlannedPitchSlide(plan, pageId, ports, {
      signal, write: pitchWriting(context), onPageRetry: trace.retry, onPageFallback: trace.fail,
      excludeMediaUrls: used, captureSources: actual => { sources = actual; },
    });
    const result = appendPitchPageReceipt(page, plan, sources, context.actor.actorId, prior);
    trace.result(page);
    return pitchJson(result);
  }
  const input = slideRequest.safeParse(body);
  if (!input?.success) return pitchJson({ error: '请检查页码、标题和本页资料。' }, 400);
  const { jobId, jobPageCount } = input.data;
  const trace = context.trace = startAiTrace(context, 'ppt_generate',
    jobId ? { jobId, expectedPages: jobPageCount } : undefined);
  trace.target([{ id: input.data.pageId }], undefined, input.data.index);
  try {
    const copy = await generatePitchSlide(context, input.data);
    if (!copy) {
      trace.fail(input.data.pageId, 'page_failed');
      const { generationStatus, failureMessage } = failedPitchSlide({ id: input.data.pageId, title: input.data.title }, input.data.language, 'copy');
      return pitchJson({ index: input.data.index, pageId: input.data.pageId, generationStatus, failureMessage });
    }
    return pitchJson({ index: input.data.index, pageId: input.data.pageId, copy });
  } catch (error) {
    const result = errorDetails(error);
    return pitchJson(result.error, result.status);
  }
}));
