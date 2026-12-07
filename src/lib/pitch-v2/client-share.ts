import { z } from 'zod';

export const clientShareDays = [1, 7, 30] as const;
export const clientShareReceiptSchema = z.object({ id: z.uuid(), expiresAt: z.iso.datetime({ offset: true }) });
