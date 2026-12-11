import { z } from 'zod';
import { visionReadinessValues } from './visionReadiness';

const access = z.enum(['available', 'denied', 'unknown']);
export const readinessSchema = z.strictObject({
  model: z.strictObject({
    chat: z.strictObject({ tier: z.enum(['openai', 'deepseek-flash', 'deepseek', 'disabled']) }),
    deep: z.strictObject({
      state: z.enum(['ready', 'fallback', 'unavailable']),
      reason: z.enum(['paused', 'route-unavailable', 'not-configured']).nullable(),
    }),
    vision: z.enum(visionReadinessValues),
    knowledge: z.enum(['vector-configured', 'local', 'unavailable']),
  }),
  modules: z.strictObject({
    ai: z.strictObject({
      scope: z.enum(['paused', 'global', 'limited', 'off']),
      listedCount: z.number().int().nonnegative(),
      percent: z.number().int().min(0).max(100),
      access,
      paidPaused: z.boolean(),
      queryGate: z.enum(['open', 'paused', 'unknown']),
    }),
    pitch: z.strictObject({ enabled: z.boolean(), classicEnabled: z.boolean(), access, teamAccess: access }),
    leaseReview: z.boolean(),
    photoPreview: z.enum(['inline', 'link', 'original']),
  }),
});
export type AiReadiness = z.infer<typeof readinessSchema>;
