import { evaluatePermission } from '@/src/lib/permissions';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';

/** Legacy audit navigation only. A paused model must not prevent an admin from inspecting logs. */
export function isIntelligencePreviewEnabled(role: string | null | undefined): boolean {
  return evaluatePermission({ role, config: DEFAULT_SYSTEM_CONFIG, active: true, isImpersonating: false,
    aiPaused: true, budgetExhausted: true }, 'manage');
}
