import 'server-only';
import { sanitizeForClientEdition } from '@/src/lib/shared-intelligence/delivery';
import { accessShare, CLIENT_SHARE_COPY_POLICY, sharePolicy, verifySharePolicy } from './share-access';
import { unsafeClientCopy, hasRestrictedPublishedPitchCopy } from '@/src/lib/pitch-v2/published-copy';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { readQueryBody } from '@/src/lib/intelligence/query/httpBody';
import { isQuerySameOrigin } from '@/src/lib/intelligence/query/sameOrigin';
import { clientShareDays, clientShareReceiptSchema, shareInsightsSchema } from '@/src/lib/pitch-v2/client-share';
import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import { presentationDeckSchema, type PresentationDeck } from '@/src/lib/pitch-v2/presentation';
import { approvedShareSourceSchema } from '../contracts/approved-share-source';
import { authorizePitch, pitchDependencies } from '../data/store';

const shareInput = z.strictObject({
  expiresInDays: z.literal(clientShareDays).default(7),
  allowPdf: z.boolean().default(false),
  password: z.string().min(8).max(128).refine(value => value.trim().length >= 8).optional(),
  clientApproved: z.literal(true),
  requestId: z.uuid(),
  allowTourBooking: z.boolean().default(false),
  sourceProject: approvedShareSourceSchema,
});
const shareOutput = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unavailable') }),
  z.object({ status: z.literal('ready'), expiresAt: z.iso.datetime({ offset: true }), allowTourBooking: z.boolean().default(false), deck: presentationDeckSchema }),
]);

function isCleanClientSnapshot(deck: PresentationDeck) {
  return !unsafeClientCopy(deck) && !hasRestrictedPublishedPitchCopy(deck)
    && JSON.stringify(sanitizeForClientEdition(deck)) === JSON.stringify(deck);
}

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
  const { sourceProject, requestId, expiresInDays, allowTourBooking } = input.data;
  let scene;
  try {
    const { renderApprovedShare } = await import('./client-share-source');
    scene = presentationDeckSchema.parse(await renderApprovedShare({ client, identity: actor, signal: request.signal }, sourceProject));
  } catch (failure) {
    const code = failure instanceof Error ? failure.message : '';
    if (code === 'PITCH_DENIED') return pitchJson({ error: '所选项目含未经核验的对客页面或素材。' }, 403);
    if (code === 'PITCH_CONFLICT') return pitchJson({ error: '项目版本已变更，请重新打开并核对。' }, 409);
    if (code === 'PITCH_SHARE_TOO_LARGE') return pitchJson({ error: '演示体积过大，请精简对客稿。' }, 413);
    throw failure;
  }
  if (allowTourBooking && (!scene.tourBuildings?.length || !scene.slides.some(page => page.interaction?.kind === 'closing-contact'))) {
    return pitchJson({ error: '请在已审核的稿件中加入封底联系页和候选楼宇，再开启预约。' }, 422);
  }
  if (!allowTourBooking) delete scene.tourBuildings;
  if (!isCleanClientSnapshot(scene)) return pitchJson({ error: '请先清除对客稿中的保密信息。' }, 403);
  const access = await sharePolicy(input.data.allowPdf, input.data.password);
  const { data, error } = await client.rpc('pitch_workspace_v2_share_create', {
    p_actor: actor.actorId, p_session: actor.sessionId, p_days: expiresInDays,
    p_request: requestId, p_project: sourceProject.projectId, p_revision: sourceProject.revision,
    p_snapshot: { ...scene, access, clientCopyPolicy: CLIENT_SHARE_COPY_POLICY }, p_allow_tour_booking: allowTourBooking,
  }).abortSignal(request.signal);
  if (error?.code === '23505') return pitchJson({ error: '请求条件已变更，请重新创建链接。' }, 409);
  if (error?.code === '42501') return pitchJson({ error: '当前账号没有对客分享权限。' }, 403);
  if (error || !clientShareReceiptSchema.safeParse(data).success) {
    return pitchJson({ error: '分享服务暂不可用，请稍后重试。稿件仍可继续编辑。' }, 503);
  }
  const receipt = clientShareReceiptSchema.parse(data);
  if (!await verifySharePolicy(receipt.id, input.data.allowPdf, input.data.password)) {
    return pitchJson({ error: '链接权限与本次设置不一致，请重新创建链接。' }, 409);
  }
  return pitchJson(receipt, 201);
}, { action: 'PITCH_SHARE_CREATE', module: 'pitch', target: '客户分享链接', transactionAudited: true });

export async function readV2ClientShare(id: string, request?: Request) {
  const access = await accessShare(id, request);
  if (!access) return null;
  if (access.status === 'expired' || access.status === 'revoked') return { status: access.status };
  if (access.status === 'locked') return { status: 'locked' } as const;
  if (access.status !== 'ready') return { status: 'unavailable' } as const;
  const result = shareOutput.parse(access.data);
  if (result.status !== 'ready') return result;
  // Stored slides are rasterized. Removing only their reading text could leave
  // the same confidential copy visible in the saved image.
  if (!isCleanClientSnapshot(result.deck) ||
    result.deck.slides.some(page => page.marks.length !== 1 || page.marks[0].kind !== 'image' ||
      !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(page.marks[0].media.src) || page.marks[0].media.fallbackSrc)) {
    return { status: 'unavailable' } as const;
  }
  return { ...result, ...(access.allowPdf && { allowPdf: true }) };
}

const insightsQuery = z.object({
  projectId: z.uuid(),
  revision: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().max(2_147_483_647)),
  shareId: z.uuid().nullable(),
  offset: z.string().regex(/^\d{1,7}$/).transform(Number).pipe(z.number().max(1_000_000)),
});

export async function getShareInsights(request: Request) {
  if (request.method !== 'GET') return pitchJson(null, 405);
  const query = new URL(request.url).searchParams;
  const parsed = insightsQuery.safeParse({
    projectId: query.get('projectId'), revision: query.get('revision'),
    shareId: query.get('shareId'), offset: query.get('offset') ?? '0',
  });
  if (!parsed.success) return pitchJson(null, 400);
  const { projectId, revision, shareId, offset } = parsed.data;
  try {
    const { client, identity, signal } = await authorizePitch(request, pitchDependencies());
    const { data, error } = await client.rpc('pitch_v2_share_insights', {
      p_actor: identity.actorId, p_session: identity.sessionId, p_project: projectId, p_revision: revision,
      p_share: shareId, p_offset: offset,
    }).abortSignal(signal);
    if (error) return pitchJson(null, error.code === '42501' ? 403 : 503);
    return pitchJson(shareInsightsSchema.parse(data));
  } catch (failure) {
    const code = failure instanceof Error ? failure.message : '';
    if (code === 'QUERY_UNAUTHENTICATED') return pitchJson(null, 401);
    if (code === 'QUERY_DENIED' || code === 'PITCH_DENIED') return pitchJson(null, 403);
    return pitchJson(null, 503);
  }
}
