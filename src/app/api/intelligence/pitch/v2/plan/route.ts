import { pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { planRequestSchema } from '@/src/lib/pitch-v2/outline-types';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withPitchRequest(async context => {
  const input = planRequestSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请填写选址需求，并检查带入的楼宇与配色。' }, 400);
  return pitchJson(await planPitchOutline(input.data, context.ports(), { write: pitchWriting(context) }));
});
