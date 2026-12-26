'use client';

import * as React from 'react';
import { Menu } from 'lucide-react';
import { AdminMobileNavigation } from '@/src/components/admin/AdminSidebar';
import { GRID_DRAFT_PREFIX } from '@/src/components/admin/grid/useGridRecovery';
import { NOTICE_DRAFT_PREFIX } from '@/src/components/admin/noticeDraftStorage';
import { AdminEditProtection, useAdminEditProtection } from '@/src/components/admin/AdminEditProtection';
import Link from 'next/link';
import { supabase } from '@/src/services/supabaseClient';
import { useAppSession } from '@/src/components/SessionProvider';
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
  const { session, status } = useAppSession();
  const { isImpersonating } = useImpersonation();
  if (status === 'loading' && !isImpersonating) return <AdminGuardLoading />;
  const account = session?.user.id;
  const scope = JSON.stringify([status, account, session?.sessionId, session?.role, isImpersonating]);
  return <AdminEditProtection key={scope}>
    <ProtectedAdminLayout account={account} isImpersonating={isImpersonating}>{children}</ProtectedAdminLayout>
  </AdminEditProtection>;
}

function ProtectedAdminLayout({ children, account, isImpersonating }: {
  children: React.ReactNode;
  account?: string;
  isImpersonating: boolean;
}) {
  const { requestNavigation } = useAdminEditProtection();
  const [attempt, retry] = React.useReducer(value => value + 1, 0);
  const [problem, setProblem] = React.useState<'session' | 'forbidden' | 'unavailable' | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [verifiedOperator, setVerifiedOperator] = React.useState<AdminOperator | null>(null);
  useDocumentTitle('管理平台', { enabled: verifiedOperator === null || isImpersonating });

  React.useEffect(() => {
    let cancelled = false;
    if (isImpersonating) return;

    void (async () => {
      try {
        // Admin 必须始终基于真实 Supabase 会话判断。getSessionFast 会在模拟模式下
        // 返回合成用户身份，不能用于管理后台授权。
        const session = await getSession();
        if (cancelled) return;

        if (!session) {
          setProblem('session');
          return;
        }
        if (account && account !== session.user.id) {
          setProblem('unavailable');
          return;
        }
        if (!canAccessAdminConsole({
          role: session.role,
          isDemo: isDemoMode(session.user.email),
          impersonationActive: isImpersonating,
        })) {
          // A profile read failure falls back to a viewer without a session ID.
          // This second check only distinguishes an outage from a denied role.
          if (!session.sessionId) {
            const { data, error } = await supabase.from('user_roles').select('role').eq('user_id', session.user.id).maybeSingle();
            if (cancelled) return;
            if (error || canAccessAdminConsole({ role: data?.role })) {
              setProblem('unavailable');
              return;
            }
          }
          setProblem('forbidden');
          return;
        }

        setVerifiedOperator({ userId: session.user.id, email: session.user.email ?? '', sessionId: getSessionIdFromAccessToken(session.session.access_token) });
      } catch {
        if (!cancelled) setProblem('unavailable');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isImpersonating, attempt, account]);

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

  if (isImpersonating || problem) {
    const reason = isImpersonating ? '正在模拟其他用户，请先退出模拟再进入管理后台。'
      : problem === 'session' ? '登录状态已失效，请重新登录。'
      : problem === 'forbidden' ? '当前账号没有管理权限，请联系管理员。'
      : '暂时无法核实管理权限，请检查网络后重试。';
    return <main className="grid min-h-0 flex-1 place-items-center overflow-y-auto bg-[var(--cd-color-canvas)] p-5">
      <section className="w-full max-w-sm rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] p-5 text-sm">
        <h1 className="text-lg font-semibold">系统管理</h1>
        <p role="alert" className="mt-2 text-[var(--cd-color-text-secondary)]">{reason}</p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!isImpersonating && <Button onClick={() => { setProblem(null); retry(); }}>重新校验</Button>}
          <Link href={!isImpersonating && problem === 'session' ? '/login' : '/'} className="inline-flex min-h-11 items-center px-2 text-[var(--cd-color-brand)]">
            {!isImpersonating && problem === 'session' ? '重新登录' : '返回首页'}
          </Link>
        </div>
      </section>
    </main>;
  }
  if (!verifiedOperator) return <AdminGuardLoading />;

  return (
    <div data-admin-shell="" className="flex h-dvh min-h-0 flex-col overflow-hidden bg-[var(--cd-color-canvas)] text-[var(--cd-color-text-primary)]">
      <header className="z-[var(--cd-z-sticky)] shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
        <AppHeader
          title="系统管理"
          homeHref="/"
          homeLabel="返回首页"
          homePosition="start"
          compactOnMobile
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
