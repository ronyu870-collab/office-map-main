import {
  ADMIN_SECTION_META,
  resolveAdminLocation,
  type AdminSection,
} from '@/src/components/admin/adminNavigation';

export const BRAND_TITLE = 'Colliers Beijing';
export const TITLE_SEGMENT_SEPARATOR = ' · ';
const MAX_DYNAMIC_SEGMENT_LENGTH = 14;

export const ADMIN_SUBMISSION_TAB_LABELS: Readonly<Record<string, string>> = {
  overview: '收数总览',
  assign: '项目分配',
  backfill: '历史补录',
  review: '核查与发布',
  sort: '楼宇排序',
};

export const ADMIN_TAB_SHORT_LABELS: Readonly<Record<string, string>> = {
  plans: '开发计划',
  roadmap: '项目总览',
  buildings: '楼宇档案',
  'data-enrichment': '数据建设',
  pipeline: '准入市',
  library: '资料库',
  'quarterly-reports': '季报发布',
  tables: '数据表',
  debug: '口径核查',
  'display-overrides': '显示覆盖',
  schema: '表结构',
  feedback: '用户反馈',
  notice: '首页公告',
  'pitch-shares': '分享预约',
};

export const ADMIN_AUDIT_VIEW_LABELS: Readonly<Record<string, string>> = {
  business: '审计中心',
  overrides: '代改审计',
  people: '权限审计',
  files: '导出审计',
  ai: 'AI 审计',
  activity: '轨迹健康',
};

export const ADMIN_AI_TAB_LABELS: Readonly<Record<string, string>> = {
  '运行总览': 'AI 管理',
  '模型管理': 'AI 模型',
  '路由策略': 'AI 路由',
  '用量与预算': 'AI 预算',
  '任务监控': 'AI 任务',
  '追踪与差评复盘': 'AI 复盘',
  '故障诊断': 'AI 诊断',
  '评估测试': 'AI 评估',
  '配置记录': 'AI 配置',
};

const ADMIN_SECTION_SHORT_TITLES: Readonly<Record<AdminSection, string>> = {
  submissions: '填报管理',
  users: '用户与权限',
  'buildings-materials': '楼宇与资料',
  settings: '系统设置',
  logs: '审计中心',
  'ai-management': 'AI 管理',
  operations: '运营反馈',
  database: '数据库',
  pm: '项目管理',
};

export function truncateTitleSegment(
  value: string | null | undefined,
  maxLength = MAX_DYNAMIC_SEGMENT_LENGTH,
): string | null {
  const normalized = value?.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function normalizeTitleSegments(
  segments: readonly (string | null | undefined)[],
): string[] {
  const result: string[] = [];
  for (const raw of segments) {
    const clean = raw?.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (result.at(-1) === clean) continue;
    result.push(clean);
  }
  return result;
}

/**
 * Joins essential title segments concisely (`A · B`) without appending any default brand suffix.
 */
export function formatTitleSegment(
  ...segments: (string | null | undefined)[]
): string {
  return normalizeTitleSegments(segments).join(TITLE_SEGMENT_SEPARATOR);
}

/**
 * Formats the browser `<title>` using only the provided segments,
 * falling back to `Colliers Beijing` only when no segment is given.
 */
export function formatDocumentTitle(
  ...segments: (string | null | undefined)[]
): string {
  const segment = formatTitleSegment(...segments);
  return segment || BRAND_TITLE;
}

export function formatEditionLabel(edition: string | null | undefined): string | null {
  const trimmed = edition?.trim();
  if (!trimmed) return null;
  return /^20\d{2}Q[1-4]$/i.test(trimmed)
    ? `${trimmed.slice(0, 4)} ${trimmed.slice(4).toUpperCase()}`
    : trimmed;
}

export function resolveAdminTitleSegments(input: {
  section?: string | null;
  tab?: string | null;
  filter?: string | null;
  submissionTab?: string | null;
  auditView?: string | null;
  aiTab?: string | null;
}): string[] {
  const health = ['missing_coords', 'missing_area', 'coordinates', 'area'].includes(input.filter ?? '');
  const { section, tab, tabs } = resolveAdminLocation(
    health ? 'buildings-materials' : (input.section ?? null),
    health ? 'buildings' : (input.tab ?? null),
  );

  if (section === 'submissions') {
    const subKey = input.submissionTab ?? input.tab;
    const subLabel = subKey && Object.hasOwn(ADMIN_SUBMISSION_TAB_LABELS, subKey)
      ? ADMIN_SUBMISSION_TAB_LABELS[subKey]
      : ADMIN_SUBMISSION_TAB_LABELS.overview;
    return [subLabel, '管理平台'];
  }

  if (section === 'logs') {
    const viewLabel = input.auditView && Object.hasOwn(ADMIN_AUDIT_VIEW_LABELS, input.auditView)
      ? ADMIN_AUDIT_VIEW_LABELS[input.auditView]
      : ADMIN_SECTION_SHORT_TITLES.logs;
    return [viewLabel, '管理平台'];
  }

  if (section === 'ai-management') {
    const aiLabel = input.aiTab && Object.hasOwn(ADMIN_AI_TAB_LABELS, input.aiTab)
      ? ADMIN_AI_TAB_LABELS[input.aiTab]
      : ADMIN_SECTION_SHORT_TITLES['ai-management'];
    return [aiLabel, '管理平台'];
  }

  const activeTab = tab ? tabs.find(item => item.id === tab) : undefined;
  const tabShort = activeTab?.id && Object.hasOwn(ADMIN_TAB_SHORT_LABELS, activeTab.id)
    ? ADMIN_TAB_SHORT_LABELS[activeTab.id]
    : activeTab?.label;
  const leaf = tabShort ?? ADMIN_SECTION_SHORT_TITLES[section] ?? ADMIN_SECTION_META[section].title;
  return [leaf, '管理平台'];
}
