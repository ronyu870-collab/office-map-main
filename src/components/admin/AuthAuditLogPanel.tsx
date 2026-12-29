'use client';

import { ChevronDown } from 'lucide-react';
import * as React from 'react';
import { supabase } from '@/src/services/supabaseClient';
import { accountId as uuid, type TimelineLink } from '@/src/lib/audit/correlation';
import { sanitizeAuditText } from '@/src/utils/auditSanitizer';
import { parseDeviceInfo } from '@/src/utils/deviceInfo';
import { MaskedText } from '@/src/components/demo';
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
const shortTime = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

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
      <time className={styles.recordTime} dateTime={row.created_at}>{shortTime.format(new Date(row.created_at))}</time>
      <span className={styles.recordOutcome} data-attention={failed || undefined}>{failed ? '失败' : row.result === 'success' ? '成功' : '已记录'}</span>
    </div>
    {expanded && <div className={styles.recordDetail}>
      <dl className={styles.detailFields}>
        <div><dt>完整时间</dt><dd>{new Date(row.created_at).toLocaleString('zh-CN', { hour12: false })}</dd></div>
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

export function AuthAuditLogPanel({ userOptions, isDemo, refreshNonce = 0, initialUserId, failedLoginFrom = '', onPerson, onBusiness, around = '' }: {
  userOptions: UserOption[];
  isDemo: boolean;
  refreshNonce?: number;
  initialUserId?: string;
  failedLoginFrom?: string;
  onPerson?: (id: string) => void;
  onBusiness?: TimelineLink;
  around?: string;
}) {
  const [rows, setRows] = React.useState<AuthAuditRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');
  const [page, setPage] = React.useState(0);
  const [anchor, setAnchor] = React.useState(around);
  const [filterUser, setFilterUser] = React.useState(initialUserId && uuid.test(initialUserId) ? initialUserId : 'ALL');
  const [excludeAdmins, setExcludeAdmins] = React.useState(false);
  const [showFailures, setShowFailures] = React.useState(Boolean(failedLoginFrom));
  const [timeRange, setTimeRange] = React.useState(initialUserId ? 'all' : 'week');
  const activeRequest = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async (nextPage: number) => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    setError('');
    try {
      const now = new Date();
      const from = showFailures ? failedLoginFrom : timeRange === 'all' ? null : timeRange === 'today'
        ? new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
        : timeRange === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
          : new Date(now.getTime() - 7 * 86400000).toISOString();
      const { data, error } = await (anchor && uuid.test(filterUser) ? supabase.rpc('admin_auth_timeline', {
        p_user_id: filterUser, p_at: anchor, p_limit: PAGE_SIZE, p_offset: nextPage * PAGE_SIZE,
      }) : supabase.rpc('admin_get_auth_audit_logs', {
        p_limit: PAGE_SIZE, p_offset: nextPage * PAGE_SIZE, p_from: from,
        p_user_id: filterUser === 'ALL' ? null : filterUser,
        p_action: showFailures ? 'audit_failed_login' : null,
        p_exclude_admins: excludeAdmins && filterUser === 'ALL',
      })).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error) throw error;
      setRows((data || []) as AuthAuditRow[]);
      setPage(nextPage);
    } catch {
      if (!controller.signal.aborted) {
        setRows([]);
        setError('登录记录暂时无法加载，请刷新后重试。');
      }
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }, [filterUser, excludeAdmins, timeRange, showFailures, failedLoginFrom, anchor]);

  React.useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load(0); });
    return () => { active = false; activeRequest.current?.abort(); };
  }, [load, refreshNonce]);

  const people = userOptions.filter(option => uuid.test(option.id));
  return <section aria-label="登录记录" className={styles.results} aria-busy={loading}>
    <div className={`${styles.fieldGrid} mt-3`}>
      <label>登录账号<select aria-label="按登录用户筛选" value={filterUser} onChange={event => { setAnchor(''); setFilterUser(event.target.value); }}>
        <option value="ALL">全部人员</option>
        {filterUser !== 'ALL' && !people.some(option => option.id === filterUser) && <option value={filterUser}>已指定人员</option>}
        {people.map((option, index) => <option key={option.id} value={option.id}>{isDemo ? `人员 ${index + 1}` : option.name}</option>)}
      </select></label>
      <label>登录时间<select value={anchor ? 'linked' : timeRange} onChange={event => { setAnchor(''); setTimeRange(event.target.value); setShowFailures(false); }}>
        {anchor && <option value="linked">业务操作前后 30 分钟</option>}
        <option value="today">今日</option><option value="week">近 7 天</option><option value="month">本月</option><option value="all">全部</option>
      </select></label>
      <button type="button" onClick={() => setExcludeAdmins(value => !value)} disabled={filterUser !== 'ALL'}
        aria-pressed={excludeAdmins && filterUser === 'ALL'} className={`${styles.control} self-end justify-self-start`}>排除管理员</button>
    </div>
    {anchor && <p className={styles.correlation}>同一账号 · {new Date(anchor).toLocaleString('zh-CN', { hour12: false })} 前后 30 分钟，可能涉及多次登录。
      <button type="button" className={styles.control} onClick={() => setAnchor('')}>查看该账号全部登录</button></p>}
    <div className={styles.resultCount} role="status">{showFailures ? <>
      <span className={styles.drillLabel}>近 15 分钟登录失败</span>
      <button type="button" className={styles.control} onClick={() => setShowFailures(false)}>查看全部登录记录</button>
    </> : loading ? '正在读取登录记录…' : `本页 ${rows.length} 条`}</div>
    <div className={styles.columnHeaders} aria-hidden="true"><span>登录事件</span><span>操作人</span><span>设备</span><span>时间</span><span>结果</span></div>
    {!loading && (error ? <p role="alert" className={styles.error}>{error}</p> : rows.length === 0 ? <p className={styles.empty}>没有符合条件的登录记录</p>
      : rows.map(row => <Row key={row.id} row={row} isDemo={isDemo} onPerson={onPerson} onBusiness={onBusiness} />))}
    {(page > 0 || rows.length >= PAGE_SIZE) && <footer className={styles.pagination}><span>第 {page + 1} 页</span>
      <button type="button" disabled={page === 0 || loading} onClick={() => void load(page - 1)} className={styles.control}>上一页</button>
      <button type="button" disabled={rows.length < PAGE_SIZE || loading} onClick={() => void load(page + 1)} className={styles.control}>下一页</button>
    </footer>}
  </section>;
}
