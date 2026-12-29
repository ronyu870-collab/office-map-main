import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { pitchExecutiveCriticWriting, pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { pitchCriticRequestSchema, reviewPitchBeforeSend } from '@/src/lib/pitch-v2/executive-critic';
import { readPitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';

export const runtime = 'nodejs';
export const maxDuration = 40;

export const POST = withAuditOutcome('intelligence/pitch/v2/critic', withPitchRequest(async context => {
  const { request } = context;
  const input = pitchCriticRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请检查当前方案后再发起审阅。' }, 400);
  readPitchSourceReceipt(input.data.deck, context.actor.actorId);
  const result = await reviewPitchBeforeSend(input.data.deck, (brief, scenario) => pitchExecutiveCriticWriting(context, brief, scenario));
  return request.signal.aborted ? pitchJson({ error: '已取消本次审阅。' }, 499) : pitchJson(result);
}));
