'use client';

import { DraftCenterEntry } from '@/src/components/drafts/DraftCenterEntry';
import { NotificationBell } from '@/src/components/notifications/NotificationBell';
import { BrokerSearchLink } from '@/src/components/BrokerSearchLink';
import { useLanguage } from '@/src/i18n/useLanguage';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { BRAND_TITLE } from '@/src/lib/pageTitle';
import * as React from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  BookOpen,
  ChevronDown,
  ClipboardList,
  Database,
  FileSearch,
  Handshake,
  Languages,
  Lock,
  LogOut,
  Map as MapIcon,
  Presentation,
  UserRound,
} from 'lucide-react';

import { WorkspaceShell } from '@/src/components/layout';
import { HomeIntentLink } from './HomeIntentLink';
import { AiRenderBoundary } from '@/src/components/shared/AiRenderBoundary';
import { HomeAiEntry } from './HomeAiEntry';
import styles from './HomeWorkspace.module.css';
import type { HomeTeamActivityProps } from './HomeTeamActivity';
import { useAppSession, useCanStartHomeNavigation } from '@/src/components/SessionProvider';
import { useImpersonation } from '@/src/contexts/ImpersonationContext';
import { isDemoMode } from '@/src/config/demoMode';
import { evaluatePermission, evaluateTargetRoleCapability } from '@/src/lib/permissions';
import { usePermissionContext } from '@/src/lib/system-config/client';
import { signOut } from '@/src/services/Auth';
import { getUserRoleLabel, parseUserRole, type UserRole } from '@/src/types/auth';
import { canAccessAdminConsole } from '@/src/utils/adminAccess';
import { logAction, logActionImmediate } from '@/src/utils/audit';
import {
  canAccessModule,
  getAccessibilityProps,
  isModuleRestricted,
} from '@/src/utils/accessControl';

export type WorkspaceModule = {
  href: string;
  module: string;
  title: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
};

export const SECONDARY_ROW_MAX_ITEMS = 4;

const MAP_WORKSPACE: WorkspaceModule = {
  href: '/map',
  module: 'map',
  title: '北京办公楼市场地图',
  icon: MapIcon,
};

/**
 * 锁定的主页第二行（紧贴地图下方）：仅允许这两个高频填报入口，顺序固定为「租赁成交填报 → 季度数据填报」。
 * 新增其余业务入口请加入下方第三行及后续行（每行默认最多 4 个，超出顺延至第四行），不得插入或调换本行。
 */
export const LOCKED_SECOND_ROW_WORKSPACES: readonly [WorkspaceModule, WorkspaceModule] = Object.freeze([
  {
    href: '/lease-submission',
    module: 'lease-submission',
    title: '租赁成交填报',
    icon: Handshake,
  },
  {
    href: '/update',
    module: 'update',
    title: '季度数据填报',
    icon: ClipboardList,
  },
]);

const PITCH_WORKSPACE: WorkspaceModule = {
  href: '/intelligence/pitch',
  module: 'pitch-studio',
  title: 'PPT Studio',
  icon: Presentation,
};

const RESEARCH_WORKSPACE: WorkspaceModule = {
  href: '/research',
  module: 'research',
  title: '研究报告中心',
  icon: BookOpen,
};

const LIBRARY_WORKSPACE: WorkspaceModule = {
  href: '/oss',
  module: 'oss',
  title: '研究资料库',
  icon: FileSearch,
};

const ADMIN_WORKSPACE: WorkspaceModule = {
  href: '/admin',
  module: 'admin',
  title: '系统管理',
  icon: Database,
};

export function chunkSecondaryWorkspaceRows<T>(
  workspaces: readonly T[],
  maxPerRow = SECONDARY_ROW_MAX_ITEMS,
): T[][] {
  const safeMax = Math.max(1, Math.min(Math.trunc(maxPerRow), SECONDARY_ROW_MAX_ITEMS));
  const rows: T[][] = [];
  for (let index = 0; index < workspaces.length; index += safeMax) {
    rows.push(workspaces.slice(index, index + safeMax));
  }
  return rows;
}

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
  const { isImpersonating, stopImpersonation, isStopping } = useImpersonation();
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
      <div className={styles.brand}>
        <div className={styles.logoBox}>
          <Image src="/colliers-logo.png" unoptimized alt="Colliers 高力国际" width={592} height={337} priority />
        </div>
        <span className={styles.brandSep} aria-hidden="true" />
        <span>Colliers Beijing</span>
      </div>
      <div className={styles.tools}>
        <BrokerSearchLink />
        <DraftCenterEntry />
        <NotificationBell />
        <div
          ref={menuRef}
          className="relative flex h-full shrink-0 items-center"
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
            className={`${styles.userTrigger} inline-flex h-10 max-w-48 items-center gap-1.5 rounded-[var(--cd-radius-sm)] px-2.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:h-9`}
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
              className="absolute right-0 top-[calc(100%+1px)] z-[var(--cd-z-dropdown)] w-52 overflow-hidden rounded-b-[var(--cd-radius-md)] rounded-t-none border border-t-0 border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] shadow-[0_12px_28px_-4px_rgb(14_27_42/0.14),0_4px_10px_-2px_rgb(14_27_42/0.06)]"
            >
              <div className="border-b border-[var(--cd-color-border)] px-4 py-3">
                <div className="truncate text-sm font-medium text-[var(--cd-color-text-primary)]" title={displayName}>{displayName}</div>
                <div className="mt-0.5 text-sm text-[var(--cd-color-text-muted)]">{roleLabel}</div>
              </div>

              <div className="border-b border-[var(--cd-color-border)] px-4 py-2.5">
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
              
              {!isImpersonating && <div className="p-1.5">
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
              </div>}

              <div className="border-t border-[var(--cd-color-border)] p-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    if (isImpersonating) void stopImpersonation();
                    else onLogout();
                  }}
                  className="flex min-h-10 w-full items-center gap-2 rounded-[var(--cd-radius-sm)] px-2.5 text-left text-sm text-[var(--cd-color-text-secondary)] transition-colors hover:bg-[var(--cd-color-surface-alt)] hover:text-[var(--cd-color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-color-brand)]/20"
                >
                  <LogOut size={14} strokeWidth={1.75} aria-hidden="true" />
                  {isImpersonating ? (isStopping ? '正在退出…' : '退出模拟') : t("退出登录")}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function WorkspaceCard({
  workspace,
  role,
  tier,
  onActivate,
}: {
  workspace: WorkspaceModule;
  role: UserRole;
  tier: 'primary' | 'secondary';
  onActivate: (event: React.MouseEvent<HTMLAnchorElement>, workspace: WorkspaceModule) => void;
}) {
  const { t } = useLanguage();
  const Icon = workspace.icon;
  const canAccess = canAccessModule(workspace.module, role);
  const accessibilityProps = getAccessibilityProps(workspace.module, t(workspace.title), role);
  if (!canAccess) accessibilityProps['aria-label'] = `${t(workspace.title)} - ${t('当前角色无权访问')}`;

  const isPrimary = tier === 'primary';
  return (
    <HomeIntentLink
      href={workspace.href}
      mayPrefetch={canAccess}
      onClick={(event) => onActivate(event, workspace)}
      className={`${isPrimary ? styles.primaryTile : styles.secondaryTile} ${canAccess ? '' : styles.unavailable}`}
      title={canAccess ? undefined : t('当前账号无访问权限')}
      {...accessibilityProps}
    >
      <span className={isPrimary ? styles.primaryIcon : styles.secondaryIcon} aria-hidden="true">
        <Icon size={isPrimary ? 18 : 17} strokeWidth={1.7} />
      </span>
      <span className={isPrimary ? styles.primaryTitle : styles.secondaryTitle}>{t(workspace.title)}</span>
      {!canAccess ? <span className={styles.restrictedLabel}>{t('无访问权限')}</span> : null}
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

const FeedbackPanel = React.lazy(() => import('@/src/components/FeedbackPanel').then(module => ({
  default: module.FeedbackPanel,
})));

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
  useDocumentTitle(['主页', BRAND_TITLE]);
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
  const permissions = usePermissionContext(activeRole);
  const simulatedRoleView = Boolean(isImpersonating || targetUserId);
  const canSeeIntelligence = Boolean(activeSession && (
    simulatedRoleView
      ? evaluateTargetRoleCapability(permissions, 'ai_chat')
      : evaluatePermission(permissions, 'ai_chat')
  ));
  const visibleQueryScope = canSeeIntelligence ? JSON.stringify(queryScope) : null;
  const previousQueryScope = React.useRef(visibleQueryScope);
  React.useEffect(() => {
    const previous = previousQueryScope.current;
    previousQueryScope.current = visibleQueryScope;
    if (previous && !visibleQueryScope) {
      const reason = status === 'unauthenticated' ? 'signed_out'
        : !activeSession || isImpersonating || targetUserId ? 'identity_changed' : 'access_revoked';
      console.info('AI_WORKSPACE_EXIT', { reason });
    }
  }, [visibleQueryScope, status, activeSession, isImpersonating, targetUserId]);
  // 楼宇对比（二级页，从地图/搜索进入）与租约到期（二级页，从租赁成交进入）不再占用主页一级网格。
  // 第二行永久锁定为「租赁成交填报 → 季度数据填报」两项，其余业务入口放入第三行及后续行（每行最多 4 个）。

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

  const showPitchWorkspace = Boolean(pitchStudioVisible && activeSession && (
    simulatedRoleView
      ? evaluateTargetRoleCapability(permissions, 'ppt_studio')
      : evaluatePermission(permissions, 'ppt_studio')
  ));
  const secondaryWorkspaces: WorkspaceModule[] = showPitchWorkspace
    ? [PITCH_WORKSPACE, RESEARCH_WORKSPACE, LIBRARY_WORKSPACE]
    : [RESEARCH_WORKSPACE, LIBRARY_WORKSPACE];
  const secondaryRows = chunkSecondaryWorkspaceRows(secondaryWorkspaces, SECONDARY_ROW_MAX_ITEMS);
  const secondaryColumns = Math.min(secondaryWorkspaces.length, SECONDARY_ROW_MAX_ITEMS);
  const mapAccessibilityProps = getAccessibilityProps(MAP_WORKSPACE.module, t(MAP_WORKSPACE.title), activeRole);
  const feedbackTrigger = !simulatedRoleView && activeSession?.user.email ? (
    <React.Suspense fallback={null}>
      <FeedbackPanel
        key={activeSession.user.id}
        userId={activeSession.user.id}
        userEmail={activeSession.user.email}
        userName={activeSession.displayName}
        compactTrigger
        triggerClassName={styles.feedbackHeaderTrigger}
      />
    </React.Suspense>
  ) : null;

  return (
    <WorkspaceShell
      className={`h-screen h-[calc(100dvh-var(--simulation-height,0px))] overflow-hidden ${styles.shell}`}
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
          <h1 className="sr-only">{t("主页")}</h1>
          {activeSession && (
            <div className={styles.topRow}>
              <p className={styles.greeting}>{t("你好，")}{activeSession.displayName}。</p>
              {canSeeIntelligence && <AiRenderBoundary surface="workspace" resetKey={visibleQueryScope}>
                <HomeAiEntry key={visibleQueryScope} scope={queryScope} simulatedReadOnly={simulatedRoleView} />
              </AiRenderBoundary>}
            </div>
          )}
          <nav className={styles.navigation} aria-label={t("业务入口")}>
            {canStartMap ? <HomeIntentLink
              href={MAP_WORKSPACE.href}
              mayPrefetch={Boolean(activeSession) && canAccessModule(MAP_WORKSPACE.module, activeRole)}
              onClick={activeSession ? (event) => handleWorkspaceActivation(event, MAP_WORKSPACE) : undefined}
              className={styles.mapBanner}
              aria-label={t("地图探索") + '，' + t(MAP_WORKSPACE.title)}
              {...mapAccessibilityProps}
            >
              <div className={styles.mapBannerLeft}>
                <span className={styles.mapBannerIcon} aria-hidden="true">
                  <MapIcon size={21} strokeWidth={1.7} />
                </span>
                <h2 id="home-heading" className={styles.mapBannerTitle}>{t(MAP_WORKSPACE.title)}</h2>
              </div>
              <span className={styles.mapBannerCta}>{t("进入地图")}</span>
            </HomeIntentLink> : <div className={styles.mapSkeleton} aria-hidden="true" />}

            {activeSession && (
              <div
                className={styles.primaryRow}
                data-home-row="2"
                data-count={LOCKED_SECOND_ROW_WORKSPACES.length}
              >
                {LOCKED_SECOND_ROW_WORKSPACES.map((workspace) => (
                  <WorkspaceCard
                    key={workspace.href}
                    workspace={workspace}
                    role={activeRole}
                    tier="primary"
                    onActivate={handleWorkspaceActivation}
                  />
                ))}
              </div>
            )}

            {activeSession && secondaryRows.map((rowWorkspaces, rowIndex) => (
              <div
                key={`secondary-row-${rowIndex + 3}`}
                className={styles.secondaryRow}
                data-home-row={rowIndex + 3}
                data-columns={secondaryColumns}
                data-count={rowWorkspaces.length}
              >
                {rowWorkspaces.map((workspace) => (
                  <WorkspaceCard
                    key={workspace.href}
                    workspace={workspace}
                    role={activeRole}
                    tier="secondary"
                    onActivate={handleWorkspaceActivation}
                  />
                ))}
              </div>
            ))}
          </nav>

          {activeSession ? <aside className={styles.activity} aria-label={t("团队动态")}>
            <h2 className="sr-only">{t("团队动态")}</h2>
            <DeferredHomeActivity
              key={activeSession.user.id}
              userEmail={activeSession.user.email ?? ''}
              userName={activeSession.displayName}
              feedbackTrigger={feedbackTrigger}
            />
          </aside> : null}
        </div>
      </div>
    </WorkspaceShell>
  );
}
