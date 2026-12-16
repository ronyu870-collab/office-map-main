import 'server-only';
import { z } from 'zod';
import { APP_ROLES } from '@/src/types/auth';
import { systemConfigSchema } from '../system-config/schema';
import type { PermissionContext } from './types';

export const runtimePermissionSchema = z.strictObject({
  role: z.enum(APP_ROLES), active: z.boolean(), is_offboarded: z.boolean().optional(), aiPaused: z.boolean(), budgetExhausted: z.boolean(),
  config: systemConfigSchema.pick({ module_flags: true, role_ai_policy: true }),
});

export function emergencyPaused() {
  return /^(true|1)$/i.test(process.env.COLLIERS_AI_V2_PAUSED?.trim() ?? '');
}

// Only accept the context returned by the authenticated database function or a
// service-only authority RPC. No role or budget values come from the HTTP body.
export function resolvePermissionContext(runtime: unknown, isImpersonating = false): PermissionContext {
  const verified = runtimePermissionSchema.parse(runtime);
  const { is_offboarded, ...context } = verified;
  return { ...context, active: context.active && is_offboarded !== true, isImpersonating, aiPaused: verified.aiPaused || emergencyPaused() };
}
