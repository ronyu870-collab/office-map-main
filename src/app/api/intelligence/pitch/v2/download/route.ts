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
  const rows = ids.length ? await ports.searchBuildings({ buildingIds: ids, limit: ids.length }) : [];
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
  return renderDownload(deck, format);
});
