import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { randomUUID } from 'node:crypto';
import { pitchJson, pitchOutlineEditing, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { applyOutlineEdit, outlineEditBrief, outlineEditRequestSchema } from '@/src/lib/pitch-v2/outline-edit';

export const runtime = 'nodejs';
export const maxDuration = 80;

export const POST = withAuditOutcome('intelligence/pitch/v2/outline-edit', withPitchRequest(async context => {
  const input = outlineEditRequestSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请补充大纲调整要求。' }, 400);
  const brief = outlineEditBrief(input.data);
  if (!brief) return pitchJson({ error: '当前资料无法交由 AI 调整，大纲已保留。' }, 422);
  const proposal = await pitchOutlineEditing(context, brief, input.data.scenario);
  if (!proposal) return pitchJson({ error: '暂时无法调整大纲，原大纲已保留。请重试。' }, 503);
  context.request.signal.throwIfAborted();
  const result = applyOutlineEdit(input.data, proposal, randomUUID);
  if (!result) return pitchJson({ error: '本次未能调整大纲。原大纲已保留，可换个说法再试。' }, 422);
  return pitchJson(result);
}));
