import 'server-only';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { readQueryBody } from '@/src/lib/intelligence/query/httpBody';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { clientShareDays, clientShareReceiptSchema } from '@/src/lib/pitch-v2/client-share';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { presentationDeckSchema } from '@/src/lib/pitch-v2/presentation';
import { approvedShareSourceSchema, renderApprovedShare } from './client-share-source';
import { pitchDependencies } from '../data/store';

const shareInput = z.strictObject({
  expiresInDays: z.literal(clientShareDays).default(7),
  clientApproved: z.literal(true),
  requestId: z.uuid(),
  sourceProject: approvedShareSourceSchema,
});
const shareOutput = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unavailable') }),
  z.object({ status: z.literal('ready'), expiresAt: z.iso.datetime({ offset: true }), deck: presentationDeckSchema }),
]);

export const createV2ClientShare = withPitchRequest(async ({ request, client, actor }) => {
  if (!isQuerySameOrigin(request)) return pitchJson({ error: '请从当前工作台创建分享链接。' }, 403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return pitchJson({ error: '无法读取提案，请刷新页面后重试。' }, 415);
  }
  const body = await readQueryBody(request, randomBytes(32), 10_000, 512 * 1024);
  if (body.rejection) {
    return body.rejection === 'body_too_large'
      ? pitchJson({ error: '提案体积过大，请精简内容或改用公开图库。' }, 413)
      : pitchJson({ error: '提案上传中断，请重试。' }, 400);
  }
  let raw: unknown;
  try { raw = JSON.parse(body.text ?? ''); }
  catch { return pitchJson({ error: '无法读取提案，请刷新页面后重试。' }, 400); }
  const input = shareInput.safeParse(raw);
  if (!input.success) {
    return pitchJson({ error: '请从已核验的对客项目创建链接。编辑草稿仅供内部使用。' }, 403);
  }
  const { sourceProject, requestId, expiresInDays } = input.data;
  let scene;
  try {
    scene = presentationDeckSchema.parse(await renderApprovedShare({ client, identity: actor, signal: request.signal }, sourceProject));
  } catch (failure) {
    const code = failure instanceof Error ? failure.message : '';
    if (code === 'PITCH_DENIED') return pitchJson({ error: '所选项目含未经核验的对客页面或素材。' }, 403);
    if (code === 'PITCH_CONFLICT') return pitchJson({ error: '项目版本已变更，请重新打开并核对。' }, 409);
    if (code === 'PITCH_SHARE_TOO_LARGE') return pitchJson({ error: '演示体积过大，请精简对客稿。' }, 413);
    throw failure;
  }
  const { data, error } = await client.rpc('pitch_workspace_v2_share_create', {
    p_actor: actor.actorId, p_session: actor.sessionId, p_days: expiresInDays,
    p_request: requestId, p_project: sourceProject.projectId, p_revision: sourceProject.revision, p_snapshot: scene,
  }).abortSignal(request.signal);
  if (error?.code === '23505') return pitchJson({ error: '请求条件已变更，请重新创建链接。' }, 409);
  if (error?.code === '42501') return pitchJson({ error: '当前账号没有对客分享权限。' }, 403);
  if (error || !clientShareReceiptSchema.safeParse(data).success) {
    return pitchJson({ error: '分享服务暂不可用，请稍后重试。稿件仍可继续编辑。' }, 503);
  }
  return pitchJson(clientShareReceiptSchema.parse(data), 201);
});

export async function readV2ClientShare(id: string) {
  const { client } = pitchDependencies();
  const { data, error } = await client.rpc('pitch_workspace_v2_share_read', { p_share: id })
    .abortSignal(AbortSignal.timeout(3_500));
  if (error) throw new Error('PITCH_SHARE_UNAVAILABLE');
  if (data === null) return null;
  const result = shareOutput.parse(data);
  if (result.status === 'ready' && result.deck.slides.some(page => page.marks.length !== 1 ||
    page.marks[0].kind !== 'image' || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(page.marks[0].media.src))) {
    throw new Error('PITCH_SHARE_UNAVAILABLE');
  }
  return result;
}
