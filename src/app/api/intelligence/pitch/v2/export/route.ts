import { z } from 'zod';
import { renderDownload } from '@/src/lib/pitch-v2/download';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { requiresPitchSourceReplay } from '@/src/lib/pitch-v2/source-replay';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

const requestSchema = z.strictObject({
  deck: pitchDeckSchema,
  format: z.enum(['pptx', 'pdf']),
});
export const POST = withPitchRequest(async ({ request }, summarize) => {
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return pitchJson({ error: '请填写完整的方案内容，并选择 PPT 或 PDF 格式。' }, 400);
  }

  summarize({ title: input.data.deck.title, pageCount: input.data.deck.slides.length, format: input.data.format });
  if (requiresPitchSourceReplay(input.data.deck)) {
    return pitchJson({ error: '请从原方案工作台下载，以复核引用资料。' }, 409);
  }
  return renderDownload(input.data.deck, input.data.format);
}, { action: 'PPT_STUDIO_EXPORT', module: 'ppt-studio', target: '提案文件', operation: 'export' });
