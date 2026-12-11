import { z } from 'zod';

export const approvedShareSourceSchema = z.strictObject({ projectId: z.uuid(), revision: z.number().int().positive() });
export type ApprovedShareSource = z.infer<typeof approvedShareSourceSchema>;
