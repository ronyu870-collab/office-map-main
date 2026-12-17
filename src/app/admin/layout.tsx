'use client';

import * as React from 'react';
import { Menu } from 'lucide-react';
import { AdminMobileNavigation } from '@/src/components/admin/AdminSidebar';
import { GRID_DRAFT_PREFIX } from '@/src/components/admin/grid/useGridRecovery';
import { NOTICE_DRAFT_PREFIX } from '@/src/components/admin/noticeDraftStorage';
import { AdminEditProtection, useAdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import { useRouter } from 'next/navigation';
import { getSession, signOut } from '@/src/services/Auth';
import { isDemoMode } from '@/src/config/demoMode';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { canAccessAdminConsole } from '@/src/utils/adminAccess';
import { getSessionIdFromAccessToken } from '@/src/utils/authSession';
import { AppHeader, Button, IconButton, LoadingState } from '@/src/components/ui';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { AdminOperatorContext, type AdminOperator } from './adminOperatorEmail';

function AdminGuardLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--cd-color-canvas)] px-6">
      <LoadingState label="正在校验管理权限…" rows={0} className="w-full max-w-sm" />
    </div>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminEditProtection><ProtectedAdminLayout>{children}</ProtectedAdminLayout></AdminEditProtection>;
}

function ProtectedAdminLayout({ children }: { children: React.ReactNode }) {
  const { requestNavigation } = useAdminEditProtection();
  const router = useRouter();
  const { isImpersonating } = useImpersonation();
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [verifiedOperator, setVerifiedOperator] = React.useState<AdminOperator | null>(null);
  useDocumentTitle('管理平台', { enabled: verifiedOperator === null || isImpersonating });

  React.useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        // Admin 必须始终基于真实 Supabase 会话判断。getSessionFast 会在模拟模式下
        // 返回合成用户身份，不能用于管理后台授权。
        const session = await getSession();
        if (cancelled) return;

        if (!session || !canAccessAdminConsole({
          role: session.role,
          isDemo: isDemoMode(session.user.email),
          impersonationActive: isImpersonating,
        })) {
          router.replace('/');
          return;
        }

        setVerifiedOperator({ userId: session.user.id, email: session.user.email ?? '', sessionId: getSessionIdFromAccessToken(session.session.access_token) });
      } catch {
        if (!cancelled) router.replace('/');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isImpersonating, router]);

  async function handleLogout() {
    try {
      try {
      const session = await getSession();
      if (session?.user?.id) {
          const prefixes = [GRID_DRAFT_PREFIX, NOTICE_DRAFT_PREFIX].map(prefix => `${prefix}${session.user.id}:`);
          for (const key of Object.keys(sessionStorage)) if (prefixes.some(prefix => key.startsWith(prefix))) sessionStorage.removeItem(key);
      }
      } catch { /* Storage availability must not prevent sign-out. */ }
      await signOut();
    } finally {
      window.location.href = '/login';
    }
  }

  if (verifiedOperator === null || isImpersonating) return <AdminGuardLoading />;

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-[var(--cd-color-canvas)] text-[var(--cd-color-text-primary)]">
      <header className="z-[var(--cd-z-sticky)] shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
        <AppHeader
          title="系统管理"
          homeHref="/"
          homeLabel="返回首页"
          homePosition="start"
          actions={<>
            <span className="lg:hidden"><IconButton label="打开管理导航" variant="ghost" className="min-h-11 min-w-11" aria-expanded={mobileNavOpen} aria-controls={mobileNavOpen ? 'admin-mobile-sidebar' : undefined} onClick={() => setMobileNavOpen(true)}><Menu size={17} /></IconButton></span>
            <Button variant="ghost" size="sm" onClick={() => { void requestNavigation(() => { void handleLogout(); }); }}>退出登录</Button>
          </>}
        />
      </header>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <AdminMobileNavigation.Provider value={{ open: mobileNavOpen, close: () => setMobileNavOpen(false) }}>
          <AdminOperatorContext.Provider value={verifiedOperator}>{children}</AdminOperatorContext.Provider>
        </AdminMobileNavigation.Provider>
      </div>
    </div>
  );
}
