import { pitchJson, pitchRefineWriting, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { refinePitchDeck, refineRequestSchema } from '@/src/lib/pitch-v2/refine';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const POST = withPitchRequest(async context => {
  const request = context.request;
  const input = refineRequestSchema.safeParse(await request.json().catch(() => null));
  if (request.signal.aborted) return pitchJson({ error: '已取消改稿。' }, 499);
  if (!input.success) return pitchJson({ error: '请填写具体的调整要求，并检查当前方案内容。' }, 400);
  const signal = request.signal;
  try {
    const result = await refinePitchDeck(input.data, { write: pitchRefineWriting(context), documentWrite: input => pitchWriting(context)(input), signal });
    if (result.rejected && !result.focusSlideId) return pitchJson({ error: result.summary }, 400);
    return pitchJson(result);
  } catch (error) {
    if (request.signal.aborted) return pitchJson({ error: '已取消改稿。' }, 499);
    throw error;
  }
});
