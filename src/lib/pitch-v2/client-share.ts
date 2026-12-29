import { z } from 'zod';

export const clientShareDays = [1, 7, 30] as const;
export const clientShareReceiptSchema = z.object({ id: z.uuid(), expiresAt: z.iso.datetime({ offset: true }) });

export const clientEligibilitySchema = z.object({ projectVersion: z.number().int().positive(), audienceAllowed: z.boolean(),
  pages: z.array(z.object({ reasons: z.array(z.string()) })) });

export function canShareProject(report: z.infer<typeof clientEligibilitySchema>) {
  return report.audienceAllowed && report.pages.length > 0 && report.pages.every(page => !page.reasons.length);
}

export const tourSlots = ['weekday-morning', 'weekday-afternoon', 'flexible'] as const;
export const tourSlotLabels = {
  'weekday-morning': ['工作日上午', 'Weekday morning'],
  'weekday-afternoon': ['工作日下午', 'Weekday afternoon'],
  flexible: ['时间灵活', 'Flexible'],
} as const;

// The retry cache holds only opaque keys and random operation IDs. Include the
// link in the digest, and use the same field order for restore and submit.
export async function tourAttemptKey(share: string, fields: {
  buildings: string[]; slot: FormDataEntryValue | null; name: string; company?: string; contact: string;
}) {
  const value = JSON.stringify([share, [...fields.buildings].sort(), fields.slot,
    fields.company?.trim() || '', fields.name.trim(), fields.contact.trim()]);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
}

const contactText = (min: number, max: number) => z.string().trim().min(min).max(max)
  .refine(value => !/\p{Cc}/u.test(value));
export const tourBuildingSchema = contactText(1, 100);
const tourFields = {
  buildings: z.array(tourBuildingSchema).min(1).max(2).refine(values => new Set(values).size === values.length),
  slot: z.enum(tourSlots),
  name: contactText(1, 60),
  company: contactText(1, 100).optional(),
  contact: contactText(3, 120),
};
export const tourRequestSchema = z.strictObject({ requestId: z.uuid(), ...tourFields });

export const shareTelemetrySchema = z.strictObject({
  visitId: z.uuid(),
  requestId: z.uuid(),
  page: z.number().int().min(1).max(50),
  seconds: z.number().int().min(0).max(3600),
});

export const shareInsightsSchema = z.object({
  activeLink: clientShareReceiptSchema.extend({
    visits: z.number().int().nonnegative(),
    longestPage: z.number().int().min(1).max(50).nullable(),
  }).nullable(),
  tourCount: z.number().int().nonnegative(),
  tours: z.array(tourRequestSchema.extend({
    shareId: z.uuid(), createdAt: z.iso.datetime({ offset: true }),
  })).max(25),
});
export type ShareInsights = z.infer<typeof shareInsightsSchema>;
