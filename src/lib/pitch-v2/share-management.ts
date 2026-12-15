import { z } from 'zod';

const shareStatus = z.enum(['active', 'expired', 'revoked']);
export const followUpStatus = z.enum(['pending', 'contacted', 'scheduled', 'closed']);

const share = z.object({
  id: z.uuid(),
  title: z.string(),
  creatorName: z.string().nullable(),
  edition: z.enum(['client', 'internal']),
  createdAt: z.string().nullable(),
  expiresAt: z.string(),
  status: shareStatus,
  viewCount: z.int().nonnegative(),
  bookingCount: z.int().nonnegative(),
});

export const bookingReceipt = z.object({
  id: z.uuid(),
  assignedTo: z.uuid().nullable(),
  assigneeName: z.string().nullable(),
  followUpStatus,
  followUpNote: z.string().nullable(),
  updatedAt: z.string(),
});

const booking = bookingReceipt.extend({
  shareId: z.uuid().nullable(),
  shareTitle: z.string().nullable(),
  name: z.string().nullable(),
  company: z.string().nullable(),
  contact: z.string().nullable(),
  buildings: z.array(z.string()),
  slot: z.string().nullable(),
  createdAt: z.string(),
});

export const shareManagementSnapshot = z.object({
  canAssign: z.boolean(),
  shares: z.array(share),
  bookings: z.array(booking),
  advisors: z.array(z.object({ id: z.uuid(), name: z.string() })),
});

export const revokeReceipt = z.object({ id: z.uuid(), revokedAt: z.string() });
export const shareManagementMutation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('revoke'), shareId: z.uuid(), reason: z.string().trim().max(500).optional() }),
  z.strictObject({
    action: z.literal('update_booking'),
    requestId: z.uuid(),
    followUpStatus,
    assignedTo: z.uuid().optional(),
    followUpNote: z.string().trim().max(2000).optional(),
  }),
]);

export type ShareManagementSnapshot = z.infer<typeof shareManagementSnapshot>;
export type ShareManagementMutation = z.infer<typeof shareManagementMutation>;
export type ManagedShare = z.infer<typeof share>;
export type ManagedBooking = z.infer<typeof booking>;
export type TourFollowUpStatus = z.infer<typeof followUpStatus>;
