import { assertHandoffReplay } from '@/src/lib/pitch-v2/source-replay';
import { withAuditedStackingDelivery } from '@/src/lib/pitch/visual-data/stacking-delivery';
import { readPitchCandidates } from '@/src/lib/pitch-v2/planner';
import { z } from 'zod';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { outlineEvidenceTopic, pitchOutlinePlanSchema } from '@/src/lib/pitch-v2/outline-types';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';
import { renderDownload } from '@/src/lib/pitch-v2/download';

const inputSchema = z.object({ plan: pitchOutlinePlanSchema, deck: pitchDeckSchema, format: z.enum(['pptx', 'pdf']) });
export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = withPitchRequest(async context => {
  const input = inputSchema.safeParse(await context.request.json().catch(() => null));
  if (!input.success) return pitchJson({ error: '请检查提案内容后重试。' }, 400);
  const { plan, deck, format } = input.data;
  const ports = context.ports();
  const ids = plan.candidates.map(row => row.id);
  const handoff = plan.handoff || plan.projectId ? await ports.readHandoff?.(plan) : undefined;
  assertHandoffReplay(plan, handoff, deck);
  const rows = await readPitchCandidates(ports, ids, handoff?.period, handoff?.periods);
  if (rows.length !== ids.length) throw new Error('PITCH_BUILDING_UNAVAILABLE');
  await Promise.all(plan.slides.flatMap(s => s.aiEvidence ? [ports.readAiReference(s.aiEvidence)] : []));
  const topics = new Set(plan.slides.flatMap<'transactions' | 'floors'>(slide => {
    const topic = outlineEvidenceTopic(slide);
    const page = deck.slides.find(item => item.id === slide.id);
    return topic && page?.kind === 'freeform' && page.sections.some(s => s.heading !== '待补充依据') ? [topic] : [];
  }));
  for (const topic of topics) {
    const current = await ports.readTopic(topic, ids);
    if (!current.available) return pitchJson({ error: '专题资料已发生变化，请返回大纲重新生成。' }, 409);
  }
  // Pre-pin drafts from the old generator sometimes carry historical facts in specs.
  if (deck.slides.some(page => page.kind === 'stacking-plan' && !page.stackingReference
    && page.sourceNote?.includes('楼层销控来源快照'))) throw new Error('PITCH_HANDOFF_CHANGED');
  const pins = deck.slides.flatMap(page => page.kind === 'stacking-plan' && page.stackingReference ? [page.stackingReference] : []);
  return withAuditedStackingDelivery({ client: context.client, identity: context.actor, signal: context.request.signal },
    pins, { audience: 'internal', format, stage: 'download' }, async () => {
      const response = await renderDownload(deck, format);
      if (plan.handoffFingerprint) assertHandoffReplay(plan, await ports.readHandoff?.(plan), deck);
      return response;
    });
});
