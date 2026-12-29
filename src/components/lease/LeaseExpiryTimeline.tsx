'use client';

import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import * as React from 'react';
import { Download } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLeaseExpiryAccess } from './useLeaseExpiryAccess';
import { AppHeader, Button, LoadingState } from '@/src/components/ui';
import { reviewStatusLabels, type AssignExpiry, type ExpiryAssignee, type ExpiryPage, type ExpiryCandidate, type SourceKind } from '@/src/lib/leaseExpiry/contracts';
import { expiryBar, expiryLabel, expiryAxisMonths, expiryNeedsReview } from '@/src/lib/leaseExpiry/timeline';
import { assignLeaseExpiries, LeaseReviewError } from '@/src/services/leaseExpiryApi';
import { downloadLeaseExpiries, listLeaseExpiries } from '@/src/services/leaseExpiryTimelineApi';
import styles from './LeaseExpiryTimeline.module.css';

type TimelineProps = { initialAssignee?: string; source?: SourceKind };

export function LeaseExpiryTimeline({ initialAssignee = '', source = 'live' }: TimelineProps = {}) {
  const router = useRouter();
  const { permitted, readOnly, canEdit, session, status } = useLeaseExpiryAccess();
  React.useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
  }, [router, status]);

  if (status === 'loading') return <LoadingState label="正在校验账号" rows={0} />;
  if (status !== 'authenticated' || !session) return null;
  return <div className={styles.workspace}>
    <header className={styles.header}><AppHeader title={source === 'history' ? '历史租约到期' : '租约到期'} homeHref="/lease-submission" homeLabel="返回租赁成交" /></header>
    <main className={styles.main}>
      {!permitted ? <p role="alert" className={styles.error}>当前账号无法查看租约到期记录，请核对权限。</p>
        : <LeaseExpiryTimelinePanel key={[session.user.id, session.role, readOnly, source, initialAssignee].join(':')}
            source={source} token={session.session.access_token} initialAssignee={initialAssignee}
            readOnly={readOnly} canEdit={canEdit} />}
    </main>
  </div>;
}

function leadKey(item: ExpiryCandidate) {
  return `${item.source_kind}:${item.source.id}`;
}

function assignmentRef(item: ExpiryCandidate) {
  return { source_kind: item.source_kind, source_id: item.source.id, expected_revision: item.review?.revision ?? 0,
    source_fingerprint: item.source_fingerprint };
}
function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof LeaseReviewError ? reason.message : fallback;
}

export function LeaseExpiryTimelinePanel({ token, initialAssignee = '', source = 'live', readOnly = false, canEdit = true }: TimelineProps & {
  token: string; readOnly?: boolean; canEdit?: boolean;
}) {
  const [page, setPage] = React.useState(1);
  const [assignedTo, setAssignedTo] = React.useState(initialAssignee);
  const [data, setData] = React.useState<{ assignedTo: string; result: ExpiryPage } | null>(null);
  const [settled, setSettled] = React.useState<{ assignedTo: string; page: number; reload: number; error: string }>();
  const [reload, setReload] = React.useState(0);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [openRow, setOpenRow] = React.useState('');
  const [editing, setEditing] = React.useState(false);
  useDraftEntry('expiryAssign', target => {
    const position = Number(target.parts[2]);
    if (target.parts[0] !== source || (initialAssignee || 'all') !== target.parts[1] ||
      !Number.isSafeInteger(position) || position < 1 || position > 10000) return false;
    setPage(position);
    setEditing(true);
    return true;
  });
  const [batchOwner, setBatchOwner] = React.useState('choose');
  const [rowOwner, setRowOwner] = React.useState('choose');
  const [bases, setBases] = React.useState<Record<string, ReturnType<typeof assignmentRef>>>({});
  const [working, setWorking] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [actionError, setActionError] = React.useState('');
  const receipt = React.useRef<{ signature: string; input: AssignExpiry } | null>(null);

  const readPage = React.useEffectEvent((signal: AbortSignal) =>
    listLeaseExpiries(token, page, signal, assignedTo, source));
  React.useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void readPage(controller.signal).then(result => {
      if (!active) return;
      const last = Math.max(1, Math.ceil(result.total / result.page_size));
      if (page > last) { setPage(last); return; }
      setData({ assignedTo, result });
      setSettled({ assignedTo, page, reload, error: '' });
    }).catch(reason => {
      if (!active) return;
      setData(null);
      setSettled({ assignedTo, page, reload, error: errorMessage(reason, '到期记录读取失败，请检查网络后重试') });
    });
    return () => { active = false; controller.abort(); };
  }, [assignedTo, page, reload, source]);
  React.useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') setReload(value => value + 1); };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);

  const loading = settled?.assignedTo !== assignedTo || settled?.page !== page || settled?.reload !== reload;
  const error = loading ? '' : settled?.error;
  const visible = data?.assignedTo === assignedTo && data.result.page === page ? data.result : null;
  const canAssign = !readOnly && canEdit && visible?.can_assign === true;
  const assignees = data?.result.assignees ?? [];
  const checked = visible?.items.filter(item => item.source_available && selected.includes(leadKey(item))) ?? [];

  const assignmentValue = { selected, openRow, batchOwner, rowOwner, bases };
  const protection = useFormDraft({
    form: formDraft('expiryAssign', source, assignedTo || 'all', page),
    enabled: canAssign && editing,
    value: assignmentValue, dirty: !!(selected.length || openRow),
    onRecover: value => {
      setSelected(value.selected); setOpenRow(value.openRow); setBatchOwner(value.batchOwner); setRowOwner(value.rowOwner);
      setBases(value.bases ?? {}); receipt.current = null;
    },
  });
  const changed = [...new Set([...selected, ...(openRow ? [openRow] : [])])].filter(key => {
    const row = visible?.items.find(item => leadKey(item) === key);
    return !row?.source_available || !bases[key] || bases[key].expected_revision !== (row.review?.revision ?? 0)
      || bases[key].source_fingerprint !== row.source_fingerprint;
  });
  const disabled = working || protection.busy || protection.offered || !!changed.length;
  function remember(item: ExpiryCandidate) {
    setEditing(true);
    setBases(old => selected.includes(leadKey(item)) || openRow === leadKey(item) ? old : { ...old, [leadKey(item)]: assignmentRef(item) });
  }
  function changePage(nextPage: number) {
    setEditing(false); setBases({}); setBatchOwner('choose'); setRowOwner('choose');
    setSelected([]);
    setOpenRow('');
    setPage(nextPage);
  }

  async function assign(items: ExpiryCandidate[], assignee: string) {
    if (disabled || !canAssign || !items.length) return;
    const references = items.map(assignmentRef);
    const signature = JSON.stringify([assignee, references]);
    const input: AssignExpiry = receipt.current?.signature === signature ? receipt.current.input : {
      action: 'assign', assigned_to: assignee || null,
      items: references.map(item => ({ ...item, request_id: crypto.randomUUID() })),
    };
    receipt.current = { signature, input };
    setWorking(true);
    setActionError('');
    setNotice('');
    try {
      const revision = await protection.prepare(assignmentValue);
      await assignLeaseExpiries(token, input);
      const submitted = new Set(items.map(leadKey));
      const remaining = selected.filter(key => !submitted.has(key));
      const row = submitted.has(openRow) ? '' : openRow;
      if (!remaining.length && !row) {
        await protection.complete(revision);
        setEditing(false);
      }
      setBases(Object.fromEntries(Object.entries(bases).filter(([key]) => remaining.includes(key) || row === key)));
      if (!remaining.length) setBatchOwner('choose');
      if (!row) setRowOwner('choose');
      receipt.current = null;
      setSelected(remaining);
      setOpenRow(row);
      setNotice(assignee ? `已分派 ${items.length} 条线索` : `已清除 ${items.length} 条线索的分派`);
      setReload(value => value + 1);
    } catch (reason) {
      setActionError(errorMessage(reason, '分派未确认，请重试'));
      if (reason instanceof LeaseReviewError && [403, 404, 409].includes(reason.status)) setReload(value => value + 1);
    } finally {
      setWorking(false);
    }
  }

  async function exportLeads() {
    if (readOnly || !visible) return;
    setExporting(true);
    setActionError('');
    try {
      await downloadLeaseExpiries(token, assignedTo, visible.as_of, source);
    } catch (reason) {
      setActionError(errorMessage(reason, '导出失败，请重试'));
    } finally {
      setExporting(false);
    }
  }

  return <>
    <div className={styles.heading}>
      <h2>未来六个月的预计到期企业</h2>
      {visible && <span>{visible.as_of} — {visible.window_end}</span>}
    </div>
    <div className={styles.toolbar}>
      <label className={styles.filter}>
        <span>跟进顾问</span>
        <select value={assignedTo} onChange={event => {
          setAssignedTo(event.target.value);
          changePage(1);
          setNotice('');
          setActionError('');
        }} disabled={working}>
          <option value="">全部顾问</option>
          <option value="unassigned">未分派</option>
          {assignedTo && assignedTo !== 'unassigned' && !assignees.some(person => person.id === assignedTo) &&
            <option value={assignedTo}>指定顾问</option>}
          {assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </label>
      <Button variant="secondary" className={styles.export} disabled={readOnly || !visible?.total || working}
        title={readOnly ? '模拟期间不能导出或分派线索' : undefined}
        loading={exporting} loadingLabel="正在导出" onClick={exportLeads}>
        <Download size={16} aria-hidden="true" />{readOnly ? '模拟期间不可导出' : '导出到期线索清单 Excel'}
      </Button>
    </div>
    {canAssign && !editing && <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>继续分派草稿</Button>}
    {canAssign && <FormDraftPanel draft={protection} />}
    {canAssign && !!changed.length && <div role="alert">{changed.length} 条线索已更新或不在当前清单，请重新选择。
      <Button variant="secondary" onClick={() => {
        setSelected(ids => ids.filter(key => !changed.includes(key))); if (changed.includes(openRow)) setOpenRow('');
      }}>移除已变更线索</Button>
    </div>}
    {canAssign && checked.length > 0 && <div className={styles.batch}>
      <span>已选 {checked.length} 条线索</span>
      <AssignmentForm assignees={assignees} requiresHistory={checked.some(item => item.source_kind === 'history')}
        busy={disabled} value={batchOwner} setValue={setBatchOwner} label="批量跟进顾问" onSave={assignee => assign(checked, assignee)} />
    </div>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {actionError && <p className={styles.notice} role="alert">{actionError}</p>}
    {loading && !visible && <LoadingState label="正在读取到期记录" rows={4} />}
    {error && <div role="alert" className={styles.error}><p>{error}</p><Button variant="secondary" onClick={() => setReload(value => value + 1)}>重新读取</Button></div>}
    {visible && <>
      {visible.items.length === 0 ? <p className={styles.empty}>{assignedTo ? '没有符合当前顾问条件的线索。' : '未来六个月暂无可估算的到期记录。'}</p> :
        <div className={styles.timeline} role="table" aria-label="企业预计到期时间图">
          <div className={styles.tableHead} role="row">
            <span role="columnheader">企业与原成交信息</span>
            <div className={styles.months} role="columnheader" aria-label="预计到期时间">
              {expiryAxisMonths(visible.as_of, visible.window_end).map(month => <span key={month.key} style={{ left: `${month.left}%` }}>{month.label}</span>)}
            </div>
            <span role="columnheader">跟进顾问</span>
          </div>
          {visible.items.map(item => {
            const key = leadKey(item);
            const bar = item.source_available ? expiryBar(item.proxy_start, item.proxy_end, visible.as_of, visible.window_end) : null;
            const selectable = canAssign && item.source_available;
            const company = item.source.company || item.source.building || '到期线索';
            return <div className={styles.row} role="row" key={key}>
              <LeaseDetails item={item} selection={selectable ? <label className={styles.selection}>
                <input type="checkbox" aria-label={`选择${company}`} checked={selected.includes(key)} disabled={working}
                  onChange={event => { if (event.target.checked) remember(item);
                    setSelected(event.target.checked ? [...selected, key] : selected.filter(id => id !== key)); }} />
              </label> : undefined} />
              <div className={styles.plot} role="cell">
                {bar && <span aria-hidden="true" className={`${styles.bar} ${bar.point ? styles.point : ''} ${bar.after ? styles.continued : ''}`} style={{ left: `${bar.left}%`, width: bar.point ? '7px' : `${bar.width}%` }} />}
                <span className={styles.date}><span className={styles.mobileDateLabel}>预计到期 </span>{item.source_available ? expiryLabel(item.proxy_start, item.proxy_end) : '原成交已不可用'}{expiryNeedsReview(item) ? ' · 待核对' : ''}</span>
              </div>
              <div className={styles.owner} role="cell">
                <span className={styles.mobileDateLabel}>跟进顾问</span>
                <strong>{item.assigned_name || (item.review?.assigned_to ? '已分派' : '未分派')}</strong>
                {selectable && openRow !== key && <Button variant="ghost" size="sm" disabled={working}
                  aria-label={`分派${company}`} onClick={() => { remember(item); setRowOwner('choose'); setOpenRow(key); }}>{item.review?.assigned_to ? '改派' : '分派'}</Button>}
                {selectable && openRow === key && <AssignmentForm assignees={assignees} requiresHistory={item.source_kind === 'history'}
                  current={item.review?.assigned_to ?? ''} busy={disabled} value={rowOwner} setValue={setRowOwner} label={`${company}的跟进顾问`}
                  onSave={assignee => assign([item], assignee)} onCancel={() => setOpenRow('')} />}
              </div>
            </div>;
          })}
        </div>}
      <div className={styles.footer}>
        <p>共 {visible.total} 条成交记录</p>
        {visible.total > visible.page_size && <nav aria-label="到期记录分页">
          <Button variant="secondary" disabled={working || page <= 1} onClick={() => changePage(page - 1)}>上一页</Button>
          <span>{page} / {Math.ceil(visible.total / visible.page_size)}</span>
          <Button variant="secondary" disabled={working || page * visible.page_size >= visible.total} onClick={() => changePage(page + 1)}>下一页</Button>
        </nav>}
      </div>
    </>}
    <p className={styles.note}>观察窗口不含结束日。到期区间按原成交期间和录入租期估算。</p>
  </>;
}

function AssignmentForm({ value, setValue, assignees, requiresHistory, current, busy, label, onSave, onCancel }: {
  value: string; setValue: (value: string) => void; assignees: ExpiryAssignee[]; requiresHistory: boolean; current?: string; busy: boolean; label: string;
  onSave: (assignee: string) => Promise<void>; onCancel?: () => void;
}) {
  const eligible = assignees.filter(person => !requiresHistory || person.canReadHistory);
  const allowed = value === '' || eligible.some(person => person.id === value);
  return <form className={styles.assignment} onSubmit={event => { event.preventDefault(); if (allowed) void onSave(value); }}>
    <select aria-label={label} value={allowed ? value : 'choose'} onChange={event => setValue(event.target.value)} disabled={busy}>
      <option value="choose" disabled>选择顾问</option>
      {current !== '' && <option value="">清除分派</option>}
      {eligible.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
    </select>
    <Button size="sm" type="submit" disabled={!allowed || value === current || busy}>确认分派</Button>
    {onCancel && <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>取消</Button>}
  </form>;
}

function LeaseDetails({ item, selection }: { item: ExpiryCandidate; selection?: React.ReactNode }) {
  const details = item.details;
  const recorded = details?.industry?.trim();
  const period = item.source.period_start && item.source.period_end ? expiryLabel(item.source.period_start, item.source.period_end) : '—';
  const area = details?.area_sqm;
  return <div className={styles.identity} role="cell">
    <div className={styles.dealName}>{selection}<div className={styles.company}>
      <strong>{item.source.company || '—'}</strong><span>{item.source.building || '—'}</span>
    </div></div>
    <dl className={styles.facts}>
      <div><dt>{item.source.period_source?.includes('inferred') ? '成交期间（推定）' : '成交时间'}</dt><dd>{period}</dd></div>
      <div><dt>租期</dt><dd>{item.source.lease_term_months ? `${item.source.lease_term_months} 个月` : '—'}</dd></div>
      <div><dt>面积</dt><dd>{typeof area === 'number' && Number.isFinite(area) && area > 0 ? `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(area)} ㎡` : '—'}</dd></div>
    </dl>
    <div className={styles.context}>
      <div><span className={styles.label}>行业</span><span>{recorded ? `${recorded}${details?.sub_industry?.trim() && details.sub_industry.trim() !== recorded ? ` / ${details.sub_industry.trim()}` : ''}` : '—'}</span></div>
      {item.review && <div><span className={styles.label}>核实状态</span><span>{reviewStatusLabels[item.review.status]}</span></div>}
      <div><span className={styles.label}>子市场</span><span>{details?.sub_market?.trim() || '—'}</span></div>
    </div>
    {(item.review?.notes || item.review?.evidence_reference) && <details>
      <summary className="cursor-pointer text-[var(--cd-color-brand)]">查看核实记录</summary>
      {item.review.notes && <p className="mt-2 whitespace-pre-wrap">备注　{item.review.notes}</p>}
      {item.review.evidence_reference && <p className="mt-2 whitespace-pre-wrap">依据　{item.review.evidence_reference}</p>}
    </details>}
  </div>;
}
