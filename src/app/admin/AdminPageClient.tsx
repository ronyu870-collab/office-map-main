"use client";

import { Component, Suspense, useEffect, useState, type ErrorInfo, type KeyboardEvent, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";

import { AdminNavigationLink, AdminSidebar } from "@/src/components/admin/AdminSidebar";
import { markAdminEntry } from "@/src/components/admin/AdminEditProtection";
import { ADMIN_SECTION_META, adminDestination, readAdminRoute, type AdminSection, type AdminTab } from "@/src/components/admin/adminNavigation";
import { logErrorToService } from "@/src/utils/errorLogger";
import { AdminHealthCheckCard } from "@/src/components/admin/AdminHealthCheckCard";
import { Button, ErrorState, LoadingState } from "@/src/components/ui";
import { revealSelectedTab } from "@/src/components/ui/navigationIntent";
import { useDocumentTitle } from "@/src/hooks/useDocumentTitle";
import { resolveAdminTitleSegments } from "@/src/lib/pageTitle";
import { useAdminOperator } from "./adminOperatorEmail";
import { noticeDraftKey } from "@/src/components/admin/noticeDraftStorage";

function AdminSectionLoading() {
  return <div className="flex min-h-0 flex-1 items-center justify-center px-6"><LoadingState label="正在加载管理栏目" rows={0} /></div>;
}

const DevPlansWorkspace = dynamic(() => import("@/src/components/admin/project-management/dev-plans/DevPlansWorkspace").then(module => module.DevPlansWorkspace), { loading: AdminSectionLoading });
const ProjectManagementWorkspace = dynamic(() => import("@/src/components/admin/project-management/ProjectManagementWorkspace").then(module => module.ProjectManagementWorkspace), { loading: AdminSectionLoading });
const AiManagementWorkspace = dynamic(() => import("@/src/components/admin/ai-management/AiManagementWorkspace").then(module => module.AiManagementWorkspace), { loading: AdminSectionLoading });
const DatabaseManager = dynamic(() => import("@/src/components/admin/DatabaseManagerEntry").then(module => module.DatabaseManagerEntry), { loading: AdminSectionLoading });
const UserManager = dynamic(() => import("@/src/components/admin/UserManager").then(module => module.UserManager), { loading: AdminSectionLoading });
const SubmissionManager = dynamic(() => import("@/src/components/admin/SubmissionManager").then(module => module.SubmissionManager), { loading: AdminSectionLoading });
const SchemaMap = dynamic(() => import("@/src/components/admin/SchemaMap"), { loading: AdminSectionLoading, ssr: false });
const BuildingsAndMaterialsWorkspace = dynamic(() => import("@/src/components/admin/BuildingsAndMaterialsWorkspace").then(module => module.BuildingsAndMaterialsWorkspace), { loading: AdminSectionLoading });
const NoticeManager = dynamic(() => import("@/src/components/NoticeManager").then(module => module.NoticeManager), { loading: AdminSectionLoading });
const IssueManager = dynamic(() => import("@/src/components/admin/IssueManager").then(module => module.default), { loading: AdminSectionLoading });
const ShareAndBookingManager = dynamic(() => import("@/src/components/pitch-v2/ShareAndBookingManager").then(module => module.ShareAndBookingManager), { loading: AdminSectionLoading });
const AuditLogPage = dynamic(() => import("@/src/components/admin/AuditLogPage").then(module => module.AuditLogPage), { loading: AdminSectionLoading });
const SystemSettingsWorkspace = dynamic(() => import("@/src/components/admin/SystemSettingsWorkspace").then(module => module.SystemSettingsWorkspace), { loading: AdminSectionLoading });
const DataDebugPanel = dynamic(() => import("@/src/components/admin/DataDebugPanel").then(module => module.DataDebugPanel), { loading: AdminSectionLoading });
const DisplayOverridesPanel = dynamic(() => import("@/src/components/admin/DisplayOverridesPanel").then(module => module.DisplayOverridesPanel), { loading: AdminSectionLoading });

class AdminContentBoundary extends Component<{ title: string; href: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    logErrorToService(error, info, '系统管理 · ' + this.props.title);
  }
  componentDidUpdate(previous: Readonly<{ href: string }>) {
    if (this.state.failed && previous.href !== this.props.href) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="h-full overflow-y-auto p-4">
      <ErrorState title={this.props.title + '加载失败'} description="可以重新加载本页，或从侧栏进入其他栏目。"
        action={<Button onClick={() => this.setState({ failed: false })}>重新加载</Button>} />
    </div>;
  }
}

function AdminSectionTabs({ section, tabs, activeTab, href, query }: {
  section: AdminSection;
  tabs: readonly AdminTab[];
  activeTab: AdminTab['id'];
  href: string;
  query: string;
}) {
  function moveFocus(event: KeyboardEvent<HTMLAnchorElement>) {
    const links = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLAnchorElement>('a[role="tab"]') ?? []);
    const index = links.indexOf(event.currentTarget);
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowLeft': nextIndex = (index + links.length - 1) % links.length; break;
      case 'ArrowRight': nextIndex = (index + 1) % links.length; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = links.length - 1; break;
      case ' ': event.preventDefault(); event.currentTarget.click(); return;
      default: return;
    }
    event.preventDefault();
    links[nextIndex]?.focus();
  }

  const source = new URLSearchParams(query);
  return (
    <div role="tablist" aria-label={ADMIN_SECTION_META[section].title}
      className="flex min-w-0 shrink-0 gap-1 overflow-x-auto overscroll-x-contain border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)] px-3 sm:px-5">
      {tabs.map(({ id, label }) => {
        const selected = id === activeTab;
        return (
          <AdminNavigationLink
            key={id}
            href={selected ? href : adminDestination(section, id, source)}
            selected={selected}
            ref={selected ? revealSelectedTab : undefined}
            id={`admin-tab-${id}`}
            role="tab"
            aria-selected={selected}
            aria-controls="admin-tab-panel"
            tabIndex={selected ? 0 : -1}
            onKeyDown={moveFocus}
            className={`inline-flex min-h-11 shrink-0 scroll-mx-3 items-center whitespace-nowrap border-b-2 px-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--cd-color-brand)] sm:px-3 ${selected ? 'border-[var(--cd-color-brand)] text-[var(--cd-color-brand)]' : 'border-transparent text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]'}`}
          >
            {label}
          </AdminNavigationLink>
        );
      })}
    </div>
  );
}

function MigrationNotice({ message }: { message: string | null }) {
  // Mounted per canonical destination. Replacing the old URL keeps this
  // short-lived note, while leaving the destination clears it immediately.
  const [text, setText] = useState(message);
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => setText(null), 4000);
    return () => clearTimeout(timer);
  }, [text]);
  return text && <p role="status" className="shrink-0 bg-[var(--cd-color-brand-soft)] px-4 py-2 text-sm text-[var(--cd-color-brand)]">{text}</p>;
}

function AdminPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const operator = useAdminOperator();
  const adminEmail = operator?.email ?? '';
  const noticeStorageKey = operator?.sessionId ? noticeDraftKey(operator.userId, operator.sessionId) : null;
  const filter = searchParams.get('filter');
  const query = searchParams.toString();
  const { section, tab, tabs, active, href, legacyHref, notice } = readAdminRoute(searchParams);
  const title = ADMIN_SECTION_META[section].title;
  const reportQuarter = tab === 'quarterly-reports' ? searchParams.get('quarter') : null;
  const ledgerBuildingId = tab === 'library' ? searchParams.get('building_id') : null;
  const auditView = section === 'logs' ? active : null;
  const auditUser = searchParams.get('userId');

  useDocumentTitle(auditView === 'stacking' ? ['叠楼导出历史', '管理平台'] : resolveAdminTitleSegments({
    section, tab: active, auditView,
  }));

  useEffect(() => {
    if (!legacyHref) { markAdminEntry(); return; }
    router.replace(legacyHref + window.location.hash, { scroll: false });
  }, [legacyHref, router, query]);

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden">
      <AdminSidebar key={JSON.stringify([operator?.userId, operator?.sessionId])} active={section} activeTab={active} currentHref={href} query={query} />
      <main aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--cd-color-canvas)]">
        {tab && <AdminSectionTabs section={section} tabs={tabs} activeTab={tab} href={href} query={query} />}
        <MigrationNotice key={href} message={notice} />
        {section === 'users' && (filter === 'dormant' || searchParams.get('userId')) && (
          <div className="flex shrink-0 items-center justify-between gap-2 bg-[var(--cd-color-brand-soft)] px-3 text-sm text-[var(--cd-color-text-secondary)] sm:px-5">
            <span>{filter === 'dormant' ? '体检 · 超 180 天未登录' : '已从链接定位到用户'}</span>
            <AdminNavigationLink className="inline-flex min-h-11 shrink-0 items-center font-medium text-[var(--cd-color-brand)]" href={adminDestination('users')}>
              {filter === 'dormant' ? '清除体检筛选' : '返回全部用户'}
            </AdminNavigationLink>
          </div>
        )}
        <div
          className="min-h-0 min-w-0 flex-1 overflow-hidden"
          id={tab ? 'admin-tab-panel' : undefined}
          role={tab ? 'tabpanel' : undefined}
          aria-labelledby={tab ? `admin-tab-${tab}` : undefined}
        >
          <AdminContentBoundary title={title} href={href}>
            {tab === 'plans' && <DevPlansWorkspace />}
            {tab === 'roadmap' && <ProjectManagementWorkspace />}
            {section === 'ai-management' && <AiManagementWorkspace />}
            {tab === 'tables' && <DatabaseManager />}
            {section === 'users' && <UserManager initialDormant={searchParams.get('filter') === 'dormant'}
              initialUserId={searchParams.get('userId')}
              key={JSON.stringify([operator?.userId, operator?.sessionId, searchParams.get('filter'), searchParams.get('userId')])} />}
            {section === 'settings' && <SystemSettingsWorkspace tab={active} />}
            {section === 'submissions' && <div className="flex h-full min-h-0 flex-col">
              <div className="flex min-h-0 flex-1 flex-col"><SubmissionManager /></div>
            </div>}
            {(tab === 'buildings' || tab === 'data-enrichment' || tab === 'pipeline' || tab === 'library' || tab === 'quarterly-reports') &&
              <div className="flex h-full min-h-0 flex-col">
                {tab === 'buildings' && <AdminHealthCheckCard filter={filter} quarter={searchParams.get('quarter')} />}
                <div className="min-h-0 flex-1">
                  <BuildingsAndMaterialsWorkspace key={JSON.stringify([operator?.userId, operator?.sessionId, tab, filter, ledgerBuildingId])}
                    tab={tab} filter={tab === 'buildings' ? filter : null} quarter={reportQuarter} ledgerBuildingId={ledgerBuildingId} />
                </div>
              </div>}
            {tab === 'schema' && <SchemaMap />}
            {tab === 'notice' && <div className="h-full min-h-0 w-full overflow-auto p-4 sm:p-6"><NoticeManager key={noticeStorageKey ?? adminEmail} adminEmail={adminEmail} draftStorageKey={noticeStorageKey} /></div>}
            {tab === 'feedback' && <div className="h-full min-h-0 w-full overflow-auto p-4 sm:p-6"><IssueManager key={adminEmail} adminEmail={adminEmail} /></div>}
            {tab === 'pitch-shares' && <div className="h-full min-h-0 w-full overflow-y-auto">
              <ShareAndBookingManager requestId={searchParams.get('requestId')} />
            </div>}
            {section === 'logs' && <AuditLogPage initialView={auditView} initialUserId={auditUser} initialSearch={query} />}
            {tab === 'debug' && <DataDebugPanel />}
            {tab === 'display-overrides' && <DisplayOverridesPanel />}
          </AdminContentBoundary>
        </div>
      </main>
    </div>
  );
}

export function AdminPageClient() {
  return <Suspense fallback={<AdminSectionLoading />}><AdminPageContent /></Suspense>;
}
