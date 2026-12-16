'use client';

import { usePermissionContext } from '@/src/lib/system-config/client';
import { evaluatePermission } from '@/src/lib/permissions';
import { useAppSession } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';

/** Presentation guard. The expiry API and its RPC authorize each request independently. */
export function useLeaseExpiryAccess() {
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  const permissions = usePermissionContext(session?.role);
  const permitted = status === 'authenticated' && !isImpersonating && permissions.role === session?.role
    && evaluatePermission(permissions, 'lease_expiry') && evaluatePermission(permissions, 'business_read');
  return { permitted, session, status };
}
