import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { readBoundedBody } from '@/src/lib/media-library/bounded-body';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { readPitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import { inspectPitchVisuals } from '@/src/lib/pitch-v2/visual-inspection';

export const runtime = 'nodejs';
export const maxDuration = 60;

const bodySchema = z.strictObject({ deck: pitchDeckSchema.refine(({ slides }) => slides.length <= 120) });
const maxDeckBytes = 8 * 1024 * 1024;

export const POST = withAuditOutcome('intelligence/pitch/v2/visual-inspect', withPitchRequest(async context => {
  const { request } = context;
  const input = await readBoundedBody(new Response(request.body, { headers: request.headers }), maxDeckBytes)
    .then(bytes => bodySchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)))).catch(() => undefined);
  if (request.signal.aborted) return pitchJson({ error: '已取消视觉体检。' }, 499);
  if (!input?.success) return pitchJson({ error: '请检查当前演示稿后重试视觉体检。' }, 400);
  readPitchSourceReceipt(input.data.deck, context.actor.actorId);
  try {
    return pitchJson(await inspectPitchVisuals(context, input.data.deck));
  } catch (error) {
    if (request.signal.aborted) return pitchJson({ error: '已取消视觉体检。' }, 499);
    throw error;
  }
}));
