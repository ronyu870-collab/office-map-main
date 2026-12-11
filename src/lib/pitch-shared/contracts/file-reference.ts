import { z } from 'zod';

export const fileReferenceSchema = z.strictObject({ bucket: z.literal('pitch-studio-private'), path: z.string().regex(/^[\w/-]+\.[a-z0-9]+$/).refine(p => !p.includes('..')), sha256: z.string().regex(/^[a-f0-9]{64}$/), mime: z.string().min(1).max(150), size: z.number().int().positive().max(24 * 1024 * 1024) });
export type FileReference = z.infer<typeof fileReferenceSchema>;
