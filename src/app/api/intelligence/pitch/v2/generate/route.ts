import { generateDeckFromOutline } from '@/src/lib/pitch-v2/generator';
import { pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { generateRequestSchema } from '@/src/lib/pitch-v2/outline-types';
import { planPitchOutline, type PitchGeneratedSources } from '@/src/lib/pitch-v2/planner';
import { issuePitchSourceReceipt } from '@/src/lib/pitch-v2/server-source-receipt';

export const runtime = 'nodejs';
export const maxDuration = 120;

export const POST = withPitchRequest(async context => {
  const input = generateRequestSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请检查演示需求、大纲与页面版式。' }, 400);
  const ports = context.ports();
  const data = input.data;
  const outlineOnly = 'plan' in data;
  const writer = pitchWriting(context);
  // Direct generation can plan and write within one route invocation.
  const deadline = outlineOnly ? undefined : AbortSignal.timeout(110_000);
  const write: typeof writer = input => writer({ ...input, signal: deadline && input.signal
    ? AbortSignal.any([deadline, input.signal]) : deadline ?? input.signal });
  const plan = outlineOnly ? data.plan : await planPitchOutline({ ...data.brief, authoring: 'guided' }, ports, { write });
  let sources: PitchGeneratedSources | undefined;
  const deck = await generateDeckFromOutline(plan, ports, {
    write, captureSources: actual => { sources = actual; },
  });
  const result = issuePitchSourceReceipt(deck, plan, sources, context.actor.actorId);
  return pitchJson(outlineOnly ? result : { plan, deck: result });
});
