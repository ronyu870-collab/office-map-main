"use client";

import { Suspense, useEffect, useRef, type KeyboardEvent } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";

import { AdminSidebar } from "@/src/components/admin/AdminSidebar";
import { useAdminEditProtection } from "@/src/components/admin/AdminEditProtection";
import { ADMIN_SECTION_META, adminHref, resolveAdminLocation, type AdminTab } from "@/src/components/admin/adminNavigation";
import { PageErrorBoundary } from "@/src/components/ErrorBoundary/PageErrorBoundary";
import { LoadingState } from "@/src/components/ui";
import { useDocumentTitle } from "@/src/hooks/useDocumentTitle";
import { resolveAdminTitleSegments } from "@/src/lib/pageTitle";
import { useAdminOperator } from "./adminOperatorEmail";
import { noticeDraftKey } from "@/src/components/admin/noticeDraftStorage";
import { AdminHealthCheckCard } from "@/src/components/admin/AdminHealthCheckCard";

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

function AdminSectionTabs({ title, tabs, activeTab, onSelect, fitOnMobile }: {
  title: string;
  tabs: readonly AdminTab[];
  activeTab: AdminTab['id'];
  onSelect: (tab: AdminTab['id']) => void;
  fitOnMobile: boolean;
}) {
  const selectedTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedTab.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeTab]);

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
    const buttons = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const index = buttons.indexOf(event.currentTarget);
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowLeft': nextIndex = (index + buttons.length - 1) % buttons.length; break;
      case 'ArrowRight': nextIndex = (index + 1) % buttons.length; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = buttons.length - 1; break;
      default: return;
    }
    event.preventDefault();
    buttons[nextIndex]?.focus();
  }

  return (
    <div className="shrink-0 border-b border-[var(--cd-color-border)] bg-[var(--cd-color-surface)]">
      <h2 className="px-4 pt-3 text-base font-semibold sm:px-6">{title}</h2>
      <div role="tablist" aria-label={title} className={`min-w-0 gap-1 sm:px-6 ${fitOnMobile ? 'grid grid-cols-4 px-2 sm:flex' : 'flex overflow-x-auto px-4'}`}>
        {tabs.map(({ id, label }) => {
          const selected = id === activeTab;
          return (
            <button
              key={id}
              ref={selected ? selectedTab : undefined}
              id={`admin-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="admin-tab-panel"
              tabIndex={selected ? 0 : -1}
              onKeyDown={moveFocus}
              onClick={() => onSelect(id)}
              className={`min-h-11 shrink-0 border-b-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--cd-color-focus)] sm:px-3 ${fitOnMobile ? 'min-w-0 px-0.5 leading-tight sm:whitespace-nowrap' : 'whitespace-nowrap px-2'} ${selected ? 'border-[var(--cd-color-brand)] text-[var(--cd-color-brand)]' : 'border-transparent text-[var(--cd-color-text-secondary)] hover:bg-[var(--cd-color-surface-alt)]'}`}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function AdminPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { requestNavigation } = useAdminEditProtection();
  const operator = useAdminOperator();
  const adminEmail = operator?.email ?? '';
  const noticeStorageKey = operator?.sessionId ? noticeDraftKey(operator.userId, operator.sessionId) : null;
  const filter = searchParams.get('filter');
  const health = ['missing_coords', 'missing_area', 'coordinates', 'area'].includes(filter ?? '');
  const requestedSection = searchParams.get('section');
  const requestedTab = searchParams.get('tab');
  const { section, tab, tabs, legacyHref } = resolveAdminLocation(health ? 'buildings-materials' : requestedSection, health ? 'buildings' : requestedTab);
  const title = ADMIN_SECTION_META[section].title;
  const reportQuarter = tab === 'quarterly-reports' ? searchParams.get('quarter') : null;
  const ledgerBuildingId = tab === 'library' ? searchParams.get('building_id') : null;
  const auditView = searchParams.get('view');
  const auditUser = searchParams.get('userId');

  useDocumentTitle(resolveAdminTitleSegments({
    section: requestedSection,
    tab: requestedTab,
    filter,
    auditView,
  }));

  useEffect(() => {
    if (legacyHref) router.replace(legacyHref, { scroll: false });
  }, [legacyHref, router]);

  function selectTab(nextTab: AdminTab['id']) {
    if (nextTab !== tab) void requestNavigation(() => router.push(adminHref(section, nextTab), { scroll: false }));
  }

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden">
      <AdminSidebar active={section} />
      <main aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--cd-color-canvas)]">
        {tab && <AdminSectionTabs title={title} tabs={tabs} activeTab={tab} onSelect={selectTab} fitOnMobile={false} />}
        <div
          className="min-h-0 min-w-0 flex-1 overflow-hidden"
          id={tab ? 'admin-tab-panel' : undefined}
          role={tab ? 'tabpanel' : undefined}
          aria-labelledby={tab ? `admin-tab-${tab}` : undefined}
        >
          {tab === 'plans' && <DevPlansWorkspace />}
          {tab === 'roadmap' && <ProjectManagementWorkspace />}
          {section === 'ai-management' && <AiManagementWorkspace />}
          {tab === 'tables' && <DatabaseManager />}
          {section === 'users' && <UserManager initialDormant={searchParams.get('filter') === 'dormant'}
            initialUserId={searchParams.get('userId')}
            key={JSON.stringify([operator?.userId, operator?.sessionId, searchParams.get('filter'), searchParams.get('userId')])} />}
          {section === 'settings' && <SystemSettingsWorkspace />}
          {section === 'submissions' && <div className="flex h-full min-h-0 flex-col">
            <AdminHealthCheckCard />
            <div className="flex min-h-0 flex-1 flex-col"><SubmissionManager key={searchParams.get('filter')} /></div>
          </div>}
          {(tab === 'buildings' || tab === 'data-enrichment' || tab === 'pipeline' || tab === 'library' || tab === 'quarterly-reports') &&
            <BuildingsAndMaterialsWorkspace key={JSON.stringify([operator?.userId, operator?.sessionId, tab, filter, reportQuarter, ledgerBuildingId])}
              tab={tab} filter={filter} quarter={reportQuarter} ledgerBuildingId={ledgerBuildingId} />}
          {tab === 'schema' && <SchemaMap />}
          {tab === 'notice' && <div className="h-full min-h-0 w-full overflow-auto p-4 sm:p-6"><NoticeManager key={noticeStorageKey ?? adminEmail} adminEmail={adminEmail} draftStorageKey={noticeStorageKey} /></div>}
          {tab === 'feedback' && <div className="h-full min-h-0 w-full overflow-auto p-4 sm:p-6"><IssueManager key={adminEmail} adminEmail={adminEmail} /></div>}
          {tab === 'pitch-shares' && <div className="h-full min-h-0 w-full overflow-y-auto">
            <ShareAndBookingManager requestId={searchParams.get('requestId')} />
          </div>}
          {section === 'logs' && <AuditLogPage key={JSON.stringify([auditView, auditUser])} initialView={auditView} initialUserId={auditUser} />}
          {tab === 'debug' && <DataDebugPanel />}
          {tab === 'display-overrides' && <DisplayOverridesPanel />}
        </div>
      </main>
    </div>
  );
}

export function AdminPageClient() {
  return <PageErrorBoundary pageName="系统管理后台"><Suspense fallback={<AdminSectionLoading />}><AdminPageContent /></Suspense></PageErrorBoundary>;
}
