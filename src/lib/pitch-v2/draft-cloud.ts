import { hasImpersonationHeaders, isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { packDraft, unpackDraft } from './draft-packing';
import { z } from 'zod';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { pitchDraftSchema } from './draft-store';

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
const draftIndexSchema = z.object({ organizationId: organizationSchema, items: z.array(cloudDraftRowSchema).max(maxCloudDrafts) });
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
  list(): Promise<z.infer<typeof draftIndexSchema>>;
  read(id: string, organizationId: string): Promise<z.infer<typeof cloudDraftPayloadSchema> | null>;
  write(input: z.infer<typeof draftMutationSchema> & { draft?: z.infer<typeof pitchDraftSchema> }): Promise<'conflict' | DraftRejection | z.infer<typeof draftReceiptSchema>>;
}

const path = '/api/intelligence/pitch/v2/drafts';

export function createPitchDraftCloud(userId: string, authorize: () => Promise<HeadersInit>, personalOrg?: string): PitchDraftCloud {
  function request(method: 'GET' | 'PUT' | 'DELETE', search = '', body?: unknown) {
    return withRequestTimeout(15_000, undefined, async signal => {
      if (isImpersonationReadOnly()) throw requestError(403);
      const headers = new Headers(await authorize());
      if (isImpersonationReadOnly() || hasImpersonationHeaders(headers)) throw requestError(403);
      headers.set(draftOwnerHeader, userId);
      if (personalOrg) headers.set(personalDraftHeader, '1');
      if (body !== undefined) headers.set('Content-Type', 'application/json');
      signal.throwIfAborted();
      return fetch(path + search, { method, headers, cache: 'no-store', signal,
        body: body === undefined ? undefined : JSON.stringify(body) });
    });
  }

  return {
    async list() {
      const response = await request('GET');
      if (!response.ok) throw await responseError(response);
      const index = draftIndexSchema.parse(await response.json());
      if (personalOrg && index.organizationId !== personalOrg) throw requestError(403);
      return index;
    },
    async read(id, organizationId) {
      if (personalOrg && personalOrg !== organizationId) throw requestError(403);
      const response = await request('GET', '?' + new URLSearchParams({ id, organizationId }));
      if (!response.ok) throw await responseError(response);
      const raw = await response.json();
      if (raw?.item) raw.item.payload = await unpackDraft(raw.item.payload);
      const detail = draftDetailSchema.parse(raw);
      if (detail.organizationId !== organizationId || detail.item && detail.item.draft_id !== id) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      return detail.item;
    },
    async write(input) {
      if (personalOrg && personalOrg !== input.organizationId) throw requestError(403);
      let body: unknown = input;
      if (input.draft) {
        try {
          const draft = await packDraft({ ...input.draft, editStamp: undefined });
          const payload = { ...input, draft };
          if (new TextEncoder().encode(JSON.stringify(payload)).length > maxCloudDraftBytes) return 'size';
          body = payload;
        } catch (error) {
          if (error instanceof RangeError) return 'size';
          throw error;
        }
      }
      const response = await request(input.draft ? 'PUT' : 'DELETE', '', body);
      if (response.status === 409) return 'conflict';
      if (response.status === 413) return 'size';
      if (response.status === 422) return 'quota';
      if (response.status === 400) return 'invalid';
      if (!response.ok) throw await responseError(response);
      const receipt = draftReceiptSchema.parse(await response.json());
      if (receipt.id !== input.id || receipt.revision !== input.revision + 1) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      return receipt;
    },
  };
}
