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
// Use a full, JWT-scoped pair in route tests. A lone target is intentionally invalid.
export const simulationFixture = {
  'X-Colliers-Impersonate-User': '77777777-7777-4777-8777-777777777777',
  'X-Colliers-Impersonate-Session': '88888888-8888-4888-8888-888888888888',
};
export const simulatedEmployee = simulationFixture['X-Colliers-Impersonate-User'];
export type ClientFixtureOptions = { accessToken?: () => Promise<string>; global?: { headers?: Record<string, string> } };
export function isProjectedFixture(options?: ClientFixtureOptions) {
  return !!options?.accessToken && Object.entries(simulationFixture).every(([key, value]) => options.global?.headers?.[key] === value);
}
export function withProjectionFixture<T, Args extends unknown[]>(options: ClientFixtureOptions | undefined, rpc: (name: string, ...args: Args) => T) {
  return (name: string, ...args: Args) => name === 'impersonation_target_v1'
    ? { abortSignal: async () => ({ data: isProjectedFixture(options) ? simulatedEmployee : null, error: null }) }
    : rpc(name, ...args);
}

export const adminPermissions = { ...permissionFixture(), isImpersonating: false };
