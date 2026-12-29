'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useAppSession } from './SessionProvider';
import { isImpersonationReadOnly } from '@/src/services/impersonationHeaders';
import { AuditService } from '@/src/services/auditService';

/**
 * 页面访问追踪组件
 * 自动记录用户的页面访问（完整记录，异步批量上传）
 */
export function PageViewTracker() {
  const pathname = usePathname();

  const { session, status } = useAppSession();
  const id = session?.session?.user?.id;
  const userId = typeof id === 'string' && id.trim() ? id : undefined;
  const visit = useRef<{ path: string; actor?: string } | null>(null);
  const signedOut = useRef(false);
  useEffect(() => {
    try {
      if (isImpersonationReadOnly() || status === 'unauthenticated' || (status === 'authenticated' && !userId)) {
        visit.current = null;
        signedOut.current = true;
        AuditService.clearCurrentUser();
        return;
      }
      if (!pathname || pathname.startsWith('/api/') || pathname.startsWith('/_next/')) return;
      if (status === 'authenticated' && userId) {
        signedOut.current = false;
        AuditService.setCurrentUser(userId);
      } else if (signedOut.current) return;
      const previous = visit.current;
      // Queue a visit before Auth settles. The ready transition binds it once.
      if (previous?.path !== pathname || (previous.actor && userId && previous.actor !== userId)) {
        AuditService.pageView(pathname);
      }
      visit.current = { path: pathname, actor: userId };
    } catch { /* Auxiliary tracking cannot unmount the page or its live form. */ }
  }, [pathname, status, userId]);
  return null;
}
