'use client';

import { AlertCircle, ChevronDown, RefreshCw } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { supabase } from '@/src/services/supabaseClient';
import { AUDIT_EVENT_REGISTRY } from '@/src/utils/auditRegistry';
import { getLogBadgeStyle } from '@/src/utils/auditTranslator';
import {
  applyAuditFilters, auditFiltersSchema, OVERRIDE_ACTIONS, REVISION_ACTIONS, AUTH_ACTIONS, DATABASE_ACTIONS, FILE_ACTIONS, PEOPLE_ACTIONS, TRAIL_ACTIONS,
  type AuditFilters,
} from '@/src/lib/audit/query';
import { auditPage, auditSources, type AuditCursor } from '@/src/lib/audit/batches';
import { accountId, auditWindow, localAuditTime } from '@/src/lib/audit/correlation';
import { safeDetail, AuditLogRecord, AUDIT_MODULE_NAMES, isReadableAuditText, type AuditLog } from './AuditLogRecord';
import { AuditHealthPanel } from './AuditHealthPanel';
import { AuthAuditLogPanel } from './AuthAuditLogPanel';
import { AuditQuarterlyEvidence } from './AuditQuarterlyEvidence';
import { StackingExportHistory, type StackingQuery } from './StackingExportHistory';
import { writeWorkspaceLocation } from '@/src/components/ui/useWorkspaceSearch';
import { useAdminEditProtection } from './AdminEditProtection';
import { isPlainClick } from '@/src/components/ui/navigationIntent';
import { businessError } from '@/src/components/ui/businessError';
import { formatBeijingTime, beijingDayStart } from '@/src/lib/time/beijingTime';
import { useAuditHealth, type AuditHealth } from './useAuditHealth';
import { useDocumentTitle } from '@/src/hooks/useDocumentTitle';
import { resolveAdminTitleSegments } from '@/src/lib/pageTitle';
import styles from './AuditLogPage.module.css';

const AiAuditWorkspace = dynamic(
  () => import('@/src/components/intelligence/audit/AiAuditWorkspace').then(module => module.AiAuditWorkspace),
  { loading: () => <p className={styles.empty} role="status">正在打开 AI 使用审计…</p> },
);

const views = [
  { id: 'business', label: '重要业务操作' },
  { id: 'overrides', label: '管理员代改记录' },
  { id: 'people', label: '用户与权限' },
  { id: 'files', label: '文件与导出' },
  { id: 'stacking', label: '叠楼导出历史' },
  { id: 'ai', label: 'AI 使用审计' },
  { id: 'activity', label: '访问轨迹与系统健康' },
] as const;
type View = (typeof views)[number]['id'];
type BusinessMode = 'important' | 'user' | 'admin' | 'database';
type Signal = NonNullable<AuditFilters['signal']>;
type Drill = { signal: Signal; from: string; label: string; minutes: number };
type UserOption = { id: string; name: string; auditIds: string[]; role?: string };

const businessModes: { id: BusinessMode; label: string }[] = [
  { id: 'important', label: '全部' },
  { id: 'user', label: '业务操作' },
  { id: 'admin', label: '后台改表' },
  { id: 'database', label: '数据库变更' },
];
const timeOptions = [
  { id: 'today', label: '今日' }, { id: 'week', label: '近 7 天' }, { id: 'month', label: '本月' }, { id: 'all', label: '全部' },
];
const PAGE_SIZE = 50;
const SEARCH_SETTLE_MS = 280;
const emptyText = { object: '', ip: '', device: '', session: '', targetTable: '', targetId: '', operationId: '', from: '', to: '' };
const summaryKeys = [
  'record_id','building_id','future_supply_id','family_id','submitter_name','owner_user_name','original_submitter_name','record_year','record_quarter','year','building_name','future_supply_name','project_name','company','stockCount','futureCount','reason','change_count',
  'photo_count', 'material_count', 'parameter_and_note_count', 'operation', 'table', 'table_label', 'outcome',
  'business_outcome', 'count', 'field_name', 'format', 'page_count', 'grant_enabled', 'display_name', 'file_name', 'filename',
] as const;
const listFields = [
  'id', 'user_id', 'action_type', 'created_at', 'occurred_at', 'actor_kind', 'actor_name', 'actor_role',
  'object_type', 'object_id', 'object_name', 'quarter', 'operation_id', 'batch_id', 'on_behalf_of',
  'audit_source', 'evidence', 'audit_tier', 'audit_outcome', 'is_admin_override',
  'request_source', 'module', 'target_table', 'target_id', 'target_name', 'error_message',
  ...summaryKeys.map(key => `${key}:details->${key}`), 'summary_target:details->target_name',
  'summary_quarter:details->quarter','summary_override:details->is_admin_override',
].join(',');
type ListRow = AuditLog & Partial<Record<(typeof summaryKeys)[number] | 'summary_target' | 'summary_quarter' | 'summary_override', unknown>>;

const baseActions = [...new Set([
  ...Object.keys(AUDIT_EVENT_REGISTRY).filter(action => AUDIT_EVENT_REGISTRY[action].tier !== 'C'),
  ...FILE_ACTIONS, ...PEOPLE_ACTIONS, ...DATABASE_ACTIONS, ...TRAIL_ACTIONS,
  'ACCESS_DENIED', 'CONFIG_CHANGE', 'SUBMIT_LEASE_TRANSACTION', 'TRANSFER_SUBMISSION',
  'POST_MESSAGE', 'UPDATE_NOTICE', 'DELETE_NOTICE', 'ADMIN_DATA_OPERATION',
  'SUBMIT_FEEDBACK', 'FEEDBACK_SUBMITTED', 'FEEDBACK_USER_REPLIED', 'FEEDBACK_ADMIN_CREATED',
  'FEEDBACK_ADMIN_REPLIED', 'FEEDBACK_STATUS_CHANGED', 'UPDATE_LEASE_TEAM_ACCESS',
  'BUILDING_METRICS_UPDATE', 'BUILDING_METRICS_INSERT', 'CHANGELOG_CREATE', 'CHANGELOG_UPDATE', 'CHANGELOG_DELETE',
  'NOTIFICATION_RULE_CREATE', 'NOTIFICATION_RULE_UPDATE', 'NOTIFICATION_SEND',
])];
const quietActions = new Set([...AUTH_ACTIONS, ...TRAIL_ACTIONS]);
const otherBusinessActions = new Set([...quietActions, ...DATABASE_ACTIONS, 'ADMIN_DATA_OPERATION']);

function actionsFor(view: AuditFilters['view']) {
  if (view === 'overrides') return [...OVERRIDE_ACTIONS,...REVISION_ACTIONS];
  if (view === 'files') return FILE_ACTIONS;
  if (view === 'people') return PEOPLE_ACTIONS;
  if (view === 'admin') return ['ADMIN_DATA_OPERATION'];
  if (view === 'database') return DATABASE_ACTIONS;
  if (view === 'trail') return TRAIL_ACTIONS;
  if (view === 'user') return baseActions.filter(action => !otherBusinessActions.has(action));
  if (view === 'important') return baseActions.filter(action => !quietActions.has(action));
  return baseActions;
}

function readView(value?: string | null): View {
  if (value === 'auth') return 'people';
  if (value === 'trail' || value === 'health') return 'activity';
  return views.find(view => view.id === value)?.id ?? 'business';
}

function timeFrom(range: string) {
  const now = new Date();
  if (range === 'all') return '';
  if (range === 'today' || range === 'month') return beijingDayStart(now, range);
  return new Date(now.getTime() - 7 * 86400000).toISOString();
}

function inputTime(value: string) {
  if (!value) return '';
  const date = new Date(`${value}+08:00`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : value;
}

function signalTime(health: AuditHealth | null, minutes: number) {
  const sampled = Date.parse(health?.sampled_at ?? '');
  return new Date((Number.isFinite(sampled) ? sampled : Date.now()) - minutes * 60000).toISOString();
}

type AuditRoute = {
  view: View;
  businessMode: BusinessMode;
  peopleMode: 'auth' | 'changes';
  activityMode: 'trail' | 'health';
  quarter: string;
  businessQuarter: string;
  evidence: AuditFilters['evidence'];
  source: string;
  authAnchor: string;
  linkedTime: string;
  filterUser: string;
  filterAction: string;
  filterModule: string;
  timeRange: string;
  excludeAdmins: boolean;
  excludeCodex: boolean;
  highRiskOnly: boolean;
  includeHistory: boolean;
  textFilters: typeof emptyText;
  tier: AuditFilters['tier'];
  outcome: AuditFilters['outcome'];
  deviceType: AuditFilters['deviceType'];
  drill: Drill | null;
  authDrillFrom: string;
  pendingOnly: boolean;
  stackingId: string;
  stackingSource: StackingQuery['source'];
};

const signalNames = {
  exports: '高频导出', deletes: '高频删除', permissions: '权限变更', denials: '权限拒绝', failures: '业务失败或部分完成', unknown: '执行者待核验',
} satisfies Record<Signal, string>;

// IPs, session IDs and device identifiers are deliberately local to this page.
const shareableFields = ['object', 'targetTable', 'targetId', 'operationId', 'from', 'to'] as const;
const clearFilters = {
  filterUser: 'ALL', filterAction: '', filterModule: '', timeRange: 'week',
  excludeAdmins: false, excludeCodex: true, highRiskOnly: false, includeHistory: false,
  textFilters: emptyText, tier: '', outcome: '', deviceType: '', drill: null, authDrillFrom: '',
  pendingOnly: false, stackingId: '', stackingSource: 'history',
  businessQuarter: '', evidence: '', source: '', authAnchor: '', linkedTime: '',
} as const;

function parseRoute(search: string, requestedView?: string | null, requestedUser?: string | null): AuditRoute {
  const params = new URLSearchParams(search);
  const rawView = requestedView ?? params.get('view') ?? params.get('tab');
  const view = readView(rawView);
  const mode = params.get('mode');
  const filterUser = (requestedUser ?? params.get('userId'))?.trim().slice(0, 320) || 'ALL';
  const person = filterUser !== 'ALL';
  const range = params.get('range');
  const filter = params.get('filter');
  const signal = filter && Object.hasOwn(signalNames, filter) ? filter as Signal : null;
  const textFilters = { ...emptyText };
  for (const field of shareableFields) textFilters[field] = (params.get(field) ?? '').slice(0, 500);
  const drill = signal ? {
    signal, label: signalNames[signal],
    from: signalTime(null, params.get('minutes') === '15' ? 15 : 1440),
    minutes: params.get('minutes') === '15' ? 15 : 1440,
  } : null;
  return {
    view, quarter: params.get('quarter') ?? '',
    businessQuarter: auditFiltersSchema.shape.quarter.safeParse(params.get('businessQuarter')).data ?? '',
    evidence: auditFiltersSchema.shape.evidence.safeParse(params.get('evidence')).data ?? '',
    source: auditFiltersSchema.shape.source.safeParse(params.get('source')).data ?? '',
    authAnchor: '', linkedTime: '',
    businessMode: businessModes.find(entry => entry.id === mode)?.id ?? 'important',
    peopleMode: rawView === 'people' && (mode === 'changes' || (!mode && person)) ? 'changes' : 'auth',
    activityMode: rawView === 'health' ? 'health' : 'trail',
    filterUser, textFilters,
    filterAction: baseActions.find(action => action === params.get('action')) ?? '',
    filterModule: Object.keys(AUDIT_MODULE_NAMES).find(name => name === params.get('module')) ?? '',
    timeRange: timeOptions.find(option => option.id === range)?.id ?? (person ? 'all' : 'week'),
    includeHistory: view === 'business' && (params.has('history') ? params.get('history') === '1' : person),
    highRiskOnly: params.get('risk') === '1',
    excludeAdmins: !person && params.get('excludeAdmins') === '1',
    excludeCodex: params.get('includeCodex') !== '1',
    tier: auditFiltersSchema.shape.tier.safeParse(params.get('tier')).data ?? '',
    outcome: auditFiltersSchema.shape.outcome.safeParse(params.get('outcome')).data ?? '',
    deviceType: auditFiltersSchema.shape.deviceType.safeParse(params.get('deviceType')).data ?? '',
    drill, authDrillFrom: filter === 'failed-login' ? signalTime(null, 15) : '',
    pendingOnly: filter === 'pending',
    stackingId: params.get('buildingId') ?? '',
    stackingSource: params.get('source') === 'audit' ? 'audit' : 'history',
  };
}

function auditHref(state: AuditRoute) {
  const { view, filterUser } = state;
  const auth = view === 'people' && state.peopleMode === 'auth';
  const health = view === 'activity' && state.activityMode === 'health';
  const params = new URLSearchParams({ section: 'logs', view: auth ? 'auth' : health ? 'health' : view });
  const person = filterUser !== 'ALL';
  if (state.quarter) params.set('quarter', state.quarter);
  if (person && !health) params.set('userId', filterUser);
  if (view === 'stacking') {
    if (state.stackingId) params.set('buildingId', state.stackingId);
    if (state.stackingSource === 'audit') params.set('source', 'audit');
  } else if (health) {
    if (state.pendingOnly) params.set('filter', 'pending');
  } else if (view !== 'ai') {
    if (state.timeRange !== (person ? 'all' : 'week')) params.set('range', state.timeRange);
    if (state.excludeAdmins && !person) params.set('excludeAdmins', '1');
    if (auth) {
      if (state.authDrillFrom) params.set('filter', 'failed-login');
    } else {
      if (view === 'business') {
        if (state.businessMode !== 'important') params.set('mode', state.businessMode);
        if (state.includeHistory !== person) params.set('history', state.includeHistory ? '1' : '0');
      }
      if (view === 'people') params.set('mode', 'changes');
      if (state.filterAction) params.set('action', state.filterAction);
      if (state.filterModule) params.set('module', state.filterModule);
      if (state.highRiskOnly) params.set('risk', '1');
      if (!state.excludeCodex) params.set('includeCodex', '1');
      if (state.drill) {
        params.set('filter', state.drill.signal);
        params.set('minutes', String(state.drill.minutes));
      }
      for (const field of ['tier', 'outcome', 'deviceType', 'businessQuarter', 'evidence', 'source'] as const) if (state[field]) params.set(field, state[field]);
      for (const field of shareableFields) if (state.textFilters[field]) params.set(field, state.textFilters[field]);
    }
  }
  return `/admin?${params}`;
}

function currentSearch() {
  return typeof window !== 'undefined' && window.location.pathname === '/admin' ? window.location.search.slice(1) : '';
}

function HealthOverview({ health, error, onDrill }: {
  health: AuditHealth | null;
  error: string;
  onDrill: (signal: Signal | 'auth' | 'pending', label: string, minutes: number) => void;
}) {
  if (error) return <p className={styles.healthLine}>{error}</p>;
  if (!health) return null;
  const { summary } = health;
  const signals = [
    { id: 'auth', label: '登录失败', count: health.auth?.failed_logins ?? 0, threshold: 10, minutes: 15 },
    { id: 'exports', label: '高频导出', count: summary.recent_exports ?? summary.exports, threshold: 20, minutes: summary.recent_exports == null ? 1440 : 15 },
    { id: 'deletes', label: '高频删除', count: summary.recent_deletes ?? summary.deletes, threshold: 10, minutes: summary.recent_deletes == null ? 1440 : 15 },
    { id: 'permissions', label: '权限变更', count: health.permission_changes ?? 0, threshold: 1, minutes: 1440 },
    { id: 'denials', label: '权限拒绝', count: summary.denied, threshold: 1, minutes: 1440 },
    { id: 'failures', label: '业务失败或部分完成', count: summary.failures, threshold: 1, minutes: 1440 },
    { id: 'pending', label: '关键操作未确认', count: health.pending_operations, threshold: 1, minutes: 1440 },
    { id: 'unknown', label: '执行者待核验', count: summary.unknown_actors, threshold: 1, minutes: 1440 },
  ] as const;
  const visible = signals.filter(signal => signal.count >= signal.threshold);
  if (visible.length === 0) {
    if (!summary.last_write) return <p className={styles.healthLine}>近 24 小时暂无审计记录</p>;
    const minutes = Math.max(0, Math.floor((Date.parse(health.sampled_at ?? '') - Date.parse(summary.last_write)) / 60000));
    return <p className={styles.healthLine}>近 24 小时未发现上述异常{Number.isFinite(minutes) && ` · 最近记录 ${minutes < 1 ? '刚刚写入' : `${minutes} 分钟前写入`}`}</p>;
  }
  return <div className={styles.healthLine} aria-label="近 24 小时异常速览">
    <span className={styles.healthTitle}><AlertCircle size={16} aria-hidden="true" />需关注</span>
    <div className={styles.signals}>{visible.map(signal => <button type="button" key={signal.id}
      onClick={() => onDrill(signal.id, signal.label, signal.minutes)}
      title={signal.minutes === 15 ? '近 15 分钟' : '近 24 小时'}>
      {signal.label} <b>{signal.count}</b> <small>近 {signal.minutes === 15 ? '15 分钟' : '24 小时'}</small>
    </button>)}</div>
  </div>;
}

export function AuditLogPage({ initialView, initialUserId, initialSearch }: {
  initialView?: string | null; initialUserId?: string | null; initialSearch?: string;
} = {}) {
  const id = useId();
  const { requestNavigation } = useAdminEditProtection();
  const [route, setRoute] = useState(() => parseRoute(initialSearch ?? currentSearch(), initialView, initialUserId));
  const {
    view, businessMode, peopleMode, activityMode, includeHistory, drill, authDrillFrom, pendingOnly,
    filterUser, filterAction, filterModule, timeRange, highRiskOnly, excludeAdmins, excludeCodex,
    textFilters, tier, outcome, deviceType, evidence, source, businessQuarter: quarter, authAnchor, linkedTime,
  } = route;
  useDocumentTitle(view === 'stacking' ? ['叠楼导出历史', '管理平台'] : resolveAdminTitleSegments({ section: 'logs', auditView: view }));
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [textDraft, setTextDraft] = useState(textFilters);
  const [composing, setComposing] = useState(false);
  const [exportFormat, setExportFormat] = useState<'csv' | 'xlsx' | 'json'>('csv');
  const [exporting, setExporting] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [lastUpdated, setLastUpdated] = useState('');
  const [nonce, setNonce] = useState(0);
  const [isDemo, setIsDemo] = useState<boolean | null>(null);
  const [userOptions, setUserOptions] = useState<UserOption[]>([]);
  const [directoryStatus, setDirectoryStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const directoryError = directoryStatus === 'error';
  const directoryReady = directoryStatus === 'ready';
  const cursors = useRef<Array<AuditCursor | null>>([null]);
  const rowsRequest = useRef<AbortController | null>(null);
  const workspace = useRef<HTMLElement | null>(null);

  const textPending = textDraft !== textFilters;
  const isAuth = view === 'people' && peopleMode === 'auth';
  const isHealth = view === 'activity' && activityMode === 'health';
  const showLogs = !isAuth && !isHealth && view !== 'ai' && view !== 'stacking';
  const logScope: AuditFilters['view'] = drill || includeHistory && view === 'business' ? 'all'
    : view === 'overrides' ? 'overrides' : view === 'business' ? businessMode : view === 'activity' ? 'trail' : view === 'files' ? 'files' : 'people';

  const lastSearch = useRef(initialSearch ?? currentSearch());
  const commit = useCallback((next: AuditRoute, push = false) => {
    const href = auditHref(next);
    if (window.location.pathname === '/admin' && new URLSearchParams(location.search).get('section') === 'logs'
      && href !== location.pathname + location.search) {
      writeWorkspaceLocation(href, !push);
      lastSearch.current = currentSearch();
    }
    setRoute(next);
  }, []);

  function change(filters: Partial<AuditRoute>) {
    commit({ ...route, ...filters });
    setExportStatus('');
  }

  function navigate(next: AuditRoute, focus?: string) {
    void requestNavigation(() => {
      commit(next, true);
      setTextDraft(next.textFilters);
      setComposing(false);
      setExportStatus('');
      if (focus) document.getElementById(focus)?.focus();
    });
  }

  useEffect(() => {
    function restore(search: string, fromProps: boolean) {
      if (lastSearch.current === search && fromProps) return;
      if (new URLSearchParams(search).get('section') !== 'logs') return;
      const next = fromProps ? parseRoute(search, initialView, initialUserId) : parseRoute(search);
      lastSearch.current = search;
      setRoute(next);
      setTextDraft(next.textFilters);
      setComposing(false);
      setExportStatus('');
    }
    const pop = () => restore(currentSearch(), false);
    window.addEventListener('popstate', pop);
    let active = true;
    // Next can also navigate to a different filter without unmounting the page.
    queueMicrotask(() => {
      if (active && initialSearch !== undefined && initialSearch === currentSearch()) restore(initialSearch, true);
    });
    return () => { active = false; window.removeEventListener('popstate', pop); };
  }, [initialView, initialUserId, initialSearch]);

  const { health, healthError, refreshHealth } = useAuditHealth(isDemo === false);

  useEffect(() => {
    function readDemo() {
      try { setIsDemo(Boolean(sessionStorage.getItem('__impersonation_state'))); } catch { setIsDemo(false); }
    }
    queueMicrotask(readDemo);
    window.addEventListener('storage', readDemo);
    return () => window.removeEventListener('storage', readDemo);
  }, []);

  useEffect(() => {
    if (!textPending || composing) return;
    const timer = window.setTimeout(() => commit({ ...route, textFilters: textDraft }), SEARCH_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [textDraft, textPending, composing, route, commit]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadDirectory() {
      try {
        const { data, error } = await supabase.from('user_roles').select('user_id,email,chinese_name,full_name,role').abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !data) throw new Error('Directory unavailable');
        setUserOptions(data.flatMap(user => {
          const id = user.user_id || user.email;
          if (!id) return [];
          const name = user.chinese_name || user.full_name || user.email || user.user_id;
          return [{ id, name: isReadableAuditText(name) ? name.trim() : '未命名用户',
            auditIds: [user.user_id, user.email].filter((value): value is string => !!value), role: user.role || undefined }];
        }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')));
        setDirectoryStatus('ready');
      } catch {
        if (!controller.signal.aborted) {
          setUserOptions([]);
          setDirectoryStatus('error');
        }
      }
    }
    void loadDirectory();
    return () => controller.abort();
  }, [nonce]);

  const userNames = useMemo(() => new Map(userOptions.flatMap(option => option.auditIds.map(value => [value, option.name] as const))), [userOptions]);
  const selectedUser = userOptions.find(option => option.id === filterUser || option.auditIds.includes(filterUser));
  const selectedAuditIds = useMemo(() => filterUser === 'ALL' ? null : selectedUser?.auditIds ?? [filterUser], [filterUser, selectedUser]);
  const excludedAuditIds = useMemo(() => directoryReady && filterUser === 'ALL' && excludeAdmins ? [...new Set(userOptions
    .filter(option => option.role === 'admin')
    .flatMap(option => option.auditIds))] : null, [filterUser, excludeAdmins, userOptions, directoryReady]);
  const codexExcluded = filterUser === 'ALL' && excludeCodex;
  const actionOptions = actionsFor(logScope);
  const effectiveAction = actionOptions.includes(filterAction) ? filterAction : '';

  const activeFilters = useMemo<AuditFilters>(() => ({
    ...textFilters, view: logScope, users: selectedAuditIds, excludedUsers: excludedAuditIds,
    excludeCodex: codexExcluded, action: effectiveAction, module: filterModule,
    from: inputTime(textFilters.from) || drill?.from || timeFrom(timeRange), to: inputTime(textFilters.to),
    deviceType, highRisk: highRiskOnly, tier, outcome, evidence, source, quarter, ...(drill && { signal: drill.signal }),
  }), [textFilters, logScope, selectedAuditIds, excludedAuditIds, codexExcluded, effectiveAction, filterModule, drill, timeRange, deviceType, highRiskOnly, tier, outcome, evidence, source, quarter]);

  const fetchLogs = useCallback(async (nextPage: number) => {
    rowsRequest.current?.abort();
    const controller = new AbortController();
    rowsRequest.current = controller;
    setLoading(true);
    setLoadError('');
    try {
      const filters = auditFiltersSchema.safeParse(activeFilters);
      if (!filters.success) throw new Error('请核对时间、会话编号或操作编号的格式。');
      if (filters.data.from && filters.data.to && Date.parse(filters.data.from) > Date.parse(filters.data.to)) {
        throw new Error('开始时间不能晚于结束时间，请修改时间范围。');
      }
      const result = await auditPage(async (cursor, count, selection) => {
        controller.signal.throwIfAborted();
        let query = applyAuditFilters(supabase.from('audit_logs').select(listFields), filters.data)
          .order('occurred_at', { ascending: false });
        if (selection) query = query.in(selection.field, selection.identifiers);
        if (cursor) query = query.or(`occurred_at.lt.${cursor.time},and(occurred_at.eq.${cursor.time},id.lt.${cursor.id})`);
        const { data, error } = await query.order('id', { ascending: false }).limit(count).abortSignal(controller.signal);
        controller.signal.throwIfAborted();
        if (error || !Array.isArray(data)) throw error;
        return ((data ?? []) as unknown as ListRow[]).map(row => safeDetail({
          ...row, details: row.details ?? { ...Object.fromEntries(summaryKeys.map(key => [key, row[key]])),
            target_name: row.summary_target, quarter: row.summary_quarter,
            is_admin_override: row.is_admin_override ?? row.summary_override },
        }));
      }, cursors.current[nextPage] ?? null, PAGE_SIZE);
      if (controller.signal.aborted) return;
      setLogs(result.rows);
      setHasNext(Boolean(result.next));
      cursors.current[nextPage + 1] = result.next;
      setPage(nextPage);
      setLastUpdated(formatBeijingTime(Date.now(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    } catch (cause) {
      if (controller.signal.aborted) return;
      setLogs([]);
      setHasNext(false);
      setPage(0);
      cursors.current = [null];
      setLastUpdated('');
      setLoadError(businessError(cause, '暂时无法读取记录，请检查筛选条件或刷新重试。'));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [activeFilters]);

  const waitingForDirectory = directoryStatus === 'loading' && (excludeAdmins || filterUser !== 'ALL');
  useEffect(() => {
    if (!showLogs || isDemo === null || waitingForDirectory) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      cursors.current = [null];
      void fetchLogs(0);
    });
    return () => { active = false; rowsRequest.current?.abort(); };
  }, [fetchLogs, showLogs, isDemo, nonce, waitingForDirectory]);

  function resetFilters() {
    commit({ ...route, ...clearFilters });
    setTextDraft(emptyText);
    setComposing(false);
    setExportStatus('');
  }

  function switched(next: View): AuditRoute {
    if (next === view) return route;
    const base = {
      ...route, view: next, authAnchor: '', linkedTime: '', filterAction: '', drill: null, authDrillFrom: '', pendingOnly: false,
      excludeAdmins: next === 'overrides' ? false : excludeAdmins,
    };
    // Only carry filters the destination can show and clear.
    const health = next === 'activity' && activityMode === 'health';
    if (!showLogs || health || next === 'stacking' || next === 'ai' || (next === 'people' && peopleMode === 'auth')) {
      return {
        ...base, ...clearFilters, filterUser: health ? 'ALL' : filterUser,
        timeRange: health || next === 'stacking' || next === 'ai' ? (filterUser === 'ALL' ? 'week' : 'all') : timeRange,
        excludeAdmins: (next === 'people' || isAuth) && !health && next !== 'overrides' && next !== 'ai' && next !== 'stacking' && excludeAdmins,
      };
    }
    return base;
  }

  function switchOnKey(event: KeyboardEvent<HTMLAnchorElement>, index: number) {
    if (event.key === ' ') {
      event.preventDefault();
      if (view !== views[index].id) navigate(switched(views[index].id));
      return;
    }
    const next = event.key === 'ArrowRight' ? (index + 1) % views.length
      : event.key === 'ArrowLeft' ? (index + views.length - 1) % views.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : null;
    if (next == null) return;
    event.preventDefault();
    navigate(switched(views[next].id), `${id}-${views[next].id}`);
  }

  function onDrill(signal: Signal | 'auth' | 'pending', label: string, minutes: number) {
    const base = { ...route, ...clearFilters };
    if (signal === 'auth') {
      navigate({ ...base, view: 'people', peopleMode: 'auth', authDrillFrom: signalTime(health, minutes) });
    } else if (signal === 'pending') {
      navigate({ ...base, view: 'activity', activityMode: 'health', pendingOnly: true });
    } else {
      navigate({
        ...base, view: signal === 'exports' ? 'files' : signal === 'permissions' ? 'people' : 'business',
        peopleMode: signal === 'permissions' ? 'changes' : peopleMode, businessMode: 'important',
        excludeCodex: false, drill: { signal, from: signalTime(health, minutes), label, minutes },
      });
    }
  }

  function showPerson(actorId: string) {
    workspace.current?.scrollTo?.({ top: 0 });
    const directoryId = userOptions.find(option => option.auditIds.includes(actorId))?.id;
    navigate({ ...route, ...clearFilters, view: 'business', businessMode: 'important',
      filterUser: directoryId || actorId, timeRange: 'all', includeHistory: true });
  }

  function showBusiness(actorId: string, at: string) {
    const range = auditWindow(at);
    if (!range || !accountId.test(actorId)) return;
    workspace.current?.scrollTo?.({ top: 0 });
    const directoryId = userOptions.find(option => option.auditIds.includes(actorId))?.id;
    navigate({ ...route, ...clearFilters, view: 'business', businessMode: 'important',
      filterUser: directoryId || actorId, timeRange: 'all', includeHistory: true, linkedTime: at,
      textFilters: { ...emptyText, from: localAuditTime(range.from), to: localAuditTime(range.to) } });
  }

  function loginActor(value: string) {
    return accountId.test(value) ? value : userOptions.find(option =>
      accountId.test(option.id) && option.auditIds.includes(value))?.id;
  }

  function showLogin(value: string, at: string) {
    const actor = loginActor(value);
    if (!actor || !auditWindow(at)) return;
    workspace.current?.scrollTo?.({ top: 0 });
    navigate({ ...route, ...clearFilters, view: 'people', peopleMode: 'auth',
      filterUser: actor, timeRange: 'all', authAnchor: at });
  }

  function showObject(targetTable: string, targetId: string) {
    workspace.current?.scrollTo?.({ top: 0 });
    navigate({ ...route, ...clearFilters, view: 'business', businessMode: 'important',
      timeRange: 'all', excludeCodex: false, includeHistory: true, textFilters: { ...emptyText, targetTable, targetId } });
  }

  function refresh() {
    const reload = () => {
      if (textPending && !composing) change({ textFilters: textDraft });
      if (authDrillFrom) change({ authDrillFrom: signalTime(null, 15) });
      setNonce(value => value + 1);
      refreshHealth();
    };
    if (isHealth) void requestNavigation(reload);
    else reload();
  }

  function setRange(range: string) {
    const next = { ...textDraft, from: '', to: '' };
    change({ timeRange: range, drill: null, textFilters: next });
    setTextDraft(next);
  }

  async function exportLogs() {
    setExporting(true);
    setExportStatus('正在生成审计摘要…');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('登录已失效，请重新登录。');
      const response = await fetch('/api/admin/audit/export', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: activeFilters, format: exportFormat, limit: 500 }),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error((await response.json()).error || '审计摘要暂时无法导出。');
      const blob = await response.blob();
      const { data: { session: current } } = await supabase.auth.getSession();
      if (current?.user.id !== session.user.id || current.access_token !== session.access_token) throw new Error('登录状态已变更，请重新导出。');
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = `business-audit.${exportFormat}`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      setExportStatus(`已生成 ${response.headers.get('X-Audit-Row-Count') ?? ''} 条审计摘要。`);
    } catch (error) {
      setExportStatus(businessError(error, '审计摘要暂时无法导出。'));
    } finally { setExporting(false); }
  }

  const textInput = (field: keyof typeof emptyText) => ({
    value: textDraft[field],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      setTextDraft(previous => ({ ...previous, [field]: value }));
    },
    onCompositionStart: () => setComposing(true),
    onCompositionEnd: () => setComposing(false),
  });
  const hasFilters = includeHistory || filterUser !== 'ALL' || effectiveAction || filterModule || timeRange !== 'week' || highRiskOnly
    || excludeAdmins || !excludeCodex || Object.values(textDraft).some(Boolean) || deviceType || tier || outcome || evidence || source || quarter || drill;
  const selectedValue = selectedUser?.id ?? filterUser;
  const hasQuarterlyEvidence = textFilters.targetTable === 'buildings' && /^[0-9a-f-]{36}$/i.test(textFilters.targetId);

  return <section ref={workspace} className={styles.workspace} aria-label="审计中心" data-audit-scroll>
    <div className={styles.content}>
      <header className={styles.header}>
        <div className={styles.titleRow}><h1>审计中心</h1>
          <div className={styles.titleActions}>
            {lastUpdated && showLogs && <small>更新于 {lastUpdated}</small>}
            {showLogs && <button type="button" className={`${styles.control} ${styles.mobileToggle}`}
              aria-expanded={mobileFiltersOpen} aria-controls={`${id}-main-filters`}
              onClick={() => setMobileFiltersOpen(value => !value)}>{mobileFiltersOpen ? '收起筛选' : '展开筛选'}</button>}
            {view !== 'ai' && <button type="button" className={styles.control} onClick={refresh}><RefreshCw size={16} aria-hidden="true" />刷新</button>}
          </div>
        </div>
        <HealthOverview health={health} error={isHealth ? '' : healthError} onDrill={onDrill} />
        <div className={styles.tabs} role="tablist" aria-label="审计视角">
          {views.map((item, index) => {
            const destination = switched(item.id);
            return <a key={item.id} id={`${id}-${item.id}`} role="tab" href={auditHref(destination)} data-admin-navigation=""
              tabIndex={view === item.id ? 0 : -1} aria-controls={`${id}-panel`} aria-selected={view === item.id}
              onClick={event => {
                if (!isPlainClick(event)) return;
                event.preventDefault();
                if (item.id !== view) navigate(destination);
              }} onKeyDown={event => switchOnKey(event, index)}>{item.label}</a>;
          })}
        </div>
      </header>

      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${view}`}>
        {view === 'business' && <div className={`${styles.modes} ${styles.businessModes}`} role="group" aria-label="业务操作分类">
          {businessModes.map(mode => <button type="button" key={mode.id} aria-pressed={businessMode === mode.id}
            onClick={() => {
              if (businessMode !== mode.id || includeHistory || drill) navigate({ ...route, businessMode: mode.id, includeHistory: false, drill: null, filterAction: '' });
            }}>{mode.label}</button>)}
        </div>}
        {view === 'people' && <div className={styles.modes} role="group" aria-label="人员审计分类">
          <button type="button" aria-pressed={peopleMode === 'auth'} onClick={() => { if (!isAuth) navigate({ ...route, ...clearFilters, peopleMode: 'auth', filterUser, timeRange, excludeAdmins }); }}>登录记录</button>
          <button type="button" aria-pressed={peopleMode === 'changes'} onClick={() => { if (isAuth) navigate({ ...route, peopleMode: 'changes', authDrillFrom: '' }); }}>账号与权限变更</button>
        </div>}
        {view === 'activity' && <div className={styles.modes} role="group" aria-label="轨迹与健康分类">
          <button type="button" aria-pressed={activityMode === 'trail'} onClick={() => { if (isHealth) navigate({ ...route, ...clearFilters, activityMode: 'trail' }); }}>访问轨迹</button>
          <button type="button" aria-pressed={activityMode === 'health'} onClick={() => { if (!isHealth || pendingOnly) navigate({ ...route, ...clearFilters, activityMode: 'health' }); }}>系统健康与保留策略</button>
        </div>}

        {view === 'ai' && (isDemo === false ? <AiAuditWorkspace embedded initialActorId={filterUser === 'ALL' ? undefined : selectedUser?.id || filterUser} />
          : isDemo && <p role="status" className={styles.empty}>退出模拟后可查看 AI 使用审计。</p>)}
        {directoryError && (showLogs || isAuth || view === 'stacking') && <div role="alert" className={styles.error}>
          <span>用户目录暂时无法加载。{view === 'stacking' ? '可使用人员编号查询。' : '「排除管理员」已停用，当前记录可能包含管理员操作。'}</span>
          <button type="button" className={styles.control} onClick={refresh}>重试读取目录</button>
        </div>}
        {isAuth && isDemo !== null && !waitingForDirectory && <AuthAuditLogPanel key={authAnchor || 'auth'} around={authAnchor} onBusiness={showBusiness} userOptions={userOptions} isDemo={isDemo}
          refreshNonce={nonce} directoryReady={directoryReady}
          filters={{ filterUser: selectedUser?.id ?? filterUser, timeRange, authDrillFrom, excludeAdmins }}
          onChange={next => change({ ...next, authAnchor: '' })} onPerson={showPerson} />}
        {isHealth && (isDemo ? <p role="status" className={styles.empty}>退出模拟后可查看系统健康。</p>
          : <AuditHealthPanel key={nonce} health={health} error={healthError} refresh={refreshHealth} pendingOnly={pendingOnly}
              onShowComplete={() => navigate({ ...route, pendingOnly: false })} />)}
        {view === 'stacking' && !waitingForDirectory && (isDemo === false ? <StackingExportHistory
          userOptions={userOptions} refreshNonce={nonce}
          query={{ buildingId: route.stackingId, userId: filterUser === 'ALL' ? '' : filterUser, source: route.stackingSource }}
          onChange={next => change({ stackingId: next.buildingId, stackingSource: next.source, filterUser: next.userId || 'ALL' })} />
          : isDemo && <p role="status" className={styles.empty}>退出模拟后可查看叠楼导出历史。</p>)}

        {showLogs && <>
          <section className={styles.filters} aria-label="筛选记录" id={`${id}-main-filters`} data-mobile-collapsed={!mobileFiltersOpen || undefined}>
            <div className={styles.filterTop}>
              <div className={styles.modes} role="group" aria-label="时间范围">
                {timeOptions.map(option => <button type="button" key={option.id} aria-pressed={!drill && !textDraft.from && !textDraft.to && timeRange === option.id}
                  onClick={() => setRange(option.id)}>{option.label}</button>)}
              </div>
              <div className={styles.quick}>
                <label>证据类型<select className={styles.control} value={evidence} onChange={event => change({ evidence: event.target.value as AuditFilters['evidence'] })}>
                  <option value="">全部类型</option><option value="server_authoritative">服务端权威</option><option value="client_observed">前端行为</option>
                </select></label>
                <button type="button" aria-pressed={Boolean(excludedAuditIds)} className={styles.control} disabled={!directoryReady || filterUser !== 'ALL'} onClick={() => change({ excludeAdmins: !excludeAdmins })}>排除管理员</button>
                <button type="button" aria-pressed={codexExcluded} className={styles.control} disabled={filterUser !== 'ALL'} onClick={() => change({ excludeCodex: !excludeCodex })}>排除 Codex</button>
                <button type="button" aria-pressed={highRiskOnly} className={styles.control} onClick={() => change({ highRiskOnly: !highRiskOnly })}>仅看高风险</button>
              </div>
            </div>
            <div className={styles.fieldGrid}>
              <label>操作人<select value={selectedValue} onChange={event => change({ filterUser: event.target.value, excludeAdmins: false, linkedTime: '' })}>
                <option value="ALL">全部人员</option>
                {filterUser !== 'ALL' && !selectedUser && <option value={filterUser}>已指定人员</option>}
                {userOptions.map((option, index) => <option key={option.id} value={option.id}>{isDemo !== false ? `人员 ${index + 1}` : option.name}{option.role === 'admin' ? '（管理员）' : ''}</option>)}
              </select></label>
              <label>所属模块<select value={filterModule} onChange={event => change({ filterModule: event.target.value })}>
                <option value="">全部模块</option>
                {Object.entries(AUDIT_MODULE_NAMES).filter(([key]) => key !== 'intelligence').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <label>操作类型<select value={effectiveAction} onChange={event => change({ filterAction: event.target.value })}>
                <option value="">全部操作</option>
                {actionOptions.map(action => <option key={action} value={action}>{getLogBadgeStyle(action).label}</option>)}
              </select></label>
              <label className={styles.keyword}>关键词<input type="search" {...textInput('object')} placeholder="搜索对象 / 文件名" /></label>
            </div>
            <div className={styles.filterFooter}>
              <details className={styles.advanced}>
                <summary>高级筛选与导出 <ChevronDown size={16} aria-hidden="true" /></summary>
                <div className={styles.advancedGrid}>
                  <label>IP 地址<input {...textInput('ip')} placeholder="搜索 IP" /></label>
                  <label>设备标识<input {...textInput('device')} placeholder="Device ID" /></label>
                  <label>完整会话编号<input {...textInput('session')} placeholder="完整 Session UUID" /></label>
                  <label>设备类型<select value={deviceType} onChange={event => change({ deviceType: event.target.value as AuditFilters['deviceType'] })}>
                    <option value="">全部设备</option><option value="desktop">桌面</option><option value="mobile">手机</option><option value="tablet">平板</option><option value="unknown">未知设备</option>
                  </select></label>
                  <label>数据表<input {...textInput('targetTable')} /></label>
                  <label>对象编号<input {...textInput('targetId')} /></label>
                  <label>批次、操作或请求编号<input {...textInput('operationId')} /></label>
                  <label>开始时间（北京）<input type="datetime-local" {...textInput('from')} /></label>
                  <label>结束时间（北京）<input type="datetime-local" {...textInput('to')} /></label>
                  <label>操作来源<select value={source} onChange={event => change({ source: event.target.value })}>
                    <option value="">全部来源</option>
                    {Object.entries(auditSources).filter(([key]) => !['chatgpt_mcp','server_rpc','database_trigger','frontend'].includes(key))
                      .map(([key, value]) => <option key={key} value={key}>{key === 'system_task' ? '系统任务（自动）' : value}</option>)}
                  </select></label>
                  <label>业务季度<select value={quarter} onChange={event => change({ businessQuarter: event.target.value })}>
                    <option value="">全部季度</option>
                    {Array.from({ length: 44 }, (_, n) => (new Date().getFullYear() + 1 - Math.floor(n / 4)) + ' Q' + (4 - n % 4))
                      .map(value => <option key={value} value={value}>{value}</option>)}
                  </select></label>
                  <label>事件级别<select value={tier} onChange={event => change({ tier: event.target.value as AuditFilters['tier'] })}>
                    <option value="">全部级别</option><option value="A">关键</option><option value="B">常规</option>
                  </select></label>
                  <label>操作结果<select value={outcome} onChange={event => change({ outcome: event.target.value as AuditFilters['outcome'] })}>
                    <option value="">全部结果</option><option value="success">已确认成功</option><option value="partial">部分完成</option>
                    <option value="failed">失败</option><option value="denied">拒绝</option><option value="observed">界面记录</option>
                  </select></label>
                  <label>导出格式<select value={exportFormat} onChange={event => setExportFormat(event.target.value as typeof exportFormat)}>
                    <option value="csv">CSV</option><option value="xlsx">Excel</option><option value="json">JSON</option>
                  </select></label>
                </div>
                <button type="button" className={styles.control} disabled={exporting || textPending || waitingForDirectory || !!loadError || isDemo !== false}
                  onClick={() => void exportLogs()}>导出当前筛选（最多 500 条）</button>
                {exportStatus && <p role="status" className={styles.exportStatus}>{exportStatus}</p>}
              </details>
              {hasFilters && <button type="button" className={styles.control} onClick={resetFilters}>清除筛选</button>}
            </div>
          </section>

          {hasQuarterlyEvidence && isDemo === false && <AuditQuarterlyEvidence key={textFilters.targetId} buildingId={textFilters.targetId} />}
          {linkedTime && textDraft.from === localAuditTime(auditWindow(linkedTime)!.from) && textDraft.to === localAuditTime(auditWindow(linkedTime)!.to) &&
            <p className={styles.correlation}>按账号检索 · {formatBeijingTime(linkedTime)} 前后 30 分钟，可能涉及多次登录。
              <button type="button" className={styles.control} onClick={() => showPerson(filterUser)}>查看该账号全部操作</button></p>}
          <section aria-label="操作记录" aria-busy={loading} className={styles.results}>
            <div className={styles.resultCount} role="status">
              {drill && <span className={styles.drillLabel}>{drill.label} · 近 {drill.minutes === 15 ? '15 分钟' : '24 小时'}</span>}
              {view === 'business' && includeHistory && <span>含历史访问记录</span>}
              {textPending ? '正在更新筛选…' : loading || isDemo === null ? '正在读取记录…' : !loadError && `${page * PAGE_SIZE + logs.length}${hasNext ? '+' : ''} 条`}
            </div>
            <div className={styles.columnHeaders} aria-hidden="true"><span>操作内容</span><span>操作人</span><span>对象</span><span>时间</span><span>结果</span></div>
            {!loading && loadError && <div role="alert" className={styles.error}>{loadError}
              <button type="button" className={styles.control} onClick={() => void fetchLogs(0)}>重试读取</button>
            </div>}
            {!loading && !loadError && logs.length === 0 && <p className={styles.empty}>没有符合条件的日志</p>}
            {!loading && isDemo !== null && logs.map(log => <AuditLogRecord key={log.id}
              record={{ ...log, target_name:log.target_name || (log.action_type==='USER_OFFBOARDED_AND_RELEASED' ? userNames.get(log.target_id??'') : undefined), user_name: userNames.get(log.user_id) }} isDemo={isDemo} onPerson={showPerson} onObject={showObject}
              onLogin={loginActor(log.user_id) && !['tool','system'].includes(log.actor_kind ?? '') ? showLogin : undefined} />)}
            {(page > 0 || hasNext) && <footer className={styles.pagination}><span>第 {page + 1} 页</span>
              <button type="button" className={styles.control} disabled={page === 0 || loading || textPending} onClick={() => void fetchLogs(page - 1)}>上一页</button>
              <button type="button" className={styles.control} disabled={!hasNext || loading || textPending} onClick={() => void fetchLogs(page + 1)}>下一页</button>
            </footer>}
          </section>
        </>}
      </div>
    </div>
  </section>;
}
