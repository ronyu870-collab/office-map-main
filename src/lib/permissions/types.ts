import type { SystemConfig } from '../system-config/schema';

export type Capability = keyof SystemConfig['role_ai_policy']['admin'] | 'ai_model' | 'ppt_model' | 'draft_write' | 'draft_delete';
export type PermissionContext = Readonly<{
  role: string | null | undefined;
  active: boolean;
  isImpersonating: boolean;
  aiPaused: boolean;
  budgetExhausted: boolean;
  config: Pick<SystemConfig, 'role_ai_policy' | 'module_flags'>;
}>;
