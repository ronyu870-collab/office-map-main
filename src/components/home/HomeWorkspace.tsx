'use client';

import { BrokerSearchLink } from '@/src/components/BrokerSearchLink';
import { useLanguage } from '@/src/i18n/useLanguage';
import * as React from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BookOpen,
  Languages,
  ChevronDown,
  ClipboardList,
  Database,
  FileSearch,
  FileText,
  Handshake,
  LogOut,
  Map,
  Building2,
  Lock,
  ChartNoAxesCombined,
  UserRound,
} from 'lucide-react';

import { WorkspaceShell } from '@/src/components/layout';
import { HomeIntentLink } from './HomeIntentLink';
import { HomeQueryBoundary } from './HomeQueryBoundary';
import { queryScopeKey } from '@/src/services/trustedQueryClient';
import { HomeQuery } from './HomeQuery';
import { CatalogImage } from '@/src/components/ui/MediaLibraryImage';
import type { MediaSearch } from '@/src/lib/media-library/catalog';
import styles from './HomeWorkspace.module.css';
import type { HomeTeamActivityProps } from './HomeTeamActivity';
import { useAppSession, useCanStartHomeNavigation } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { isDemoMode } from '@/src/config/demoMode';
import { isIntelligencePreviewEnabled } from '@/src/config/intelligencePreview';
import { signOut } from '@/src/services/Auth';
import { getUserRoleLabel, parseUserRole, type UserRole } from '@/src/types/auth';
import { canAccessAdminConsole } from '@/src/utils/adminAccess';
import { logAction, logActionImmediate } from '@/src/utils/audit';
import {
  canAccessModule,
  getAccessibilityProps,
  isModuleRestricted,
} from '@/src/utils/accessControl';

type WorkspaceModule = {
  href: string;
  module: string;
  title: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
};
type BusinessWorkspace = WorkspaceModule & { artwork: { query: MediaSearch; fallbackSrc: string } };

const MAP_WORKSPACE: BusinessWorkspace = {
  href: '/map',
  module: 'map',
  title: '北京办公楼市场地图',
  icon: Map,
  artwork: { query: { module: 'map', category: 'beijing-submarkets', submarket: 'CBD' }, fallbackSrc: '/pitch-studio/submarket-cbd-towers.webp' },
};

const INTELLIGENCE_WORKSPACE: BusinessWorkspace = {
  href: '/intelligence',
  module: 'intelligence',
  title: 'AI 选址',
  icon: ChartNoAxesCombined,
  artwork: { query: { module: 'map', category: 'urban-transit-macro', keywords: '通勤' }, fallbackSrc: '/pitch-studio/cover-headquarters-facade.webp' },
};

const PITCH_WORKSPACE: BusinessWorkspace = {
  href: '/intelligence/pitch', module: 'pitch-studio', title: 'PPT Studio', icon: FileText,
  artwork: { query: { module: 'ppt-studio', category: 'corporate-business', keywords: '季度简报' }, fallbackSrc: '/pitch-studio/interior-boardroom-skyline.webp' },
};

const BUSINESS_WORKSPACES: BusinessWorkspace[] = [
  {
    href: '/lease-submission',
    module: 'lease-submission',
    title: '租赁成交填报',
    icon: Handshake,
    artwork: { query: { category: 'corporate-business', keywords: '签约', matchKeywords: true }, fallbackSrc: '/pitch-studio/interior-executive-lounge.webp' },
  },
  {
    href: '/update',
    module: 'update',
    title: '季度数据填报',
    icon: ClipboardList,
    artwork: { query: { category: 'functional-general', keywords: '数字办公桌面' }, fallbackSrc: '/pitch-studio/cover-architectural-facade.webp' },
  },
  {
    href: '/oss',
    module: 'oss',
    title: '研究资料库',
    icon: FileSearch,
    artwork: { query: { category: 'architecture-details', keywords: '立面' }, fallbackSrc: '/pitch-studio/cover-headquarters-facade.webp' },
  },
  {
    href: '/research',
    module: 'research',
    title: '研究报告中心',
    icon: BookOpen,
    artwork: { query: { module: 'research', category: 'cover-hero' }, fallbackSrc: '/pitch-studio/cover-cbd-dawn.webp' },
  },
  {
    href: '/occupier-insights/v2',
    module: 'occupier-insights',
    title: '企业办公需求洞察',
    icon: Building2,
    artwork: { query: { module: 'occupier-insights', category: 'workplace-interior' }, fallbackSrc: '/occupier-insights/office-cover.webp' },
  },
];

const ADMIN_WORKSPACE: WorkspaceModule = {
  href: '/admin',
  module: 'admin',
  title: '系统管理',
  icon: Database,
};

function HomeHeader({
  displayName,
  role,
  canSeeAdminWorkspace,
  onLogout,
  onAdminActivate,
}: {
  displayName: string;
  role: UserRole;
  canSeeAdminWorkspace: boolean;
  onLogout: () => void;
  onAdminActivate: (event: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const { language, setLanguage, t } = useLanguage();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const menuTriggerRef = React.useRef<HTMLButtonElement>(null);
  const focusFirstOnOpenRef = React.useRef(false);
  const roleLabel = t(getUserRoleLabel(role));

  const focusFirstMenuItem = React.useCallback(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')?.focus();
  }, []);

  React.useEffect(() => {
    if (!menuOpen || !focusFirstOnOpenRef.current) return;
    focusFirstOnOpenRef.current = false;
    focusFirstMenuItem();
  }, [focusFirstMenuItem, menuOpen]);

  React.useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMenuOpen(false);
      menuTriggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      if (event.key === 'Tab') setMenuOpen(false);
      return;
    }

    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]'),
    );
    if (items.length === 0) return;

    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Home') {
      items[0].focus();
      return;
    }
    if (event.key === 'End') {
      items[items.length - 1].focus();
      return;
    }

    const offset = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = currentIndex < 0
      ? (offset > 0 ? 0 : items.length - 1)
      : (currentIndex + offset + items.length) % items.length;
    items[nextIndex].focus();
  };

  return (
    <div className={styles.headerContent}>
      <div className="flex min-w-0 items-center gap-3">
        <div className="relative h-7 w-[52px] shrink-0 overflow-hidden rounded-[var(--cd-radius-sm)] bg-[var(--cd-color-brand)]">
          <Image src="/colliers-logo.png" unoptimized alt="Colliers 高力国际" width={592} height={337} priority className="absolute left-1/2 top-1/2 h-[31px] w-auto max-w-none -translate-x-1/2 -translate-y-1/2" />
        </div>
        <span className="h-4 w-px bg-[var(--cd-color-border)]" aria-hidden="true" />
        <div className="truncate text-sm font-medium text-[var(--cd-color-text-primary)] sm:text-sm">Colliers Beijing</div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <div className="[&>a]:min-w-11 [&>a]:justify-center">
          <BrokerSearchLink />
        </div>
        <div
          ref={menuRef}
          className="relative shrink-0"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMenuOpen(false);
          }}
        >
          <button
            ref={menuTriggerRef}
            type="button"
            onClick={() => setMenuOpen((value) => !value)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowDown') return;
              event.preventDefault();
              if (menuOpen) {
                focusFirstMenuItem();
                return;
              }
              focusFirstOnOpenRef.current = true;
              setMenuOpen(true);
            }}
            className="inline-flex h-11 max-w-48 items-center gap-1.5 rounded-[var(--cd-radius-sm)] px-2 text-sm text-[var(--cd-color-text-secondary)] transition-colors hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] sm:h-9"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls="home-user-menu"
            aria-label={t("用户菜单")}
          >
            <UserRound size={16} strokeWidth={1.75} className="sm:hidden" aria-hidden="true" />
            <span className="hidden max-w-36 truncate sm:inline" title={displayName}>{displayName}</span>
            <ChevronDown size={14} strokeWidth={1.75} className={`transition-transform duration-[var(--cd-motion-fast)] motion-reduce:transition-none ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>

          {menuOpen ? (
            <div
              id="home-user-menu"
              role="menu"
              aria-label={t("账户操作")}
              onKeyDown={handleMenuKeyDown}
              className="absolute right-0 top-full z-[var(--cd-z-dropdown)] mt-2 w-52 overflow-hidden rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] shadow-[var(--cd-shadow-popover)]"
            >
              <div className="border-b border-[var(--cd-color-border)] px-3.5 py-3">
                <div className="truncate text-sm font-medium text-[var(--cd-color-text-primary)]" title={displayName}>{displayName}</div>
                <div className="mt-0.5 text-sm text-[var(--cd-color-text-muted)]">{roleLabel}</div>
              </div>

              <div className="border-b border-[var(--cd-color-border)] px-3 py-2.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-xs text-[var(--cd-color-text-muted)]">
                  <Languages size={13} strokeWidth={1.75} aria-hidden="true" />
                  语言 / Language
                </div>
                <div role="group" aria-label="语言 / Language" className="flex gap-1">
                  {([
                    ['zh-CN', '中文'],
                    ['en-US', 'English'],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={language === value}
                      onClick={() => {
                        setLanguage(value);
                        setMenuOpen(false);
                        menuTriggerRef.current?.focus();
                      }}
                      className={`min-h-10 flex-1 rounded-[var(--cd-radius-sm)] px-2 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] ${language === value
                        ? 'bg-[var(--cd-color-brand-soft)] text-[var(--cd-color-brand)]'
                        : 'text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              
              <div className="p-1.5">
                <HomeIntentLink
                  href="/settings"
                  mayPrefetch
                  role="menuitem"
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-10 items-center gap-2 rounded-[var(--cd-radius-sm)] px-2.5 text-sm text-[var(--cd-color-text-secondary)] transition-colors hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/20"
                >
                  <Lock size={14} strokeWidth={1.75} aria-hidden="true" />
                  {t("修改密码")}
                </HomeIntentLink>

                {canSeeAdminWorkspace ? (
                  <HomeIntentLink
                    href={ADMIN_WORKSPACE.href}
                    mayPrefetch
                    role="menuitem"
                    onClick={(event) => {
                      setMenuOpen(false);
                      onAdminActivate(event);
                    }}
                    className="flex min-h-10 items-center gap-2 rounded-[var(--cd-radius-sm)] px-2.5 text-sm text-[var(--cd-color-text-secondary)] transition-colors hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/20"
                  >
                    <Database size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span>{t("系统管理")}</span>
                  </HomeIntentLink>
                ) : null}
              </div>

              <div className="border-t border-[var(--cd-color-border)] p-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onLogout();
                  }}
                  className="flex min-h-10 w-full items-center gap-2 rounded-[var(--cd-radius-sm)] px-2.5 text-left text-sm text-[var(--cd-color-text-secondary)] transition-colors hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/20"
                >
                  <LogOut size={14} strokeWidth={1.75} aria-hidden="true" />
                  {t("退出登录")}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function WorkspaceCard({ workspace, role, onActivate }: { workspace: BusinessWorkspace; role: UserRole; onActivate: (event: React.MouseEvent<HTMLAnchorElement>, workspace: WorkspaceModule) => void }) {
  const { t } = useLanguage();
  const Icon = workspace.icon;
  const canAccess = canAccessModule(workspace.module, role);
  const accessibilityProps = getAccessibilityProps(workspace.module, t(workspace.title), role);
  if (!canAccess) accessibilityProps['aria-label'] = `${t(workspace.title)} - ${t('当前角色无权访问')}`;

  return (
    <HomeIntentLink
      href={workspace.href}
      mayPrefetch={canAccess}
      onClick={(event) => onActivate(event, workspace)}
      className={`${styles.workspaceLink} ${canAccess ? '' : styles.unavailable}`}
      title={canAccess ? undefined : t('当前账号无访问权限')}
      {...accessibilityProps}
    >
      {canAccess ? <CatalogImage query={{ ...workspace.artwork.query, slideUse: 'card', aspect: '4:3' }}
        fallbackSrc={workspace.artwork.fallbackSrc} alt="" width={72} height={54} className={styles.workspacePhoto} />
        : <span className={styles.workspaceIcon}><Icon size={20} strokeWidth={1.5} aria-hidden="true" /></span>}
      <div className={styles.workspaceText}>
        <h3>{t(workspace.title)}</h3>
      </div>
      {canAccess ? <ArrowRight size={16} strokeWidth={1.5} className={styles.linkArrow} aria-hidden="true" />
        : <span>{t('无访问权限')}</span>}
    </HomeIntentLink>
  );
}

function LoadingHeader() {
  return (
    <div className={styles.headerContent}>
      <div className="h-7 w-[220px] max-w-[calc(100%-64px)] animate-pulse rounded-[var(--cd-radius-sm)] bg-[var(--cd-color-border)] sm:w-[231px]" />
      <div className="h-10 w-[52px] animate-pulse rounded-[var(--cd-radius-sm)] bg-[var(--cd-color-border)] sm:h-9 sm:w-[88px]" />
    </div>
  );
}

function LoadingActivity() {
  return (
    <div aria-hidden="true" className="overflow-hidden rounded-[var(--cd-radius-lg)] border border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
      <div className="h-12 animate-pulse border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface-alt)]" />
      <div className="h-[240px] animate-pulse bg-[var(--cd-color-surface-alt)] sm:h-[250px] lg:h-[270px]" />
    </div>
  );
}

const HomeTeamActivity = React.lazy(() => import('./HomeTeamActivity').then(module => ({
  default: module.HomeTeamActivity,
})));

function DeferredHomeActivity(props: HomeTeamActivityProps) {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    let afterPaint = 0;
    const frame = requestAnimationFrame(() => {
      afterPaint = requestAnimationFrame(() => React.startTransition(() => setReady(true)));
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(afterPaint); };
  }, []);
  return ready ? (
    <React.Suspense fallback={<LoadingActivity />}><HomeTeamActivity {...props} /></React.Suspense>
  ) : <LoadingActivity />;
}

export function HomeWorkspace({ pitchStudioVisible = false }: { pitchStudioVisible?: boolean }) {
  const { t } = useLanguage();
  const router = useRouter();
  const { session: ctx, status } = useAppSession();
  const { isImpersonating, targetUserId } = useImpersonation();
  const canStartNavigation = useCanStartHomeNavigation();

  const activeSession = status === 'authenticated' && !ctx?.user.app_metadata?.must_change_password ? ctx : null;
  const queryScope = React.useMemo(() => ({ actorId: activeSession?.session?.user.id ?? '', effectiveId: activeSession?.user.id ?? '',
    sessionId: activeSession?.sessionId ?? '', targetId: isImpersonating ? targetUserId ?? null : null }),
  [activeSession?.session?.user.id, activeSession?.user.id, activeSession?.sessionId, isImpersonating, targetUserId]);
  const canStartMap = Boolean(activeSession) ||
    (canStartNavigation && !isImpersonating && !isModuleRestricted(MAP_WORKSPACE.module));

  React.useEffect(() => { if (status === 'unauthenticated') router.replace('/login'); }, [router, status]);

  const activeRole = parseUserRole(activeSession?.role) ?? 'viewer';
  const canSeeAdminWorkspace = Boolean(activeSession && canAccessAdminConsole({
    role: activeRole,
    isDemo: isDemoMode(activeSession.user.email),
    impersonationActive: isImpersonating,
  }));
  const canSeeIntelligence = Boolean(activeSession && !isImpersonating && !targetUserId && isIntelligencePreviewEnabled(activeRole));
  const visibleQueryScope = canSeeIntelligence ? queryScopeKey(queryScope) : null;
  const previousQueryScope = React.useRef(visibleQueryScope);
  React.useEffect(() => {
    const previous = previousQueryScope.current;
    previousQueryScope.current = visibleQueryScope;
    if (previous && !visibleQueryScope) {
      const reason = status === 'unauthenticated' ? 'signed_out'
        : !activeSession || isImpersonating || targetUserId ? 'identity_changed' : 'access_revoked';
      console.info('AI_WORKSPACE_EXIT', { reason });
      try { sessionStorage.removeItem(`trusted-query:last:${previous}`); } catch { /* Storage is optional. */ }
    }
  }, [visibleQueryScope, status, activeSession, isImpersonating, targetUserId]);
  const visibleBusinessWorkspaces = activeSession ? BUSINESS_WORKSPACES : [];

  async function handleLogout() {
    if (!activeSession) return;
    try {
      if (activeSession.user.email) void logActionImmediate(activeSession.user.email, 'LOGOUT', { platform: 'web' });
      await signOut();
      window.location.href = '/login';
    } catch {
      window.location.href = '/login';
    }
  }

  function handleWorkspaceActivation(event: React.MouseEvent<HTMLAnchorElement>, workspace: WorkspaceModule) {
    if (!activeSession) { event.preventDefault(); return; }
    const restricted = isModuleRestricted(workspace.module);
    const canAccess = workspace.module === ADMIN_WORKSPACE.module
      ? canSeeAdminWorkspace
      : canAccessModule(workspace.module, activeRole);

    if (!canAccess) {
      event.preventDefault();
      if (activeSession.user.email) {
        const details: Record<string, unknown> = { module: workspace.module, blocked: true };
        if (restricted && activeRole !== 'admin') details.reason = 'restricted_module';
        logAction(activeSession.user.email, 'ACCESS_DENIED', details);
      }
    }
  }

  const MapIcon = MAP_WORKSPACE.icon;
  const mapAccessibilityProps = getAccessibilityProps(MAP_WORKSPACE.module, t(MAP_WORKSPACE.title), activeRole);

  return (
    <WorkspaceShell
      className={`h-screen h-[100dvh] overflow-hidden ${styles.shell}`}
      header={activeSession ? (
        <HomeHeader
          displayName={activeSession.displayName}
          role={activeRole}
          canSeeAdminWorkspace={canSeeAdminWorkspace}
          onLogout={() => void handleLogout()}
          onAdminActivate={(event) => handleWorkspaceActivation(event, ADMIN_WORKSPACE)}
        />
      ) : <LoadingHeader />}
    >
      <div className={styles.scrollArea}>
        <div className={styles.page}>
          <section aria-labelledby="home-title" className={styles.primary}>
            <h1 id="home-title" className="sr-only">{t("主页")}</h1>
            <div className={styles.workSurface}>
              {(canSeeIntelligence || !activeSession) && <div className={styles.queryArea}>
                {activeSession ? <HomeQueryBoundary surface="workspace" resetKey={visibleQueryScope}>
                  <HomeQuery scope={queryScope} displayName={activeSession.displayName} />
                </HomeQueryBoundary>
                  : <div className={styles.querySkeleton} aria-hidden="true" />}
              </div>}
              <nav className={styles.navigation} aria-label={t("业务入口")}>
                {canStartMap ? <HomeIntentLink
                  href={MAP_WORKSPACE.href}
                  mayPrefetch={Boolean(activeSession) && canAccessModule(MAP_WORKSPACE.module, activeRole)}
                  onClick={activeSession ? (event) => handleWorkspaceActivation(event, MAP_WORKSPACE) : undefined}
                  className={styles.mapLink}
                  aria-label={t(MAP_WORKSPACE.title)}
                  {...mapAccessibilityProps}
                >
                  {mapAccessibilityProps['aria-disabled'] ? <MapIcon size={28} strokeWidth={1.5} aria-hidden="true" />
                    : <CatalogImage query={{ ...MAP_WORKSPACE.artwork.query, slideUse: 'card', aspect: '16:9' }}
                      fallbackSrc={MAP_WORKSPACE.artwork.fallbackSrc} alt="" width={480} height={270} className={styles.mapPhoto} />}
                  <div className={styles.mapTitle}>
                    <h2 id="home-heading">{t(MAP_WORKSPACE.title)}</h2>
                    <ArrowRight size={18} strokeWidth={1.5} aria-hidden="true" />
                  </div>
                </HomeIntentLink> : <div className={styles.mapSkeleton} aria-hidden="true" />}
                <div className={styles.businessLinks}>
                  {canSeeIntelligence && <WorkspaceCard workspace={INTELLIGENCE_WORKSPACE} role={activeRole} onActivate={handleWorkspaceActivation} />}
                  {pitchStudioVisible && activeSession && !isImpersonating && !targetUserId && <WorkspaceCard workspace={PITCH_WORKSPACE} role={activeRole} onActivate={handleWorkspaceActivation} />}
                  {activeSession ? visibleBusinessWorkspaces.map((workspace) => <WorkspaceCard key={workspace.href} workspace={workspace} role={activeRole} onActivate={handleWorkspaceActivation} />)
                    : [0, 1, 2, 3].map(item => <div key={item} className={styles.linkSkeleton} aria-hidden="true" />)}
                </div>
              </nav>
            </div>
          </section>
          {activeSession ? <aside className={styles.activity} aria-label={t("团队动态")}>
            <h2 className={styles.activityHeading}>{t("团队动态")}</h2>
            <DeferredHomeActivity
              key={activeSession.user.id}
              userId={activeSession.user.id}
              userEmail={activeSession.user.email ?? ''}
              userName={activeSession.displayName}
            />
          </aside> : null}
        </div>
      </div>
    </WorkspaceShell>
  );
}
