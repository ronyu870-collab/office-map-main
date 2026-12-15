import { DEFAULT_SYSTEM_CONFIG } from '../system-config/defaults';
import type { UserRole } from '@/src/types/auth';

export function permissionFixture(role: UserRole = 'admin', enabled = false) {
  const { role_ai_policy, module_flags } = structuredClone(DEFAULT_SYSTEM_CONFIG);
  if (enabled) {
    module_flags.ai_entry = module_flags.ppt_studio = 'role_based';
    role_ai_policy.editor.ai_chat = role_ai_policy.editor.ppt_studio = true;
  }
  return { role, active: true, aiPaused: false, budgetExhausted: false, config: { role_ai_policy, module_flags } };
}
export const adminPermissions = { ...permissionFixture(), isImpersonating: false };
