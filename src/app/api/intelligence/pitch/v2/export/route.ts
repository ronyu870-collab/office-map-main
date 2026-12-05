import { z } from 'zod';
import { exportPitchV2Pdf } from '@/src/lib/pitch-v2/export-pdf';
import { exportPitchV2Pptx } from '@/src/lib/pitch-v2/export-pptx';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';

export const runtime = 'nodejs';

const requestSchema = z.strictObject({
  deck: pitchDeckSchema,
  format: z.enum(['pptx', 'pdf']),
});
const mime = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
};
const noStore = { 'Cache-Control': 'no-store' };

function attachment(title: string, format: keyof typeof mime) {
  const cleaned = Array.from(title.normalize('NFC').replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]/gu, '_')
    .replace(/^[. ]+|[. ]+$/g, '')).slice(0, 100).join('');
  const safe = cleaned || '客户提案';
  const ascii = safe.replace(/[^a-zA-Z0-9._ -]+/g, '-').replace(/^[. -]+|[. -]+$/g, '') || 'pitch';
  const encoded = encodeURIComponent(safe.toWellFormed()).replace(/['()*]/g, char =>
    '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}.${format}"; filename*=UTF-8''${encoded}.${format}`;
}

export async function POST(request: Request) {
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json({ error: '请填写完整的方案内容，并选择 PPT 或 PDF 格式。' }, { status: 400, headers: noStore });
  }

  const { deck, format } = input.data;
  try {
    const bytes = await (format === 'pptx' ? exportPitchV2Pptx(deck) : exportPitchV2Pdf(deck));
    return new Response(Uint8Array.from(bytes), {
      headers: {
        ...noStore,
        'Content-Type': mime[format],
        'Content-Disposition': attachment(deck.title, format),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return Response.json({ error: '方案导出失败，请检查图片后重试。' }, { status: 500, headers: noStore });
  }
}
