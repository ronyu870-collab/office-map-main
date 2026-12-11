import { pitchJson, withPitchRequest } from '@/src/lib/pitch-v2/http';
import {
  cloudDraftPayloadSchema, cloudDraftRowSchema, draftIdSchema, draftMutationSchema, draftOwnerHeader,
  draftReceiptSchema, draftSaveSchema, maxCloudDraftBytes, maxCloudDrafts,
} from '@/src/lib/pitch-v2/draft-cloud';
import { z } from 'zod';

export const runtime = 'nodejs';

const table = 'pitch_v2_drafts';
const denied = () => pitchJson({ error: '当前账号无法访问这份草稿。' }, 403);
const unavailable = () => pitchJson({ error: '暂时无法同步草稿。' }, 503);
const invalid = () => pitchJson({ error: '草稿内容无效。' }, 400);
const tooLarge = () => pitchJson({ error: '草稿内容超出同步大小。' }, 413);
const metadata = 'draft_id,revision,updated_at';

function draftFailure({ code, message }: { code?: string; message?: string }) {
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
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { failure: tooLarge() };
      }
      text += decoder.decode(value, { stream: true });
    }
    const input = schema.safeParse(JSON.parse(text + decoder.decode()));
    return input.success ? { input: input.data } : { failure: invalid() };
  } catch {
    return { failure: invalid() };
  } finally {
    reader.releaseLock();
  }
}

export const GET = withPitchRequest(async ({ client, getUserClient, actor, request }) => {
  if (request.headers.get(draftOwnerHeader) !== actor.actorId) return denied();
  const query = new URL(request.url).searchParams;
  const id = draftIdSchema.optional().safeParse(query.get('id') ?? undefined);
  if (!id.success) return invalid();
  const scope = await client.rpc('pitch_v2_draft_scope', { p_actor: actor.actorId, p_session: actor.sessionId }).abortSignal(request.signal);
  if (scope.error) return unavailable();
  if (typeof scope.data !== 'string' || !scope.data || id.data && query.get('organizationId') !== scope.data) return denied();
  const organizationId = scope.data;
  const visible = getUserClient().from(table);
  if (id.data) {
    const { data, error } = await visible.select(metadata + ',payload')
      .eq('owner_id', actor.actorId).eq('organization_id', organizationId).eq('draft_id', id.data).abortSignal(request.signal).maybeSingle();
    if (error) return unavailable();
    const item = cloudDraftPayloadSchema.nullable().safeParse(data);
    return item.success ? pitchJson({ organizationId, item: item.data }) : unavailable();
  }
  const { data, error } = await visible.select(metadata).eq('owner_id', actor.actorId).eq('organization_id', organizationId)
    .order('updated_at', { ascending: false }).order('draft_id').limit(maxCloudDrafts).abortSignal(request.signal);
  if (error) return unavailable();
  const rows = cloudDraftRowSchema.array().safeParse(data);
  return rows.success ? pitchJson({ organizationId, items: rows.data }) : unavailable();
});

export const PUT = withPitchRequest(async ({ client, actor, request }) => {
  if (request.headers.get(draftOwnerHeader) !== actor.actorId) return denied();
  const { input, failure } = await readInput(request, draftSaveSchema, maxCloudDraftBytes);
  if (failure) return failure;
  const { error, data } = await client.rpc('pitch_v2_draft_save', {
    p_actor: actor.actorId, p_session: actor.sessionId, p_org: input.organizationId,
    p_id: input.id, p_operation: input.operationId, p_expected: input.revision,
    p_payload: { ...input.draft, editStamp: undefined },
  }).abortSignal(request.signal);
  if (error) return draftFailure(error);
  const receipt = draftReceiptSchema.safeParse(data);
  return receipt.success && receipt.data.id === input.id && receipt.data.revision === input.revision + 1
    ? pitchJson(receipt.data) : unavailable();
});

export const DELETE = withPitchRequest(async ({ client, actor, request }) => {
  if (request.headers.get(draftOwnerHeader) !== actor.actorId) return denied();
  const { input, failure } = await readInput(request, draftMutationSchema, 4096);
  if (failure) return failure;
  const { error, data } = await client.rpc('pitch_v2_draft_remove', {
    p_actor: actor.actorId, p_session: actor.sessionId, p_org: input.organizationId,
    p_id: input.id, p_operation: input.operationId, p_expected: input.revision,
  }).abortSignal(request.signal);
  if (error) return draftFailure(error);
  const receipt = draftReceiptSchema.safeParse(data);
  return receipt.success && receipt.data.id === input.id && receipt.data.revision === input.revision + 1
    ? pitchJson(receipt.data) : unavailable();
});
