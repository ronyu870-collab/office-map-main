import { z } from 'zod';
import { pitchJson, withPitchTeamSession } from '@/src/lib/pitch-v2/http';
import { isRestrictedTeamSlide, reusablePitchSlide, teamCapacityError, teamSourceError, teamSlideWriteSchema } from '@/src/lib/pitch-v2/team-slides';

export const runtime = 'nodejs';
const table = 'pitch_v2_team_slides';
const noAccess = () => pitchJson({ error: '没有团队收藏权限' }, 403);
const failed = () => pitchJson({ error: '团队收藏暂不可用' }, 503);
const saveReceipt = z.object({ id: z.uuid(), created: z.boolean() });
const removeReceipt = saveReceipt.pick({ id: true });

// Both service-only RPCs commit the mutation and its private.pitch_events
// entry together. Return success only after the transaction confirms the ID.

export const GET = withPitchTeamSession(async ({ client, userClient, request, userId, sessionId }) => {
  const access = await client.rpc('pitch_v2_team_has_access', { p_actor: userId, p_session: sessionId })
    .abortSignal(request.signal);
  if (access.error) return failed();
  if (access.data !== true) return noAccess();
  const [visible, role] = await Promise.all([
    userClient.from(table).select('id,slide,created_by').order('created_at', { ascending: false }).order('id').limit(60).abortSignal(request.signal),
    client.from('user_roles').select('role').eq('user_id', userId).abortSignal(request.signal).maybeSingle(),
  ]);
  if (visible.error || role.error) return failed();
  return pitchJson({ items: visible.data.flatMap(row => {
    const slide = reusablePitchSlide(row.slide);
    return slide ? [{ id: row.id, slide, canDelete: row.created_by === userId || role.data?.role === 'admin' }] : [];
  }) });
});

export const POST = withPitchTeamSession(async ({ client, request, userId, sessionId }) => {
  if (Number(request.headers.get('content-length')) > 100_000) return pitchJson({ error: '页面内容过多' }, 413);
  const raw = await request.text();
  if (raw.length > 100_000) return pitchJson({ error: '页面内容过多' }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return pitchJson({ error: '页面内容无效' }, 400); }
  const input = teamSlideWriteSchema.safeParse(body);
  if (!input.success) return pitchJson({ error: '页面内容无效' }, 400);
  if (isRestrictedTeamSlide(input.data.slide, input.data.source)) return pitchJson({ error: teamSourceError }, 403);
  const slide = reusablePitchSlide(input.data.slide);
  if (!slide) return pitchJson({ error: '请补全页面内容' }, 400);
  const { error, data } = await client.rpc('pitch_v2_team_save', {
    p_actor: userId, p_session: sessionId, p_id: input.data.id, p_slide: slide,
  }).abortSignal(request.signal);
  if (error?.message === 'PITCH_TEAM_SLIDES_LIMIT') return pitchJson({ error: teamCapacityError }, 409);
  if (error?.code === '23505') return pitchJson({ error: '收藏已变化' }, 409);
  if (error?.code === '42501') return noAccess();
  if (error) return failed();
  const receipt = saveReceipt.safeParse(data);
  if (!receipt.success || receipt.data.id !== input.data.id) return failed();
  return pitchJson({ id: receipt.data.id, slide, canDelete: true }, receipt.data.created ? 201 : 200);
});

export const DELETE = withPitchTeamSession(async ({ client, request, userId, sessionId }) => {
  const id = z.uuid().safeParse(new URL(request.url).searchParams.get('id'));
  if (!id.success) return pitchJson({ error: '收藏编号无效' }, 400);
  const { error, data } = await client.rpc('pitch_v2_team_remove', {
    p_actor: userId, p_session: sessionId, p_id: id.data,
  }).abortSignal(request.signal);
  if (error?.code === '42501') return noAccess();
  if (error) return failed();
  const receipt = removeReceipt.safeParse(data);
  if (!receipt.success || receipt.data.id !== id.data) return failed();
  return pitchJson({ id: receipt.data.id });
});
