import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EffectiveRequestIdentity } from '../server/impersonationAuth';
import { hasImpersonationHeaders, IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER } from '@/src/services/impersonationHeaders';
import { parseUserRole } from '@/src/types/auth';
import { configClient } from '../system-config/service';
import { evaluatePermission } from './policy';
import { resolvePermissionContext } from './server';

// Service-key reads bypass RLS. Always ask the database under the operator's
// JWT, including after a slow query, signing operation or file preparation.
export async function canReadBusiness(request: Request, identity: EffectiveRequestIdentity, admin: SupabaseClient) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !parseUserRole(identity.callerRole) || !parseUserRole(identity.effectiveRole)) return false;
  if (identity.isImpersonating !== hasImpersonationHeaders(request.headers)
    || (!identity.isImpersonating && identity.impersonationSessionId !== undefined)) return false;
  if (identity.isImpersonating && (identity.callerRole !== 'admin' || !identity.impersonationSessionId
    || request.headers.get(IMPERSONATION_SESSION_HEADER) !== identity.impersonationSessionId
    || request.headers.get(IMPERSONATION_REQUEST_HEADER) !== identity.effectiveUserId)) return false;
  const { data, error } = await configClient(token, request.headers).rpc('unified_permission_context')
    .abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(3500)]));
  if (error || !data?.active || data.role !== identity.effectiveRole) return false;
  const context = resolvePermissionContext(data, identity.isImpersonating);
  if (!evaluatePermission(context, 'business_read')) return false;
  if (!identity.isImpersonating) return identity.caller.id === identity.effectiveUserId && context.role === identity.effectiveRole;
  const [profile, account] = await Promise.all([
    admin.from('user_roles').select('role,is_offboarded').eq('user_id', identity.effectiveUserId).maybeSingle(),
    admin.auth.admin.getUserById(identity.effectiveUserId),
  ]);
  const target = account.data?.user;
  return !account.error && !!target && !target.app_metadata?.must_change_password && target.id === identity.effectiveUserId
    && (!target.banned_until || Date.parse(target.banned_until) <= Date.now())
    && !profile.error && profile.data?.role === identity.effectiveRole && profile.data?.is_offboarded === false
    && evaluatePermission({ ...context, role: identity.effectiveRole, isImpersonating: true }, 'business_read');
}
