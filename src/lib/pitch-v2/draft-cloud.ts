import { packDraft, unpackDraft } from './draft-packing';
import { z } from 'zod';
import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { pitchDraftSchema } from './draft-store';

export const maxCloudDraftBytes = 4_000_000;
export const maxCloudDrafts = 100;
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

export interface PitchDraftCloud {
  list(): Promise<z.infer<typeof draftIndexSchema>>;
  read(id: string, organizationId: string): Promise<z.infer<typeof cloudDraftPayloadSchema> | null>;
  write(input: z.infer<typeof draftMutationSchema> & { draft?: z.infer<typeof pitchDraftSchema> }): Promise<'conflict' | 'rejected' | z.infer<typeof draftReceiptSchema>>;
}

const path = '/api/intelligence/pitch/v2/drafts';

export function createPitchDraftCloud(userId: string, authorize: () => Promise<HeadersInit>): PitchDraftCloud {
  function request(method: 'GET' | 'PUT' | 'DELETE', search = '', body?: unknown) {
    return withRequestTimeout(15_000, undefined, async signal => {
      const headers = new Headers(await authorize());
      headers.set(draftOwnerHeader, userId);
      if (body !== undefined) headers.set('Content-Type', 'application/json');
      signal.throwIfAborted();
      return fetch(path + search, { method, headers, cache: 'no-store', signal,
        body: body === undefined ? undefined : JSON.stringify(body) });
    });
  }

  return {
    async list() {
      const response = await request('GET');
      if (!response.ok) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      return draftIndexSchema.parse(await response.json());
    },
    async read(id, organizationId) {
      const response = await request('GET', '?' + new URLSearchParams({ id, organizationId }));
      if (!response.ok) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      const raw = await response.json();
      if (raw?.item) raw.item.payload = await unpackDraft(raw.item.payload);
      const detail = draftDetailSchema.parse(raw);
      if (detail.organizationId !== organizationId || detail.item && detail.item.draft_id !== id) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      return detail.item;
    },
    async write(input) {
      let body: unknown = input;
      if (input.draft) {
        try {
          const draft = await packDraft({ ...input.draft, editStamp: undefined });
          const payload = { ...input, draft };
          if (new TextEncoder().encode(JSON.stringify(payload)).length > maxCloudDraftBytes) return 'rejected';
          body = payload;
        } catch (error) {
          if (error instanceof RangeError) return 'rejected';
          throw error;
        }
      }
      const response = await request(input.draft ? 'PUT' : 'DELETE', '', body);
      if (response.status === 409) return 'conflict';
      if ([400, 413, 422].includes(response.status)) return 'rejected';
      if (!response.ok) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      const receipt = draftReceiptSchema.parse(await response.json());
      if (receipt.id !== input.id || receipt.revision !== input.revision + 1) throw new Error('PITCH_DRAFT_CLOUD_UNAVAILABLE');
      return receipt;
    },
  };
}
