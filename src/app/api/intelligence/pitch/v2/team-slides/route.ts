import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { withAuditOutcome } from '@/src/lib/audit/routeOutcome';
import { z } from 'zod';
import { pitchJson, withPitchTeamSession } from '@/src/lib/pitch-v2/http';
import { extractPitchReference, isRestrictedTeamSlide, pitchReferenceColumns, readPitchReference,
  teamSlideSkeleton, reusablePitchSlide, teamCapacityError, teamSourceError, teamSlideWriteSchema } from '@/src/lib/pitch-v2/team-slides';
import { auditPitchDeck } from '@/src/lib/pitch-v2/visual-audit';

export const runtime = 'nodejs';
const table = 'pitch_v2_team_slides';
const noAccess = () => pitchJson({ error: '没有团队收藏权限' }, 403);
const failed = () => pitchJson({ error: '团队收藏暂不可用' }, 503);
const saveReceipt = z.object({ id: z.uuid(), created: z.boolean() });
const removeReceipt = saveReceipt.pick({ id: true });

// A delayed team upload must stay with the owner and organization that
// created it. Older clients without a draft context still use session access.
async function scopeFailure({ client, request, userId, sessionId }: Parameters<Parameters<typeof withPitchTeamSession>[0]>[0]) {
  const owner = request.headers.get('x-pitch-draft-owner');
  const organization = request.headers.get('x-pitch-draft-org');
  if (owner === null && organization === null) return null;
  if (owner !== userId || !organization) return noAccess();
  try {
    const scope = await withRequestTimeout(3_000, request.signal, async signal =>
      client.rpc('pitch_v2_draft_scope', { p_actor: userId, p_session: sessionId }).abortSignal(signal));
    if (scope.error) return scope.error.code === '42501' ? noAccess() : failed();
    return scope.data === organization ? null : noAccess();
  } catch { return failed(); }
}

// Both service-only RPCs commit the mutation and its private.pitch_events
// entry together. Return success only after the transaction confirms the ID.

export const GET = withPitchTeamSession(async context => {
  const denial = await scopeFailure(context);
  if (denial) return denial;
  const { client, userClient, request, userId, sessionId } = context;
  const access = await client.rpc('pitch_v2_team_has_access', { p_actor: userId, p_session: sessionId })
    .abortSignal(request.signal);
  if (access.error) return failed();
  if (access.data !== true) return noAccess();
  const [visible, role] = await Promise.all([
    userClient.from(table).select(`id,slide,created_by,${pitchReferenceColumns}`).order('created_at', { ascending: false }).order('id').limit(60).abortSignal(request.signal),
    client.from('user_roles').select('role').eq('user_id', userId).abortSignal(request.signal).maybeSingle(),
  ]);
  if (visible.error || role.error) return failed();
  return pitchJson({ items: visible.data.flatMap(({ id, slide: original, created_by, ...metadata }) => {
    const slide = teamSlideSkeleton(original);
    return slide ? [{ id, slide, canDelete: created_by === userId || role.data?.role === 'admin',
      referenceProfile: readPitchReference(metadata) }] : [];
  }) });
});

export const POST = withAuditOutcome('intelligence/pitch/v2/team-slides', withPitchTeamSession(async context => {
  const denial = await scopeFailure(context);
  if (denial) return denial;
  const { client, request, userId, sessionId } = context;
  if (Number(request.headers.get('content-length')) > 100_000) return pitchJson({ error: '页面内容过多' }, 413);
  const raw = await request.text();
  if (raw.length > 100_000) return pitchJson({ error: '页面内容过多' }, 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return pitchJson({ error: '页面内容无效' }, 400); }
  const input = teamSlideWriteSchema.safeParse(body);
  if (!input.success) return pitchJson({ error: '页面内容无效' }, 400);
  if (isRestrictedTeamSlide(input.data.slide, input.data.source)) return pitchJson({ error: teamSourceError }, 403);
  const original = reusablePitchSlide(input.data.slide);
  const slide = teamSlideSkeleton(input.data.slide);
  if (!slide || !original) return pitchJson({ error: '请补全页面内容' }, 400);
  const { scenario, themeId = 'colliers-official' } = input.data;
  const reference = scenario && !auditPitchDeck({ title: original.title, themeId, scenario, slides: [original] }).length
    ? extractPitchReference(original, scenario, 100) : undefined;
  if (reference && input.data.tags) reference.reference_tags = [...new Set(input.data.tags)];
  const { error, data } = await client.rpc('pitch_v2_team_save', {
    p_actor: userId, p_session: sessionId, p_id: input.data.id, p_slide: slide, ...(reference && { p_reference: reference }),
  }).abortSignal(request.signal);
  if (error?.message === 'PITCH_TEAM_SLIDES_LIMIT') return pitchJson({ error: teamCapacityError }, 409);
  if (error?.code === '23505') return pitchJson({ error: '收藏已变化' }, 409);
  if (error?.code === '42501') return noAccess();
  if (error) return failed();
  const receipt = saveReceipt.safeParse(data);
  if (!receipt.success || receipt.data.id !== input.data.id) return failed();
  return pitchJson({ id: receipt.data.id, slide, canDelete: true, referenceProfile: reference }, receipt.data.created ? 201 : 200);
}, { action: 'PPT_TEAM_SLIDE_MUTATION', module: 'ppt-studio', target: '团队范例', transactionAudited: true }));

export const DELETE = withAuditOutcome('intelligence/pitch/v2/team-slides', withPitchTeamSession(async context => {
  const denial = await scopeFailure(context);
  if (denial) return denial;
  const { client, request, userId, sessionId } = context;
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
}, { action: 'PPT_TEAM_SLIDE_DELETE', module: 'ppt-studio', target: '团队范例', transactionAudited: true }));
