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
    { id: 'display-overrides', label: '显示覆盖' },
    { id: 'data-enrichment', label: '数据建设' },
    { id: 'pipeline', label: '准入市清单' },
    { id: 'library', label: '资料与知识库' },
    { id: 'quarterly-reports', label: '季报发布管理' },
  ],
  database: [
    { id: 'tables', label: '数据表管理' },
    { id: 'debug', label: '口径核查' },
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
  'display-overrides': { section: 'buildings-materials', tab: 'display-overrides' },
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

export const ADMIN_SETTINGS_AREAS = {
  module_flags: '模块开关', submarket_order: '商圈与顺序', industry_dictionary: '成交字典',
  team_monitor_exclusions: '团队监控排除名单', anomaly_thresholds: '季度异常提醒',
} as const
export type SettingsArea = keyof typeof ADMIN_SETTINGS_AREAS
export const settingsArea = (value?: string | null): SettingsArea =>
  value && Object.hasOwn(ADMIN_SETTINGS_AREAS, value) ? value as SettingsArea : 'module_flags'

const auditViews = ['business', 'overrides', 'people', 'files', 'stacking', 'ai', 'activity', 'auth', 'trail', 'health']
const submissionTabs = ['overview', 'review', 'assign', 'backfill']
const stackingAliases = ['stacking-export-history', 'stacking-exports', 'stacking-history', 'stacking']
const healthFilters = ['missing_coords', 'missing_area', 'coordinates', 'area']
type Query = Pick<URLSearchParams, 'get' | 'toString'>

export function validAdminTab(section: AdminSection, value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (section === 'logs') return auditViews.includes(value)
  if (section === 'settings') return Object.hasOwn(ADMIN_SETTINGS_AREAS, value)
  if (section === 'submissions') return submissionTabs.includes(value)
  return getAdminTabs(section).some(item => item.id === value)
}

/** Never carry a directory filter into a different workspace. Quarter is shared by reporting and publication. */
export function adminDestination(section: AdminSection, value?: string | null, source?: Query) {
  const params = new URLSearchParams({ section })
  if (validAdminTab(section, value)) params.set(section === 'logs' ? 'view' : 'tab', value)
  const quarter = source?.get('quarter')
  if ((section === 'submissions' || section === 'buildings-materials') && quarter && /^20\d{2}Q[1-4]$/i.test(quarter)) {
    params.set('quarter', quarter.toUpperCase())
  }
  return '/admin?' + params.toString()
}

export function resolveAdminLocation(requestedSection: string | null, requestedTab: string | null) {
  if (requestedTab === 'display-overrides' && (requestedSection === 'database' || !requestedSection)) {
    requestedSection = 'display-overrides'
  }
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

/** Shared by initial deep links and client-side history changes. Only replace obsolete routing keys. */
export function readAdminRoute(query: Query) {
  const rawSection = query.get('section')
  const rawTab = query.get('tab')
  const filter = query.get('filter')
  const oldHealth = healthFilters.includes(filter ?? '') && (
    (!rawSection || rawSection === 'oss' || rawSection === 'database') && (!rawTab || rawTab === 'buildings' || rawTab === 'tables')
    || rawSection === 'buildings-materials' && !rawTab
  )
  const oldStacking = stackingAliases.includes(rawSection ?? '')
  const sectionKey = oldStacking ? 'logs' : oldHealth ? 'buildings-materials' : rawSection
  const location = resolveAdminLocation(sectionKey, oldHealth ? 'buildings' : rawTab)
  const { section, tab } = location
  const canonical = new URLSearchParams(query.toString())
  let notice: string | null = null
  if (location.legacyHref || rawSection === 'oss' || oldHealth) {
    canonical.set('section', section)
    if (tab && (rawTab || rawSection === 'oss' || oldHealth || location.legacyHref?.includes('&tab='))) canonical.set('tab', tab)
    else canonical.delete('tab')
    if (tab === 'display-overrides') notice = '「显示覆盖」已移至「楼宇与资料」。'
    else if (location.legacyHref || rawSection === 'oss') notice = `已为你打开「${ADMIN_SECTION_META[section].title}」中的对应页面。`
  }
  if (section === 'logs') {
    const view = query.get('view')
    const stacking = oldStacking || stackingAliases.includes(rawTab ?? '') || stackingAliases.includes(view ?? '')
    if (stacking && (view !== 'stacking' || oldStacking || rawTab)) {
      canonical.set('section', 'logs')
      canonical.set('view', 'stacking')
      canonical.delete('tab')
      notice = '「叠楼导出历史」已移至审计中心的独立页签。'
    } else if (rawTab && validAdminTab('logs', rawTab)) {
      canonical.delete('tab')
      if (!view) canonical.set('view', rawTab)
    }
  }
  if (section === 'settings' && !rawTab) {
    const area = query.get('area') ?? query.get('view')
    if (validAdminTab(section, area)) {
      canonical.set('tab', area)
      canonical.delete('area')
      canonical.delete('view')
    }
  }
  const active = section === 'logs' ? canonical.get('view') : tab ?? canonical.get('tab')
  const serialized = canonical.toString()
  return {
    ...location, active, notice,
    href: '/admin' + (serialized ? '?' + serialized : ''),
    legacyHref: serialized === query.toString() ? null : '/admin?' + serialized,
  }
}
