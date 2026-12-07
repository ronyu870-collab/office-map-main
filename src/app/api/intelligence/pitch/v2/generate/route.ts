import { generateDeckFromOutline } from '@/src/lib/pitch-v2/generator';
import { pitchJson, pitchWriting, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { generateRequestSchema } from '@/src/lib/pitch-v2/outline-types';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withPitchRequest(async context => {
  const input = generateRequestSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请检查提案大纲、页面版式及成本假设。' }, 400);
  return pitchJson(await generateDeckFromOutline(input.data.plan, context.ports(), { write: pitchWriting(context) }));
});
