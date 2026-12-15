import { startAiTrace } from '@/src/lib/intelligence/aiTrace';
import { generatePitchSlide as generatePlannedPitchSlide } from '@/src/lib/pitch-v2/generator';
import { classicOutline, failedPitchSlide, isDocumentOutline } from '@/src/lib/pitch-v2/classic-generation';
import type { PitchGeneratedSources } from '@/src/lib/pitch-v2/planner';
import { appendPitchPageReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { errorDetails } from '@/src/features/colliers-ai/server/errors';
import { readBoundedBody } from '@/src/lib/media-library/bounded-body';
import { generatePitchSlide, pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { plannedSlideRequest, slideRequest } from '@/src/lib/pitch-v2/per-slide-runner';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withPitchRequest(async context => {
  const { request } = context;
  const body = await readBoundedBody(new Response(request.body, { headers: request.headers }), 3 * 1024 * 1024)
    .then(bytes => JSON.parse(new TextDecoder().decode(bytes)) as unknown).catch(() => undefined);
  if (body && typeof body === 'object' && 'plan' in body) {
    const input = plannedSlideRequest.safeParse(body);
    if (!input.success) return pitchJson({ error: '请核对大纲和当前页码。' }, 400);
    const { pageId, used, prior } = input.data;
    const plan = classicOutline(input.data.plan, isDocumentOutline(input.data.plan));
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(52_000)]);
    const ports = context.ports(signal);
    let sources: PitchGeneratedSources | undefined;
    const trace = context.trace = startAiTrace(context, 'ppt_generate');
    trace.target(plan.slides, pageId);
    try {
      const page = await generatePlannedPitchSlide(plan, pageId, ports, {
        signal, write: pitchWriting(context), onPageRetry: trace.retry, onPageFallback: trace.fail,
        excludeMediaUrls: used, captureSources: actual => { sources = actual; },
      });
      const result = appendPitchPageReceipt(page, plan, sources, context.actor.actorId, prior);
      trace.result(page);
      await trace.finish('ok');
      return pitchJson(result);
    } catch (error) {
      await trace.finish('failed');
      throw error;
    }
  }
  const input = slideRequest.safeParse(body);
  if (!input?.success) return pitchJson({ error: '请检查页码、标题和本页资料。' }, 400);
  const trace = context.trace = startAiTrace(context, 'ppt_generate');
  trace.target([{ id: input.data.pageId }], undefined, input.data.index);
  try {
    const copy = await generatePitchSlide(context, input.data);
    await trace.finish(copy ? 'ok' : 'failed');
    if (!copy) {
      const { generationStatus, failureMessage } = failedPitchSlide({ id: input.data.pageId, title: input.data.title }, input.data.language, 'copy');
      return pitchJson({ index: input.data.index, pageId: input.data.pageId, generationStatus, failureMessage });
    }
    return pitchJson({ index: input.data.index, pageId: input.data.pageId, copy });
  } catch (error) {
    await trace.finish('failed');
    const result = errorDetails(error);
    return pitchJson(result.error, result.status);
  }
});
