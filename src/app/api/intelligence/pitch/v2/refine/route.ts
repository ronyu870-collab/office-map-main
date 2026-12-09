import { pitchJson, pitchRefineWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { refinePitchDeck, refineRequestSchema } from '@/src/lib/pitch-v2/refine';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withPitchRequest(async context => {
  const request = context.request;
  const input = refineRequestSchema.safeParse(await request.json().catch(() => null));
  if (request.signal.aborted) return pitchJson({ error: '已取消改稿。' }, 499);
  if (!input.success) return pitchJson({ error: '请填写具体的调整要求，并检查当前方案内容。' }, 400);
  const timeout = AbortSignal.timeout(50_000);
  const signal = AbortSignal.any([request.signal, timeout]);
  try {
    const result = await refinePitchDeck(input.data, { write: pitchRefineWriting(context), signal });
    if (result.rejected && !result.focusSlideId) return pitchJson({ error: result.summary }, 400);
    return pitchJson(result);
  } catch (error) {
    if (request.signal.aborted) return pitchJson({ error: '已取消改稿。' }, 499);
    if (timeout.aborted) return pitchJson({ error: '改稿超时，可以重试。' }, 504);
    throw error;
  }
});
