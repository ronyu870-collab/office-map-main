import 'server-only';
import { z } from 'zod';
import { configClient } from '@/src/lib/system-config/service';
import { hasImpersonationHeaders, IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';
import type { EffectiveRequestIdentity } from './impersonationAuth';

const scope = z.object({
  target_user_id: z.string().min(1),
  role: z.enum(['admin', 'editor', 'viewer']),
  can_read_history: z.boolean(),
  candidates: z.array(z.object({ canonicalName: z.string(), verified: z.literal(true).optional() })).max(8),
});

export function hasSimulationHeaders(request: Request) {
  return hasImpersonationHeaders(request.headers);
}

export function impersonationReadRpc(request: Request, identity: EffectiveRequestIdentity) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const target = request.headers.get(IMPERSONATION_REQUEST_HEADER)?.trim();
  const session = request.headers.get(IMPERSONATION_SESSION_HEADER)?.trim();
  if (!token || request.method !== 'GET' || !identity.isImpersonating || identity.callerRole !== 'admin'
    || !target || target !== identity.effectiveUserId || !session || session !== identity.impersonationSessionId) return null;
  return (name: 'impersonation_business_read_v1' | 'impersonation_lease_expiry_v1', args: Record<string, unknown>) =>
    configClient(token, request.headers).rpc(name, args)
      .abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(10000)]));
}

/** A fresh, JWT-scoped read, never a service-role projection of the operator.
 * The database binds the target and session before checking the target's grants. */
export async function impersonationBusinessRead(
  request: Request, identity: EffectiveRequestIdentity,
  view: 'lease_expiry' | 'stacking_plan' | 'company_registry', query?: string,
) {
  const read = impersonationReadRpc(request, identity);
  if (!read) return null;
  const { data, error } = await read('impersonation_business_read_v1', { p_view: view, p_query: query ?? null });
  if (error?.code === '42501') return null;
  if (error) throw new Error('IMPERSONATION_READ_UNAVAILABLE');
  const result = scope.safeParse(data);
  if (!result.success || result.data.target_user_id !== identity.effectiveUserId || result.data.role !== identity.effectiveRole
    || (result.data.can_read_history && result.data.role !== 'admin')) return null;
  return result.data;
}
