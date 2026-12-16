import { evaluatePermission, type PermissionContext } from '@/src/lib/permissions';
import { emergencyPaused } from '@/src/lib/permissions/server';

export function getColliersAiV2Status(context: PermissionContext) {
  const enabled = !emergencyPaused() && evaluatePermission(context, 'ai_chat');
  return { enabled, rollout: enabled ? 'global' : 'off' } as const;
}

export function colliersAiRolloutSummary(context: PermissionContext) {
  return {
    scope: emergencyPaused() || context.aiPaused ? 'paused' : context.config.module_flags.ai_entry === 'off' ? 'off'
      : context.config.module_flags.ai_entry === 'admin_only' ? 'limited' : 'global',
  } as const;
}
