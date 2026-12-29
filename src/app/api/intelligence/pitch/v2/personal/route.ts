import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { POST as interview } from '../interview/route';
import { POST as plan } from '../plan/route';
import { POST as generate } from '../generate/route';
import { POST as refine } from '../refine/route';
import { POST as critic } from '../critic/route';
import { POST as download } from '../download/route';

export const runtime = 'nodejs';
export const maxDuration = 120;

// Compatibility only. Every operation uses the standard role-gated handler.
export const GET = withPitchRequest(async ({ actor, client, request }) => {
  const { data, error } = await client.rpc('pitch_v2_draft_scope', {
    p_actor: actor.actorId, p_session: actor.sessionId,
  }).abortSignal(request.signal);
  return !error && typeof data === 'string' && data ? pitchJson({ organization: data }) : pitchJson({ error: '无法读取工作区' }, 403);
});

export const POST = withAuditOutcome('intelligence/pitch/v2/personal', async function (request: Request) {
  switch (new URL(request.url).searchParams.get('operation')) {
    case 'interview': return interview(request);
    case 'plan': return plan(request);
    case 'generate': return generate(request);
    case 'refine': return refine(request);
    case 'critic': return critic(request);
    case 'export': return download(request);
    default: return pitchJson({ error: '操作无效' }, 400);
  }
});
