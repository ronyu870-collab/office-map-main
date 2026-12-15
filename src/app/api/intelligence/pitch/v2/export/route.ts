import { z } from 'zod';
import { clientFileImagesStillApproved, prepareClientFile, readClientFileImages, renderDownload } from '@/src/lib/pitch-v2/download';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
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
export const POST = withPitchRequest(async ({ request, actor, client, ports }, summarize) => {
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return pitchJson({ error: '请填写完整的方案内容，并选择 PPT 或 PDF 格式。' }, 400);
  }

  summarize({ title: input.data.deck.title, pageCount: input.data.deck.slides.length, format: input.data.format });
  if (requiresPitchSourceReplay(input.data.deck)) {
    return pitchJson({ error: '请从原方案工作台下载，以复核引用资料。' }, 409);
  }
  if (input.data.audience !== 'client' && input.data.edition !== 'client') return renderDownload(input.data.deck, input.data.format);

  const authorized = async () => {
    const identity = { p_actor: actor.actorId, p_session: actor.sessionId };
    const [scope, catalog] = await Promise.all([
      client.rpc('pitch_v2_draft_scope', identity).abortSignal(request.signal),
      client.rpc('pitch_studio_access', { ...identity, p_input: { action: 'catalog' } }).abortSignal(request.signal),
    ]);
    const grants = z.object({ scopes: z.array(z.object({ organizationId: z.string(),
      canGenerate: z.boolean(), canClientExport: z.boolean() })) }).safeParse(catalog.data);
    return !scope.error && !catalog.error && grants.success && grants.data.scopes.some(grant =>
      grant.organizationId === scope.data && grant.canGenerate && grant.canClientExport);
  };
  const denied = () => pitchJson({ error: '当前账号没有对客导出权限。' }, 403);
  if (!await authorized()) return denied();
  const readPhotos = (ids: readonly string[]) => ports().readBuildingPhotos?.(ids) ?? Promise.resolve([]);
  const images = await readClientFileImages(input.data.deck, readPhotos);
  const safe = prepareClientFile(input.data.deck, images);
  if (!safe) return pitchJson({ error: '对客内容仍有受限资料或隐私信息，请先完成发前检查。' }, 422);
  const response = await renderDownload(safe, input.data.format, { edition: 'client', clientImages: images });
  if (response.ok && (!await authorized() || !clientFileImagesStillApproved(safe, await readClientFileImages(safe, readPhotos)))) {
    await response.body?.cancel();
    return denied();
  }
  return response;
}, { action: 'PPT_STUDIO_EXPORT', module: 'ppt-studio', target: '提案文件', operation: 'export' });
