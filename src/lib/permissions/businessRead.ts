import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EffectiveRequestIdentity } from '../server/impersonationAuth';
import { parseUserRole } from '@/src/types/auth';
import { configClient } from '../system-config/service';
import { evaluatePermission } from './policy';
import { resolvePermissionContext } from './server';

// Service-key reads bypass RLS. Always ask the database under the operator's
// JWT, including after a slow query, signing operation or file preparation.
export async function canReadBusiness(request: Request, identity: EffectiveRequestIdentity, admin: SupabaseClient) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !parseUserRole(identity.callerRole) || !parseUserRole(identity.effectiveRole)) return false;
  const { data, error } = await configClient(token).rpc('unified_permission_context')
    .abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(3500)]));
  if (error || !data?.active || data.role !== identity.callerRole) return false;
  const context = resolvePermissionContext(data);
  if (!evaluatePermission(context, 'business_read')) return false;
  if (!identity.isImpersonating) return identity.caller.id === identity.effectiveUserId && context.role === identity.effectiveRole;
  if (!evaluatePermission(context, 'manage')) return false;
  const [profile, account] = await Promise.all([
    admin.from('user_roles').select('role,is_offboarded').eq('user_id', identity.effectiveUserId).maybeSingle(),
    admin.auth.admin.getUserById(identity.effectiveUserId),
  ]);
  const target = account.data?.user;
  return !account.error && !!target && target.id === identity.effectiveUserId && !target.app_metadata?.must_change_password
    && (!target.banned_until || Date.parse(target.banned_until) <= Date.now())
    && !profile.error && profile.data?.role === identity.effectiveRole && profile.data?.is_offboarded === false
    && evaluatePermission({ ...context, role: identity.effectiveRole, isImpersonating: true }, 'business_read');
}
