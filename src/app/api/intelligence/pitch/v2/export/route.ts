import { z } from 'zod';
import { renderDownload } from '@/src/lib/pitch-v2/download';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';

export const runtime = 'nodejs';

const requestSchema = z.strictObject({
  deck: pitchDeckSchema,
  format: z.enum(['pptx', 'pdf']),
});
export async function POST(request: Request) {
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json({ error: '请填写完整的方案内容，并选择 PPT 或 PDF 格式。' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }

  return renderDownload(input.data.deck, input.data.format);
}
