import { pitchBriefWriting, pitchEvidenceDirection, pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { planRequestSchema } from '@/src/lib/pitch-v2/outline-types';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const POST = withPitchRequest(async context => {
  const input = planRequestSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请检查演示需求、场景与配色。' }, 400);
  return pitchJson(await planPitchOutline(input.data, context.ports(), { write: pitchWriting(context),
    parseBrief: pitchBriefWriting(context), directEvidence: pitchEvidenceDirection(context), signal: context.request.signal }));
});
