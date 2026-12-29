import { cancelDelivery } from '@/src/lib/audit/protectedDelivery';
import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { clientFileImagesStillApproved, prepareClientFile, readClientFileImages } from '@/src/lib/pitch-v2/download';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { pitchExportOrganization, pitchPdfStatus, renderPitchDownload } from '@/src/lib/pitch-v2/server-pdf-export';
import { requiresPitchSourceReplay } from '@/src/lib/pitch-v2/source-replay';
import { pitchDeckSchema } from '@/src/lib/pitch-v2/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

const requestSchema = z.strictObject({
  deck: pitchDeckSchema,
  audience: z.literal('client').optional(),
  edition: z.enum(['internal', 'client']).optional(),
  format: z.enum(['pptx', 'pdf']),
});
export const GET = withPitchRequest((context, summarize) => {
  summarize({ format: 'pdf' });
  return pitchPdfStatus(context);
}, { action: 'PPT_STUDIO_PDF_JOB', module: 'ppt-studio', target: 'PDF 生成进度', operation: 'export-status' });

export const POST = withAuditOutcome('intelligence/pitch/v2/export', withPitchRequest(async (context, summarize) => {
  const { request, ports } = context;
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return pitchJson({ error: '请填写完整的方案内容，并选择 PPT 或 PDF 格式。' }, 400);
  }

  summarize({ title: input.data.deck.title, pageCount: input.data.deck.slides.length, format: input.data.format });
  if (requiresPitchSourceReplay(input.data.deck)) {
    return pitchJson({ error: '请从原方案工作台下载，以复核引用资料。' }, 409);
  }
  const admission = { source: 'direct' as const, input: input.data };
  if (input.data.audience !== 'client' && input.data.edition !== 'client') {
    return renderPitchDownload(context, input.data.deck, input.data.format, {}, admission);
  }

  const authorized = () => pitchExportOrganization(context, 'client');
  const denied = () => pitchJson({ error: '当前账号没有对客导出权限。' }, 403);
  const organization = await authorized();
  if (!organization) return denied();
  const readPhotos = (ids: readonly string[]) => ports().readBuildingPhotos?.(ids) ?? Promise.resolve([]);
  const images = await readClientFileImages(input.data.deck, readPhotos);
  const safe = prepareClientFile(input.data.deck, images);
  if (!safe) return pitchJson({ error: '对客内容仍有受限资料或隐私信息，请先完成发前检查。' }, 422);
  const response = await renderPitchDownload(context, safe, input.data.format, { edition: 'client', clientImages: images },
    { ...admission, organization });
  if (!response.ok) return response;
  try {
    if (await authorized() === organization
      && clientFileImagesStillApproved(safe, await readClientFileImages(safe, readPhotos))) return response;
  } catch (error) {
    await cancelDelivery(response, error);
    throw error;
  }
  await cancelDelivery(response);
  return denied();
}, { action: 'PPT_STUDIO_EXPORT', module: 'ppt-studio', target: '提案文件', operation: 'export' }));
