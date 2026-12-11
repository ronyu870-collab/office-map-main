export const ADMIN_GROUPS = ['日常管理', '安全与治理', '产品与运营'] as const;

export const ADMIN_SECTION_META = {
  users: { title: '用户管理', group: '日常管理' },
  database: { title: '数据库管理', group: '日常管理' },
  submissions: { title: '填报管理', group: '日常管理' },
  oss: { title: '资料库管理', group: '日常管理' },
  logs: { title: '审计中心', group: '安全与治理' },
  'ai-management': { title: 'AI 管理', group: '安全与治理' },
  pm: { title: '项目管理', group: '产品与运营' },
  operations: { title: '运营与反馈', group: '产品与运营' },
} as const satisfies Record<string, { title: string; group: typeof ADMIN_GROUPS[number] }>;

export type AdminSection = keyof typeof ADMIN_SECTION_META;
export const ADMIN_SECTIONS = Object.keys(ADMIN_SECTION_META) as AdminSection[];

const ADMIN_TABS = {
  pm: [
    { id: 'plans', label: '开发计划' },
    { id: 'roadmap', label: '项目总览' },
  ],
  users: [
    { id: 'accounts', label: '账号管理' },
    { id: 'impersonate', label: '用户模拟' },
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
  ],
} as const;

export type AdminTab = typeof ADMIN_TABS[keyof typeof ADMIN_TABS][number];

export function getAdminTabs(section: AdminSection): readonly AdminTab[] {
  return Object.hasOwn(ADMIN_TABS, section) ? ADMIN_TABS[section as keyof typeof ADMIN_TABS] : [];
}

const LEGACY_SECTIONS = {
  impersonate: { section: 'users', tab: 'impersonate' },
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

export function resolveAdminLocation(requestedSection: string | null, requestedTab: string | null) {
  const legacy = requestedSection && Object.hasOwn(LEGACY_SECTIONS, requestedSection)
    ? LEGACY_SECTIONS[requestedSection as keyof typeof LEGACY_SECTIONS]
    : null;
  const section = legacy?.section ?? (requestedSection && Object.hasOwn(ADMIN_SECTION_META, requestedSection)
    ? requestedSection as AdminSection
    : 'database');
  const tabs = getAdminTabs(section);
  const tabId = legacy ? ('tab' in legacy ? legacy.tab : null) : requestedTab;
  const tab = tabs.find(item => item.id === tabId) ?? tabs[0];

  return {
    section,
    tab: tab?.id,
    tabs,
    legacyHref: legacy ? adminHref(section, 'tab' in legacy ? legacy.tab : undefined) : null,
  };
}
