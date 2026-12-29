import { hasImpersonationHeaders, isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { backgroundPack } from './draft-background';
import { unpackDraft } from './draft-packing';
import { z } from 'zod';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { pitchDraftSchema, restorePitchMetadata } from './draft-store';

export const maxCloudDraftBytes = 4_000_000;
export const maxCloudDrafts = 100;
export const personalDraftHeader = 'x-pitch-personal';
export const draftOwnerHeader = 'x-pitch-draft-owner';

export const draftIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const organizationSchema = z.string().min(1).max(240);
const revisionSchema = z.number().int().positive().max(2_147_483_647);
export const draftMutationSchema = z.object({
  organizationId: organizationSchema,
  id: draftIdSchema,
  operationId: z.uuid(),
  revision: revisionSchema.or(z.literal(0)),
});
export const draftSaveSchema = draftMutationSchema.extend({ draft: pitchDraftSchema })
  .refine(value => value.id === value.draft.id);
export const draftReceiptSchema = z.object({ id: draftIdSchema, revision: revisionSchema });

export const cloudDraftRowSchema = z.object({
  draft_id: draftIdSchema,
  revision: revisionSchema,
  updated_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
});
export const cloudDraftPayloadSchema = cloudDraftRowSchema.extend({ payload: pitchDraftSchema })
  .refine(row => row.payload.id === row.draft_id);
// One malformed legacy row must not hide unrelated work. A filtered or
// capped page is never evidence that a missing local draft was archived.
function indexSchema<Row extends { draft_id: string }>(rowSchema: z.ZodType<Row>) {
  return z.object({
    organizationId: organizationSchema, items: z.array(z.unknown()).max(maxCloudDrafts),
    partial: z.boolean().optional(), more: z.boolean().optional(),
  }).transform(({ organizationId, items, partial, more }) => {
    const rows = new Map<string, Row>();
    for (const item of items) {
      const row = rowSchema.safeParse(item);
      if (row.success && !rows.has(row.data.draft_id)) rows.set(row.data.draft_id, row.data);
    }
    const capped = more || items.length === maxCloudDrafts;
    return { organizationId, items: [...rows.values()],
      ...((partial || rows.size !== items.length || capped) && { partial: true }), ...(capped && { more: true }) };
  });
}

export const draftIndexSchema = indexSchema(cloudDraftRowSchema);
export const archivedRowSchema = cloudDraftRowSchema.extend({ title: z.string().min(1).max(240) });
export type ArchivedPitchDraft = z.infer<typeof archivedRowSchema>;
export const archiveIndex = indexSchema(archivedRowSchema);
const draftDetailSchema = z.object({ organizationId: organizationSchema, item: cloudDraftPayloadSchema.nullable() });

export type DraftRejection = 'rejected' | 'size' | 'quota' | 'invalid';
export type DraftFailure = 'expired' | 'revoked' | 'denied' | 'timeout' | 'unavailable';

function requestError(status: number) {
  return Object.assign(new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE'), { status });
}

async function responseError(response: Response) {
  const error = requestError(response.status);
  if (response.status === 403) {
    // Ordinary permission errors (including empty or non-JSON responses) stay denied.
    const body = await response.json().catch(() => null);
    if (body?.code === 'LOGIN_REVOKED') return Object.assign(error, { code: 'LOGIN_REVOKED' });
  }
  return error;
}

export interface PitchDraftCloud {
  archived?(offset?: number): Promise<z.infer<typeof archiveIndex>>;
  restore?(input: z.infer<typeof draftMutationSchema>): Promise<z.infer<typeof draftReceiptSchema>>;
  list(): Promise<z.infer<typeof draftIndexSchema>>;
  read(id: string, organizationId: string): Promise<z.infer<typeof cloudDraftPayloadSchema> | null>;
  write(input: z.infer<typeof draftMutationSchema> & { draft?: z.infer<typeof pitchDraftSchema> }): Promise<'conflict' | DraftRejection | z.infer<typeof draftReceiptSchema>>;
}

const path = '/api/intelligence/pitch/v2/drafts';

export function createPitchDraftCloud(userId: string, authorize: () => Promise<HeadersInit>, personalOrg?: string): PitchDraftCloud {
  // The same deadline covers packing, authorization, transport, JSON and
  // unpacking. An abandoned pack must never start a late write.
  const bounded = <T>(task: (signal: AbortSignal) => Promise<T>) => withRequestTimeout(15_000, undefined, task);
  async function request(signal: AbortSignal, method: 'GET' | 'PUT' | 'PATCH', search = '', body?: unknown) {
    signal.throwIfAborted();
    if (isImpersonationReadOnly()) throw requestError(403);
    const headers = new Headers(await authorize());
    if (isImpersonationReadOnly() || hasImpersonationHeaders(headers)) throw requestError(403);
    headers.set(draftOwnerHeader, userId);
    if (personalOrg) headers.set(personalDraftHeader, '1');
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    signal.throwIfAborted();
    const response = await fetch(path + search, { method, headers, cache: 'no-store', signal,
      body: body === undefined ? undefined : JSON.stringify(body) });
    signal.throwIfAborted();
    if (isImpersonationReadOnly()) throw requestError(403);
    return response;
  }

  return {
    list: () => bounded(async signal => {
      const response = await request(signal, 'GET');
      if (!response.ok) throw await responseError(response);
      const index = draftIndexSchema.parse(await response.json());
      if (personalOrg && index.organizationId !== personalOrg) throw requestError(403);
      return index;
    }),
    archived: (offset = 0) => bounded(async signal => {
      const response = await request(signal, 'GET', '?archived=1&offset=' + offset);
      if (!response.ok) throw await responseError(response);
      const index = archiveIndex.parse(await response.json());
      if (personalOrg && index.organizationId !== personalOrg) throw requestError(403);
      return index;
    }),
    restore: input => bounded(async signal => {
      if (personalOrg && personalOrg !== input.organizationId) throw requestError(403);
      const response = await request(signal, 'PATCH', '', { ...input, action: 'restore' });
      if (!response.ok) throw await responseError(response);
      const receipt = draftReceiptSchema.parse(await response.json());
      if (receipt.id !== input.id || receipt.revision !== input.revision + 1) throw requestError(503);
      return receipt;
    }),
    read: (id, organizationId) => bounded(async signal => {
      if (personalOrg && personalOrg !== organizationId) throw requestError(403);
      const response = await request(signal, 'GET', '?' + new URLSearchParams({ id, organizationId }));
      if (!response.ok) throw await responseError(response);
      const raw = await response.json();
      signal.throwIfAborted();
      if (raw?.item) raw.item.payload = restorePitchMetadata(await unpackDraft(raw.item.payload), raw.item.updated_at);
      const detail = draftDetailSchema.parse(raw);
      if (detail.organizationId !== organizationId || detail.item && detail.item.draft_id !== id) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      return detail.item;
    }),
    write: input => bounded<Awaited<ReturnType<PitchDraftCloud['write']>>>(async signal => {
      if (personalOrg && personalOrg !== input.organizationId) throw requestError(403);
      let body: unknown = input;
      if (input.draft) {
        try {
          const draft = await backgroundPack({ ...input.draft, editStamp: undefined });
          const payload = { ...input, draft };
          if (new TextEncoder().encode(JSON.stringify(payload)).length > maxCloudDraftBytes) return 'size';
          body = payload;
        } catch (error) {
          if (error instanceof RangeError) return 'size';
          throw error;
        }
      }
      const response = input.draft ? await request(signal, 'PUT', '', body) : await request(signal, 'PATCH', '', { ...input, action: 'archive' });
      if (response.status === 409) return 'conflict';
      if (response.status === 413) return 'size';
      if (response.status === 422) return 'quota';
      if (response.status === 400) return 'invalid';
      if (!response.ok) throw await responseError(response);
      const receipt = draftReceiptSchema.parse(await response.json());
      if (receipt.id !== input.id || receipt.revision !== input.revision + 1) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      return receipt;
    }),
  };
}
