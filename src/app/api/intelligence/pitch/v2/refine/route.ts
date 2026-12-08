import { pitchJson, pitchRefineWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { refinePitchDeck, refineRequestSchema } from '@/src/lib/pitch-v2/refine';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withPitchRequest(async context => {
  const input = refineRequestSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请填写具体的调整要求，并检查当前方案内容。' }, 400);
  const result = await refinePitchDeck(input.data, { write: pitchRefineWriting(context) });
  return pitchJson(result);
});
