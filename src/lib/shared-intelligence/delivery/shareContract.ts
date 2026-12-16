import { z } from 'zod';
import { sanitizeForClientEdition } from './desensitization';

export const editionSchema = z.enum(['internal', 'client']);
export const followUpSchema = z.enum(['pending', 'contacted', 'scheduled', 'closed']);
const instant = z.iso.datetime({ offset: true });
export const clientShareSchema = z.object({
  id: z.uuid(), edition: editionSchema, expires_at: instant, revoked_at: instant.nullable(),
  revoked_by: z.uuid().nullable(), revoke_reason: z.string().nullable(), view_count: z.number().int().nonnegative(),
}).refine(row => row.revoked_at !== null || (row.revoked_by === null && row.revoke_reason === null));
export const tourRequestSchema = z.object({
  id: z.uuid(), share_id: z.uuid(), assigned_to: z.uuid().nullable(), follow_up_status: followUpSchema,
});
export type ClientShare = z.infer<typeof clientShareSchema>;
export type TourRequest = z.infer<typeof tourRequestSchema>;
export type ShareStatus = 'active' | 'expired' | 'revoked';

export function getShareStatus(share: Pick<ClientShare, 'revoked_at' | 'expires_at'>, now = new Date()): ShareStatus {
  if (share.revoked_at !== null) return 'revoked';
  return Date.parse(share.expires_at) > now.getTime() ? 'active' : 'expired';
}

export function clientSharePayload(share: ClientShare, payload: unknown, now = new Date()) {
  const parsed = clientShareSchema.safeParse(share);
  if (!parsed.success || parsed.data.edition !== 'client' || getShareStatus(parsed.data, now) !== 'active') return null;
  return sanitizeForClientEdition(payload);
}
