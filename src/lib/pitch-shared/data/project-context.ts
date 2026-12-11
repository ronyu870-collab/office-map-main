import { z } from 'zod';

export const projectContextSchema = z.strictObject({
  buildingIds: z.array(z.uuid()).max(20).default([]),
  client: z.string().max(160).default(""),
  business: z.string().max(100).default(""),
  language: z.enum(["zh", "en"]).default("zh"),
  period: z
    .string()
    .regex(/^\d{4}-Q[1-4]$/)
    .or(z.literal(""))
    .default(""),
  notes: z.string().max(2000).default(""),
});
export type ProjectContext = z.infer<typeof projectContextSchema>;
