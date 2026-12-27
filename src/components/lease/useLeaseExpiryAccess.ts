'use client';

import { usePermissionContext } from '@/src/lib/system-config/client';
import { evaluatePermission, evaluateTargetRoleCapability } from '@/src/lib/permissions';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';

/** Presentation guard. The expiry API and its RPC authorize each request independently. */
export function useLeaseExpiryAccess() {
  const { session, status } = useAppSession();
  const { isImpersonating, targetUserId, isReadOnly } = useImpersonation();
  const permissions = usePermissionContext(session?.role);
  const readOnly = Boolean(isImpersonating || isReadOnly || targetUserId || permissions.isImpersonating);
  const canView = readOnly ? evaluateTargetRoleCapability : evaluatePermission;
  const permitted = status === 'authenticated' && permissions.role === session?.role
    && (!targetUserId || targetUserId === session?.user.id)
    && canView(permissions, 'lease_expiry') && canView(permissions, 'business_read');
  const canEdit = permitted && !readOnly && evaluatePermission(permissions, 'business_write');
  return { permitted, readOnly, canEdit, session, status: permissions.configLoading ? 'loading' : status };
}
