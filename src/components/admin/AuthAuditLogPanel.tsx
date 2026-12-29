'use client';

import { ChevronDown } from 'lucide-react';
import * as React from 'react';
import { supabase } from '@/src/services/supabaseClient';
import { accountId as uuid, type TimelineLink } from '@/src/lib/audit/correlation';
import { sanitizeAuditText } from '@/src/utils/auditSanitizer';
import { parseDeviceInfo } from '@/src/utils/deviceInfo';
import { MaskedText } from '@/src/components/demo';
import { beijingDayStart, formatBeijingTime } from '@/src/lib/time/beijingTime';
import { businessError } from '@/src/components/ui/businessError';
import styles from './AuditLogPage.module.css';

interface UserOption { id: string; name: string; auditIds: string[]; role?: string }
interface AuthAuditRow {
  id: string;
  created_at: string;
  user_id: string | null;
  user_email: string | null;
  action: string;
  result: string | null;
  ip_address: string | null;
  user_agent: string | null;
  metadata?: { context_source?: string };
}

const PAGE_SIZE = 50;
const shortTime = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;

function authActionLabel(action: string) {
  const normalized = action.toLowerCase();
  if (/login|sign_in|signed_in/.test(normalized)) return '登录';
  if (/logout|sign_out|signed_out/.test(normalized)) return '登出';
  if (normalized.includes('password')) return '密码变更';
  if (normalized.includes('refresh')) return '登录续期';
  if (normalized.includes('recover')) return '账号恢复';
  return '账号认证';
}

function Row({ row, isDemo, onPerson, onBusiness }: {
  row: AuthAuditRow; isDemo: boolean; onPerson?: (id: string) => void; onBusiness?: TimelineLink;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const device = parseDeviceInfo(row.user_agent);
  const failed = row.result === 'failed' || /fail|error/.test(row.action.toLowerCase());
  const actorId = row.user_id && uuid.test(row.user_id) ? row.user_id : null;
  const actor = sanitizeAuditText(row.user_email) || actorId || '未匹配用户';
  const deviceLabel = [device.osName, device.browserName].filter(Boolean).join(' · ') || '未知设备';
  return <article className={styles.record} data-attention={failed || undefined}>
    <div className={styles.recordGrid}>
      <div className={styles.recordAction}><button type="button" className={styles.summaryButton} onClick={() => setExpanded(value => !value)} aria-expanded={expanded}>
        {authActionLabel(row.action)}<ChevronDown size={17} aria-hidden="true" /></button>
        <div className={styles.recordTags}><span>服务端权威</span><span>认证服务</span></div></div>
      {actorId && onPerson ? <button type="button" className={styles.person}
        aria-label={isDemo ? '只看此人的操作' : `只看 ${actor} 的操作`} onClick={() => onPerson(actorId)}><MaskedText forceMask={isDemo}>{isDemo ? '登录人员' : actor}</MaskedText></button>
        : <span className={styles.person}><MaskedText forceMask={isDemo}>{isDemo ? '登录人员' : actor}</MaskedText></span>}
      <span className={styles.object}>{deviceLabel}</span>
      <time className={styles.recordTime} dateTime={row.created_at}>{formatBeijingTime(row.created_at, shortTime)}</time>
      <span className={styles.recordOutcome} data-attention={failed || undefined}>{failed ? '失败' : row.result === 'success' ? '成功' : '已记录'}</span>
    </div>
    {expanded && <div className={styles.recordDetail}>
      <dl className={styles.detailFields}>
        <div><dt>完整时间（北京）</dt><dd>{formatBeijingTime(row.created_at)}</dd></div>
        <div><dt>IP 地址</dt><dd>{isDemo ? '***' : sanitizeAuditText(row.ip_address) || '—'}</dd></div>
        <div><dt>设备</dt><dd>{device.deviceType}</dd></div>
        <div><dt>系统</dt><dd>{[device.osName, device.osVersion].filter(Boolean).join(' ') || '—'}</dd></div>
        <div><dt>浏览器</dt><dd>{[device.browserName, device.browserVersion].filter(Boolean).join(' ') || '—'}</dd></div>
      </dl>
      {!isDemo && actorId && onBusiness && <button type="button" className={styles.control}
        onClick={() => onBusiness(actorId, row.created_at)}>查看前后 30 分钟的业务操作</button>}
      {!isDemo && <details className={styles.raw}><summary>认证记录摘要</summary><pre>{JSON.stringify({
        id: sanitizeAuditText(row.id), action: authActionLabel(row.action), created_at: new Date(row.created_at).toISOString(),
        result: failed ? '失败' : row.result === 'success' ? '成功' : '已记录',
        source: row.metadata?.context_source === 'auth_audit' ? '认证服务直接记录' : '辅助设备信息可能来自会话上下文',
      }, null, 2)}</pre></details>}
    </div>}
  </article>;
}

export type AuthFilters = { filterUser: string; timeRange: string; excludeAdmins: boolean; authDrillFrom: string };

export function AuthAuditLogPanel({ userOptions, isDemo, refreshNonce = 0, initialUserId, failedLoginFrom = '',
  filters, onChange, onPerson, onBusiness, around = '', directoryReady = true }: {
  userOptions: UserOption[];
  isDemo: boolean;
  refreshNonce?: number;
  initialUserId?: string;
  failedLoginFrom?: string;
  filters?: AuthFilters;
  onChange?: (filters: AuthFilters) => void;
  onPerson?: (id: string) => void;
  onBusiness?: TimelineLink;
  around?: string;
  directoryReady?: boolean;
}) {
  const [rows, setRows] = React.useState<AuthAuditRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [page, setPage] = React.useState(0);
  const [hasNext, setHasNext] = React.useState(false);
  const [local, setLocal] = React.useState<AuthFilters>({
    filterUser: initialUserId && uuid.test(initialUserId) ? initialUserId : 'ALL', timeRange: initialUserId ? 'all' : 'week',
    excludeAdmins: false, authDrillFrom: failedLoginFrom,
  });
  const { filterUser, timeRange, excludeAdmins, authDrillFrom } = filters ?? local;
  const [anchor, setAnchor] = React.useState(around);
  const change = (patch: Partial<AuthFilters>) => {
    setAnchor('');
    (onChange ?? setLocal)({ ...(filters ?? local), ...patch });
  };
  const showFailures = !!authDrillFrom;
  const exclude = excludeAdmins && directoryReady && filterUser === 'ALL';
  const activeRequest = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async (nextPage: number) => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setError('');
    try {
      if (filterUser !== 'ALL' && !uuid.test(filterUser)) {
        throw new Error('无法匹配该登录账号，请重选人员或清除筛选。');
      }
      const now = new Date();
      const from = authDrillFrom || (timeRange === 'all' ? null : timeRange === 'today' || timeRange === 'month'
        ? beijingDayStart(now, timeRange)
        : new Date(now.getTime() - 7 * 86400000).toISOString());
      const { data, error } = await (anchor && uuid.test(filterUser) ? supabase.rpc('admin_auth_timeline', {
        p_user_id: filterUser, p_at: anchor, p_limit: PAGE_SIZE + 1, p_offset: nextPage * PAGE_SIZE,
      }) : supabase.rpc('admin_get_auth_audit_logs', {
        // Probe one extra row. The offset continues to count only displayed rows.
        p_limit: PAGE_SIZE + 1, p_offset: nextPage * PAGE_SIZE, p_from: from,
        p_user_id: filterUser === 'ALL' ? null : filterUser,
        p_action: showFailures ? 'audit_failed_login' : null,
        p_exclude_admins: exclude,
      })).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error || !Array.isArray(data)) throw error;
      setRows(data.slice(0, PAGE_SIZE));
      setHasNext(data.length > PAGE_SIZE);
      setPage(nextPage);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setRows([]);
        setPage(0);
        setHasNext(false);
        setError(businessError(cause, '登录记录暂时无法加载，请刷新后重试。'));
      }
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }, [filterUser, exclude, timeRange, showFailures, authDrillFrom, anchor]);

  React.useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load(0); });
    return () => { active = false; activeRequest.current?.abort(); };
  }, [load, refreshNonce]);

  const people = userOptions.filter(option => uuid.test(option.id));
  const hasFilters = showFailures || timeRange !== 'week' || filterUser !== 'ALL' || excludeAdmins;
  return <section aria-label="登录记录" className={styles.results} aria-busy={loading}>
    <div className={`${styles.fieldGrid} mt-3`}>
      <label>登录账号<select aria-label="按登录用户筛选" value={filterUser} onChange={event => change({ filterUser: event.target.value, excludeAdmins: false })}>
        <option value="ALL">全部人员</option>
        {filterUser !== 'ALL' && !people.some(option => option.id === filterUser) && <option value={filterUser}>已指定人员</option>}
        {people.map((option, index) => <option key={option.id} value={option.id}>{isDemo ? `人员 ${index + 1}` : option.name}</option>)}
      </select></label>
      <label>登录时间<select value={anchor ? 'linked' : showFailures ? 'failures' : timeRange} onChange={event => change({ timeRange: event.target.value, authDrillFrom: '' })}>
        {showFailures && <option value="failures">近 15 分钟（仅失败）</option>}
        {anchor && <option value="linked">业务操作前后 30 分钟</option>}
        <option value="today">今日</option><option value="week">近 7 天</option><option value="month">本月</option><option value="all">全部</option>
      </select></label>
      <button type="button" onClick={() => change({ excludeAdmins: !excludeAdmins })} disabled={filterUser !== 'ALL' || !directoryReady}
        aria-pressed={exclude} className={`${styles.control} self-end justify-self-start`}>排除管理员</button>
      {hasFilters && <button type="button" className={`${styles.control} self-end justify-self-start`}
        onClick={() => change({ filterUser: 'ALL', timeRange: 'week', excludeAdmins: false, authDrillFrom: '' })}>清除筛选</button>}
    </div>
    {anchor && <p className={styles.correlation}>同一账号 · {formatBeijingTime(anchor)} 前后 30 分钟，可能涉及多次登录。
      <button type="button" className={styles.control} onClick={() => change({ authDrillFrom: '', timeRange: 'all' })}>查看该账号全部登录</button></p>}
    <div className={styles.resultCount} role="status">{showFailures && <>
      <span className={styles.drillLabel}>近 15 分钟登录失败</span>
      <button type="button" className={styles.control} onClick={() => change({ authDrillFrom: '', timeRange: 'all' })}>查看全部登录记录</button>
    </>}{loading ? '正在读取登录记录…' : !error && `本页 ${rows.length} 条`}</div>
    <div className={styles.columnHeaders} aria-hidden="true"><span>登录事件</span><span>操作人</span><span>设备</span><span>时间</span><span>结果</span></div>
    {!loading && (error ? <div role="alert" className={styles.error}>{error}
      <button type="button" className={styles.control} onClick={() => void load(0)}>重试读取</button>
    </div> : rows.length === 0 ? <p className={styles.empty}>没有符合条件的登录记录</p>
      : rows.map(row => <Row key={row.id} row={row} isDemo={isDemo} onPerson={onPerson} onBusiness={onBusiness} />))}
    {(page > 0 || hasNext) && <footer className={styles.pagination}><span>第 {page + 1} 页</span>
      <button type="button" disabled={page === 0 || loading} onClick={() => void load(page - 1)} className={styles.control}>上一页</button>
      <button type="button" disabled={!hasNext || loading} onClick={() => void load(page + 1)} className={styles.control}>下一页</button>
    </footer>}
  </section>;
}
