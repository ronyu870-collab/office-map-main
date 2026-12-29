import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { pitchBriefWriting, pitchEvidenceDirection, pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { planRequestSchema } from '@/src/lib/pitch-v2/outline-types';
import { planPitchOutline } from '@/src/lib/pitch-v2/planner';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const POST = withAuditOutcome('intelligence/pitch/v2/plan', withPitchRequest(async context => {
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
  const aiDeadline = AbortSignal.timeout(75_000);
  const writer = pitchWriting(context);
  const write: typeof writer = req => aiDeadline.aborted
    ? Promise.resolve(undefined)
    : writer({ ...req, signal: AbortSignal.any([aiDeadline, ...(req.signal ? [req.signal] : [])]) });
  const briefParser = pitchBriefWriting(context);
  const parseBrief: typeof briefParser = (text, signal) => aiDeadline.aborted
    ? Promise.resolve(undefined)
    : briefParser(text, AbortSignal.any([aiDeadline, ...(signal ? [signal] : [])]));
  const evidenceDirector = pitchEvidenceDirection(context);
  const directEvidence: typeof evidenceDirector = req => aiDeadline.aborted
    ? Promise.resolve()
    : evidenceDirector({ ...req, signal: AbortSignal.any([aiDeadline, ...(req.signal ? [req.signal] : [])]) });
  return pitchJson(await planPitchOutline(input.data, context.ports(), { write,
    parseBrief, directEvidence, signal: context.request.signal }));
}));
