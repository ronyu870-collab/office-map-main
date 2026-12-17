'use client';

import { usePermissionContext } from '@/src/lib/system-config/client';
import { evaluatePermission, evaluateTargetRoleCapability } from '@/src/lib/permissions';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';

/** Presentation guard. The expiry API and its RPC authorize each request independently. */
export function useLeaseExpiryAccess() {
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  const permissions = usePermissionContext(session?.role);
  const realPermitted = status === 'authenticated' && !isImpersonating && permissions.role === session?.role
    && evaluatePermission(permissions, 'lease_expiry') && evaluatePermission(permissions, 'business_read');
  const simulatedPreview = status === 'authenticated' && isImpersonating && permissions.role === session?.role
    && evaluateTargetRoleCapability(permissions, 'lease_expiry') && evaluateTargetRoleCapability(permissions, 'business_read');
  return { permitted: realPermitted || simulatedPreview, simulatedPreview, session, status };
}
