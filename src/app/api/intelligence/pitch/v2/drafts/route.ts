import { runAbortable, withRequestTimeout } from '@/src/lib/requestTimeout';
import { restorePitchMetadata } from '@/src/lib/pitch-v2/draft-store';
import { cleanDraft } from '@/src/lib/drafts/security';
import { hasImpersonationHeaders } from '@/src/services/impersonationHeaders';
import { canDeleteDraft, evaluatePermission, type PermissionContext } from '@/src/lib/permissions';
import { hasSource } from '@/src/lib/pitch-v2/personal-content';
import { withoutStackingData } from '@/src/lib/pitch-v2/stacking-draft';
import { packDraft, unpackDraft } from '@/src/lib/pitch-v2/draft-packing';
import { pitchJson, pitchFailure, withPitchDraftSession } from '@/src/lib/pitch-v2/http';
import {
  archiveIndex, draftIndexSchema, cloudDraftPayloadSchema, cloudDraftRowSchema, draftIdSchema, draftMutationSchema, draftOwnerHeader,
  draftReceiptSchema, draftSaveSchema, maxCloudDraftBytes, maxCloudDrafts,
} from '@/src/lib/pitch-v2/draft-cloud';
import { z } from 'zod';

export const runtime = 'nodejs';

const loginRevoked = () => pitchJson({ code: 'LOGIN_REVOKED', error: '当前登录已更新，请重新登录后继续同步草稿。' }, 403);
const denied = () => pitchJson({ error: '当前账号无法访问这份草稿。' }, 403);
const unavailable = () => pitchJson({ error: '暂时无法同步草稿。' }, 503);
const invalid = () => pitchJson({ error: '草稿内容无效。' }, 400);
const tooLarge = () => pitchJson({ error: '草稿内容超出同步大小。' }, 413);
const metadata = 'draft_id,revision,updated_at';

function draftFailure({ code, message }: { code?: string; message?: string }) {
  if (message === 'LOGIN_REVOKED' || message === 'LOGIN_REQUIRED') return loginRevoked();
  if (code === '42501') return denied();
  if (code === '22023') return invalid();
  if (code === '23505') return pitchJson({ error: '草稿已有更新，当前编辑仍已保留。', code: 'PITCH_DRAFT_CONFLICT' }, 409);
  if (message === 'PITCH_DRAFT_LIMIT') return pitchJson({ error: '已达到云端草稿数量上限。', code: message }, 422);
  return unavailable();
}

async function readInput<T>(request: Request, schema: z.ZodType<T>, maxBytes: number) {
  if (Number(request.headers.get('content-length')) > maxBytes) return { failure: tooLarge() };
  const reader = request.body?.getReader();
  if (!reader) return { failure: invalid() };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
  const cancel = () => withRequestTimeout(100, undefined, () => reader.cancel()).catch(() => {});
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await runAbortable(signal, () => reader.read());
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await cancel();
        return { failure: tooLarge() };
      }
      text += decoder.decode(value, { stream: true });
    }
    const raw = JSON.parse(text + decoder.decode());
    if (raw?.draft) raw.draft = cleanDraft(await runAbortable(signal, () => unpackDraft(raw.draft)));
    const input = schema.safeParse(raw);
    return input.success ? { input: input.data } : { failure: invalid() };
  } catch (error) {
    await cancel();
    return { failure: error instanceof RangeError ? tooLarge() : invalid() };
  } finally {
    try { reader.releaseLock(); } catch { /* Some streams retain a cancelled read. */ }
  }
}

async function draftDetail(data: unknown, id: string, organizationId: string,
  sourceRevision: () => Promise<string>, permissions: PermissionContext) {
  if (data === null) return pitchJson({ organizationId, item: null });
  const row = cloudDraftRowSchema.extend({ payload: z.unknown() }).safeParse(data);
  if (!row.success) return unavailable();
  const stored = z.record(z.string(), z.unknown()).safeParse(row.data.payload);
  if (!stored.success) return unavailable();
  const { draftAccessRevision, ...document } = stored.data;
  delete document.personalWorkspace;
  const payload = await unpackDraft(document).catch(() => null);
  const item = cloudDraftPayloadSchema.safeParse({ ...row.data, payload: restorePitchMetadata(payload, row.data.updated_at) });
  if (!item.success || item.data.draft_id !== id) return unavailable();
  if (hasSource(item.data.payload)) {
    const current = await sourceRevision();
    if (draftAccessRevision !== undefined && current !== draftAccessRevision) return denied();
  }
  const visible = evaluatePermission(permissions, 'manage') ? item.data.payload : withoutStackingData(item.data.payload);
  return pitchJson({ organizationId, item: { ...item.data, payload: await packDraft(visible) } });
}

export async function GET(request: Request) {
  if (!hasImpersonationHeaders(request.headers)) return getOwnDrafts(request);
  try {
    const { withPitchHistory } = await import('@/src/lib/pitch-v2/history-reader');
    return await withPitchHistory(request, async ({ client, identity, revision, signal, permissions }) => {
      if (request.headers.get(draftOwnerHeader) !== identity.actorId) return denied();
      const params = new URL(request.url).searchParams;
      const query = z.union([
        z.strictObject({}), z.strictObject({ id: draftIdSchema, organizationId: z.string().min(1).max(240) }),
      ]).safeParse(Object.fromEntries(params));
      if (!query.success || params.size !== new Set(params.keys()).size) return invalid();
      const { data, error } = await client.rpc('pitch_history_drafts', query.data).abortSignal(signal);
      if (error) return draftFailure(error);
      const organizationId = data?.organizationId;
      if (typeof organizationId !== 'string' || !organizationId) return unavailable();
      if ('id' in query.data) {
        if (organizationId !== query.data.organizationId) return denied();
        return draftDetail(data.item, query.data.id, organizationId, async () => revision, permissions);
      }
      const rows = cloudDraftRowSchema.extend({ title: z.string().min(1) }).array().max(maxCloudDrafts).safeParse(data.items);
      return rows.success ? pitchJson({ organizationId, items: rows.data }) : unavailable();
    });
  } catch (error) { return pitchFailure(error); }
}

const getOwnDrafts = withPitchDraftSession(async ({ client, getUserClient, actor, request, sourceRevision, permissions }) => {
  if (request.headers.get(draftOwnerHeader) !== actor.actorId) return denied();
  const query = new URL(request.url).searchParams;
  const id = draftIdSchema.optional().safeParse(query.get('id') ?? undefined);
  if (!id.success) return invalid();
  const scope = await client.rpc('pitch_v2_draft_scope', { p_actor: actor.actorId, p_session: actor.sessionId }).abortSignal(request.signal);
  if (scope.error) return scope.error.message === 'LOGIN_REVOKED' ? loginRevoked() : unavailable();
  if (typeof scope.data !== 'string' || !scope.data || id.data && query.get('organizationId') !== scope.data) return denied();
  const organizationId = scope.data;
  if (query.get('archived') === '1') {
    const offset = z.coerce.number().int().min(0).max(1_000_000).safeParse(query.get('offset') ?? 0);
    if (!offset.success || id.data) return invalid();
    const { data, error } = await getUserClient().rpc('pitch_v2_archived_drafts')
      .select(metadata + ',title').eq('owner_id', actor.actorId).eq('organization_id', organizationId)
      .order('updated_at', { ascending: false }).order('draft_id')
      .range(offset.data, offset.data + maxCloudDrafts - 1).abortSignal(request.signal);
    const rows = archiveIndex.safeParse({ organizationId, items: data });
    return !error && rows.success ? pitchJson(rows.data) : unavailable();
  }
  const scoped = getUserClient().rpc('pitch_v2_visible_drafts')
    .select(id.data ? metadata + ',payload' : metadata)
    .eq('owner_id', actor.actorId)
    .eq('organization_id', organizationId);
  const { data, error } = id.data
    ? await scoped.eq('draft_id', id.data).abortSignal(request.signal).maybeSingle()
    : await scoped.order('updated_at', { ascending: false }).order('draft_id').limit(maxCloudDrafts).abortSignal(request.signal);
  if (error) return error.message === 'LOGIN_REVOKED' ? loginRevoked() : unavailable();
  if (id.data) {
    return draftDetail(data, id.data, organizationId, sourceRevision, permissions);
  }
  const rows = draftIndexSchema.safeParse({ organizationId, items: data });
  return rows.success ? pitchJson(rows.data) : unavailable();
});

export const PUT = withPitchDraftSession(async ({ client, actor, request, sourceRevision, permissions }) => {
  // Only the verified login crosses the service boundary. The SQL writer
  // serializes this late autosave against start, switch, cancel and exit.
  if (!z.uuid().safeParse(actor.sessionId).success) return loginRevoked();
  if (!evaluatePermission(permissions, 'draft_write')) return denied();
  if (request.headers.get(draftOwnerHeader) !== actor.actorId) return denied();
  const { input, failure } = await readInput(request, draftSaveSchema, maxCloudDraftBytes);
  if (failure) return failure;
  const revision = hasSource(input.draft) ? await sourceRevision() : undefined;
  const packed = await packDraft({ ...input.draft, editStamp: undefined });
  // Empty optional source fields are common on personal decks. Never leave
  // classification of a new save to the conservative legacy SQL fallback.
  const payload = { ...packed, draftAccessRevision: revision ?? 'personal' };
  if (Buffer.byteLength(JSON.stringify(payload)) > maxCloudDraftBytes) return tooLarge();
  const { error, data } = await client.rpc('pitch_v2_draft_save', {
    p_actor: actor.actorId, p_session: actor.sessionId, p_org: input.organizationId,
    p_id: input.id, p_operation: input.operationId, p_expected: input.revision,
    p_payload: payload,
  }).abortSignal(request.signal);
  if (error) return draftFailure(error);
  const receipt = draftReceiptSchema.safeParse(data);
  return receipt.success && receipt.data.id === input.id && receipt.data.revision === input.revision + 1
    ? pitchJson(receipt.data) : unavailable();
});

export const PATCH = withPitchDraftSession(async ({ client, getUserClient, actor, request, permissions }) => {
  if (!z.uuid().safeParse(actor.sessionId).success) return loginRevoked();
  const owner = request.headers.get(draftOwnerHeader);
  if (!owner || !z.uuid().safeParse(owner).success) return denied();
  // Older offline clients may still send DELETE. It cannot call the previous removal RPC.
  const action = request.method === 'DELETE' ? z.literal('archive').default('archive') : z.enum(['archive', 'restore']);
  const { input, failure } = await readInput(request, draftMutationSchema.extend({ action }), 4096);
  if (failure) return failure;
  if (input.action === 'restore'
    ? owner !== actor.actorId || !evaluatePermission(permissions, 'draft_write')
    : !canDeleteDraft(permissions, actor.actorId, owner)) return denied();
  const args = { p_org: input.organizationId, p_id: input.id, p_operation: input.operationId, p_expected: input.revision };
  const { error, data } = input.action === 'restore'
    ? await getUserClient().rpc('pitch_v2_draft_restore', args).abortSignal(request.signal)
    : await client.rpc('pitch_v2_draft_archive', { ...args, p_actor: actor.actorId, p_session: actor.sessionId, p_owner: owner }).abortSignal(request.signal);
  if (error) return draftFailure(error);
  const receipt = draftReceiptSchema.safeParse(data);
  return receipt.success && receipt.data.id === input.id && receipt.data.revision === input.revision + 1
    ? pitchJson(receipt.data) : unavailable();
});

export const DELETE = PATCH;
