export const ADMIN_GROUPS = ['日常管理', '其他管理', '高级维护（技术排查）'] as const;

export const ADMIN_SECTION_META = {
  submissions: { title: '填报管理', group: '日常管理' },
  users: { title: '用户与权限', group: '日常管理' },
  'buildings-materials': { title: '楼宇与资料', group: '日常管理' },
  settings: { title: '系统设置与业务字典', group: '日常管理' },
  logs: { title: '审计中心', group: '日常管理' },
  'ai-management': { title: 'AI 管理', group: '其他管理' },
  operations: { title: '运营与反馈', group: '其他管理' },
  database: { title: '数据库管理', group: '高级维护（技术排查）' },
  pm: { title: '项目管理', group: '高级维护（技术排查）' },
} as const satisfies Record<string, { title: string; group: typeof ADMIN_GROUPS[number] }>;

export type AdminSection = keyof typeof ADMIN_SECTION_META;
export const ADMIN_SECTIONS = Object.keys(ADMIN_SECTION_META) as AdminSection[];

const ADMIN_TABS = {
  pm: [
    { id: 'plans', label: '开发计划' },
    { id: 'roadmap', label: '项目总览' },
  ],
  'buildings-materials': [
    { id: 'buildings', label: '楼宇档案' },
    { id: 'data-enrichment', label: '数据建设' },
    { id: 'pipeline', label: '准入市清单' },
    { id: 'library', label: '资料与知识库' },
    { id: 'quarterly-reports', label: '季报发布管理' },
  ],
  database: [
    { id: 'tables', label: '数据表管理' },
    { id: 'debug', label: '口径核查' },
    { id: 'display-overrides', label: '显示覆盖' },
    { id: 'schema', label: '表结构说明' },
  ],
  operations: [
    { id: 'feedback', label: '用户反馈' },
    { id: 'notice', label: '首页公告' },
    { id: 'pitch-shares', label: '分享与看房预约' },
  ],
} as const;

export type AdminTab = typeof ADMIN_TABS[keyof typeof ADMIN_TABS][number];

export function getAdminTabs(section: AdminSection): readonly AdminTab[] {
  return Object.hasOwn(ADMIN_TABS, section) ? ADMIN_TABS[section as keyof typeof ADMIN_TABS] : [];
}

const LEGACY_SECTIONS = {
  impersonate: { section: 'users' },
  debug: { section: 'database', tab: 'debug' },
  schema: { section: 'database', tab: 'schema' },
  'display-overrides': { section: 'database', tab: 'display-overrides' },
  issues: { section: 'operations', tab: 'feedback' },
  notice: { section: 'operations', tab: 'notice' },
  memo: { section: 'database' },
  changelog: { section: 'database' },
} as const satisfies Record<string, { section: AdminSection; tab?: AdminTab['id'] }>;

export function adminHref(section: AdminSection, tab?: AdminTab['id']) {
  return tab ? `/admin?section=${section}&tab=${tab}` : `/admin?section=${section}`;
}

export function quarterlyReportAdminHref(quarter: string) {
  return adminHref('buildings-materials', 'quarterly-reports') + '&quarter=' + encodeURIComponent(quarter);
}

export function resolveAdminLocation(requestedSection: string | null, requestedTab: string | null) {
  if (requestedSection === 'oss') {
    requestedSection = 'buildings-materials';
    requestedTab ??= 'library';
  }
  const legacy = requestedSection && Object.hasOwn(LEGACY_SECTIONS, requestedSection)
    ? LEGACY_SECTIONS[requestedSection as keyof typeof LEGACY_SECTIONS]
    : null;
  const section = legacy?.section ?? (requestedSection && Object.hasOwn(ADMIN_SECTION_META, requestedSection)
    ? requestedSection as AdminSection
    : 'submissions');
  const tabs = getAdminTabs(section);
  const tabId = legacy ? ('tab' in legacy ? legacy.tab : null) : requestedTab;
  const tab = tabs.find(item => item.id === tabId) ?? tabs[0];

  return {
    section,
    tab: tab?.id,
    tabs,
    legacyHref: legacy ? adminHref(section, 'tab' in legacy ? legacy.tab : undefined) : section === 'users' && requestedTab ? adminHref('users') : null,
  };
}
