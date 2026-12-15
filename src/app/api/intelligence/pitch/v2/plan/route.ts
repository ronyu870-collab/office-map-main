import { pitchBriefWriting, pitchEvidenceDirection, pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { planRequestSchema } from '@/src/lib/pitch-v2/outline-types';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const POST = withPitchRequest(async context => {
  const body = await context.request.json().catch(() => null);
  if (body?.previewHandoff) {
    const handoff = planRequestSchema.shape.handoff.safeParse(body.previewHandoff).data;
    if (handoff?.source.kind !== 'ai-evidence' || !handoff.source.turnId) return pitchJson({ error: '请重新选择回答。' }, 400);
    const preview = await context.ports().readHandoff?.({ handoff });
    if (!preview?.brief) return pitchJson({ error: '请重新打开问答。' }, 409);
    return pitchJson({ prompt: [preview.brief, preview.summary].filter(Boolean).join('\n'),
      pinnedBuildingIds: preview.buildingIds, selectedScenario: preview.scenario });
  }
  const input = planRequestSchema.safeParse(body);
  if (!input.success) return pitchJson({ error: '请检查演示需求、场景与配色。' }, 400);
  return pitchJson(await planPitchOutline(input.data, context.ports(), { write: pitchWriting(context),
    parseBrief: pitchBriefWriting(context), directEvidence: pitchEvidenceDirection(context), signal: context.request.signal }));
});
