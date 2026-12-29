'use client';

import { formDraft } from '@/src/lib/drafts/registry';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import * as React from 'react';
import { useLeaseExpiryAccess } from '@/src/components/lease/useLeaseExpiryAccess';
import Link from 'next/link';
import { WorkspaceShell } from '@/src/components/layout';
import { AppHeader, Button } from '@/src/components/ui';
import { reviewStatusLabels, type Candidate, type CandidatePage, type ReviewStatus, type SaveReview } from '@/src/lib/leaseExpiry/contracts';
import { expiryNeedsReview } from '@/src/lib/leaseExpiry/timeline';
import { LeaseReviewError, listLeaseReviews, saveLeaseReview } from '@/src/services/leaseExpiryApi';

const control = 'min-h-11 w-full rounded-[var(--cd-radius-md)] border border-[var(--cd-color-border-strong)] bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[var(--cd-color-brand)]';
const blankDraft = { status: 'pending' as ReviewStatus, notes: '', evidence_reference: '' };
function draftOf(item: Candidate) {
  return item.review ? { status: item.review.status, notes: item.review.notes, evidence_reference: item.review.evidence_reference } : blankDraft;
}
const reviewBase = (item: Candidate) => ({
  expected_revision: item.review?.revision ?? 0, source_fingerprint: item.source_fingerprint,
});
const candidateKey = (item: Candidate) => `${item.source_kind}:${item.source.id}`;
const sourceLabel = (item: Candidate) => item.source_kind === 'live' ? '日常填报' : '历史导入';
const value = (text: unknown) => text === null || text === undefined || text === '' ? '—' : String(text);

export function LeaseExpiryWorkspace() {
  const { permitted, session, status, readOnly, canEdit } = useLeaseExpiryAccess();
  return <WorkspaceShell className="h-[calc(100dvh-var(--simulation-height,0px))]" header={<AppHeader title="预计到期线索" homeHref="/lease-submission" homeLabel="返回租赁成交" />}>
    <div className="h-full overflow-y-auto overscroll-contain">
    {permitted && session ? <LeaseExpiryReviewPanel key={[session.user.id, session.role, readOnly, canEdit].join(':')}
      token={session.session.access_token} readOnly={!canEdit} /> :
      <div className="mx-auto max-w-3xl p-6 text-sm text-[var(--cd-color-text-secondary)]">
        <p className="text-base font-medium text-[var(--cd-color-text-primary)]">
          {status === 'loading' ? '正在校验账号…' : '当前账号无权查看到期线索。'}
        </p>
        <Link className="mt-4 inline-flex min-h-11 items-center text-[var(--cd-color-brand)] underline underline-offset-4" href="/">返回首页</Link>
      </div>}
    </div>
  </WorkspaceShell>;
}

// Exported for isolated synthetic browser/component verification; never bypasses API authorization.
export function LeaseExpiryReviewPanel({ token, readOnly = false }: { token: string; readOnly?: boolean }) {
  const canEdit = !readOnly;
  const [data, setData] = React.useState<CandidatePage | null>(null);
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState({ query: '', scope: 'window', page: 1 });
  const [selected, setSelected] = React.useState<Candidate | null>(null);
  const [draft, setDraft] = React.useState(blankDraft);
  const [editing, setEditing] = React.useState(false);
  const [base, setBase] = React.useState<ReturnType<typeof reviewBase>>();
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [blocked, setBlocked] = React.useState(false);
  const [conflict, setConflict] = React.useState(false);
  const [reload, setReload] = React.useState(0);
  const attempt = React.useRef<{ body: string; input: SaveReview } | null>(null);
  const mounted = React.useRef(true);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const accessEpoch = React.useRef(0);
  const dirty = selected !== null && JSON.stringify(draft) !== JSON.stringify(draftOf(selected));
  const latest = selected && data?.items.find(row => candidateKey(row) === candidateKey(selected));
  const stale = !!base && !!selected && (!latest || !latest.source_available ||
    base.source_fingerprint !== latest.source_fingerprint || base.expected_revision !== (latest.review?.revision ?? 0));
  const reviewValue = { ...draft, base };
  const protection = useFormDraft({
    form: formDraft('expiryReview', selected?.source_kind ?? 'none', selected?.source.id ?? 'none'),
    enabled: canEdit && !!selected?.source_available && !blocked && (editing || dirty), value: reviewValue, dirty,
    onRecover: restored => {
      if (!restored.base || !Object.hasOwn(reviewStatusLabels, restored.status)) throw new Error('请核对线索。');
      setBase({ expected_revision: restored.base.expected_revision, source_fingerprint: restored.base.source_fingerprint });
      setDraft({ status: restored.status, notes: restored.notes, evidence_reference: restored.evidence_reference });
      attempt.current = null;
    },
  });
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const fail = React.useCallback((reason: unknown) => {
    if (!mounted.current) return;
    setError(reason instanceof Error ? reason.message : '请求未完成，请重试');
    if (reason instanceof LeaseReviewError && [401, 403, 503].includes(reason.status)) {
      // Authorization loss clears data and invalidates any older in-flight save.
      if (reason.status !== 503) { accessEpoch.current++; setData(null); setSelected(null); setDraft(blankDraft); setBlocked(true); }
    }
    if (reason instanceof LeaseReviewError && reason.status === 409) { setConflict(true); setReload(n => n + 1); }
  }, []);
  const fetchList = React.useCallback((signal: AbortSignal) =>
    listLeaseReviews(token, filter.page, filter.query, filter.scope, signal), [token, filter]);
  const [listRequest, setListRequest] = React.useState({ fetchList, reload });
  if (listRequest.fetchList !== fetchList || listRequest.reload !== reload) {
    setListRequest({ fetchList, reload });
    setLoading(true);
    if (!conflict) setError('');
  }
  React.useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void listRequest.fetchList(controller.signal).then(result => {
      if (active) { setData(result); setBlocked(false); }
    }).catch(reason => { if (active) fail(reason); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [listRequest, fail]);
  React.useEffect(() => {
    // Recheck on return to the tab and every minute; never replaces an open draft.
    const refresh = () => { if (document.visibilityState === 'visible') setReload(n => n + 1); };
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);
  React.useEffect(() => {
    if (!dirty && !saving) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    // This workspace uses document navigation at entry and exit. Browser back,
    // reload and links therefore share the native leave warning without duplicate prompts.
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty, saving]);
  const canLeave = () => !saving && (!dirty || window.confirm('补充记录尚未保存，确定放弃当前输入吗？'));
  const choose = (item: Candidate) => {
    if (!canLeave()) return;
    panelRef.current?.parentElement?.scrollTo?.({ top: 0 });
    setEditing(false); setBase(reviewBase(item)); setSelected(item); setDraft(draftOf(item)); setConflict(false); setError(''); setNotice(''); attempt.current = null;
  };
  async function save() {
    if (!canEdit || !selected || !selected.source_available || saving || blocked || conflict || stale || protection.offered || protection.busy || !base) return;
    const body = { source_kind: selected.source_kind, source_id: selected.source.id, ...draft,
      expected_revision: base.expected_revision, source_fingerprint: base.source_fingerprint };
    const signature = JSON.stringify(body);
    if (attempt.current?.body !== signature) attempt.current = { body: signature, input: { ...body, request_id: crypto.randomUUID() } };
    const epoch = accessEpoch.current;
    setSaving(true); setError(''); setNotice('');
    try {
      const revision = await protection.prepare(reviewValue);
      if (!mounted.current || epoch !== accessEpoch.current) return;
      const review = await saveLeaseReview(token, attempt.current.input);
      if (!mounted.current || epoch !== accessEpoch.current) return;
      await protection.complete(revision);
      if (!mounted.current || epoch !== accessEpoch.current) return;
      setBase(reviewBase({ ...selected, review }));
      setSelected({ ...selected, review }); setDraft({ status: review.status, notes: review.notes, evidence_reference: review.evidence_reference });
      setData(previous => previous && { ...previous, items: previous.items.map(item => candidateKey(item) === candidateKey(selected) ? { ...item, review } : item) });
      setNotice('补充记录已保存。'); attempt.current = null;
    } catch (reason) { fail(reason); }
    finally { if (mounted.current) setSaving(false); }
  }
  const estimateAvailable = selected?.source_available && selected.proxy_start && selected.proxy_end;
  const reviewReasons = selected ? [
    !selected.source_available ? '原成交已删除，补充记录仅供查看' : !estimateAvailable && '成交期间或租期不满足估算条件',
    selected.review?.status === 'source_conflict' && (estimateAvailable ? '来源有差异，按录入值估算' : '来源有差异'),
    selected.review?.status === 'missing_info' && '资料不足',
    selected.has_later_name_match && '同名企业与楼宇有较晚成交，可能涉及续租或迁移',
    selected.review && selected.review.source_fingerprint !== selected.source_fingerprint && '成交资料已变更，请核对原有补充记录',
  ].filter(Boolean) : [];
  return <div ref={panelRef} className="mx-auto w-full max-w-7xl space-y-5 px-4 py-5 text-sm leading-6 sm:px-6">
    <Link href="/" className="inline-flex min-h-11 items-center text-[var(--cd-color-brand)] underline">返回首页</Link>
    <section className="sm:grid sm:grid-cols-[auto_1fr] sm:items-baseline sm:gap-x-4">
      <h2 className="text-lg font-semibold">未来 6 个月的预计到期线索</h2>
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-[var(--cd-color-brand)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]">口径说明</summary>
        <p>日常填报和历史导入均按成交期间加录入租期估算。仅纳入有日期或季度且租期为 1–120 个整月的成交，观察窗口截至结束日前一天。预计到期仅供跟进参考。</p>
      </details>
    </section>
    {error && <div role="alert" className="rounded-md border border-[var(--cd-color-border)] bg-white p-3"><p>{error}</p>{!blocked && <Button className="mt-2 min-h-11" onClick={() => setReload(n => n + 1)}>重试读取清单</Button>}</div>}
    {notice && <p role="status">{notice}</p>}
    {!blocked && <>
      <form onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault(); }} className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={event => {
        event.preventDefault(); if (!canLeave()) return; setSelected(null); setFilter({ ...filter, query: query.trim(), page: 1 });
      }}>
        <label className="min-w-0 flex-1">企业或楼宇<input className={control} value={query} maxLength={100} onChange={e => setQuery(e.target.value)} placeholder="输入名称筛选到期线索" /></label>
        <label className="sm:w-48">范围<select className={control} value={filter.scope} onChange={event => {
          if (!canLeave()) return; setSelected(null); setFilter({ query: query.trim(), page: 1, scope: event.target.value });
        }}><option value="window">未来 6 个月线索</option><option value="saved">全部已补充记录</option></select></label>
        <Button type="submit" className="min-h-11" disabled={saving}>筛选</Button>
      </form>
      <div aria-live="polite">{loading ? '正在读取…' : data ? `${data.total} 条 · 观察窗口 ${data.as_of} 至 ${data.window_end}` : '尚未取得清单'}</div>
      {data && !selected && <section aria-label="预计到期候选" className="divide-y divide-[var(--cd-color-border)] rounded-md border border-[var(--cd-color-border)] bg-white">
        {data.items.length === 0 && <p className="p-4">当前范围暂无匹配记录。</p>}
        {data.items.map(item => <button key={candidateKey(item)} type="button" disabled={saving || loading} onClick={() => choose(item)}
          className="block w-full space-y-1 p-4 text-left hover:bg-[var(--cd-color-surface-alt)] focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)] disabled:opacity-60">
          <span className="block break-words font-medium">{value(item.source.company)} · {value(item.source.building)}</span>
          <span className="block">{sourceLabel(item)} · {item.source_available ? `预计到期 ${value(item.proxy_start)} — ${value(item.proxy_end)}` : '原成交已删除 · 只读历史记录'}</span>
          {item.source_available && (expiryNeedsReview(item) || item.review?.status === 'missing_info') && <span className="block text-[var(--cd-color-text-secondary)]">待核对</span>}
        </button>)}
      </section>}
      {data && !selected && <nav aria-label="候选分页" className="flex items-center justify-between gap-3"><Button variant="secondary" className="min-h-11" disabled={loading || saving || filter.page <= 1} onClick={() => { if (canLeave()) { setSelected(null); setFilter({ ...filter, page: filter.page - 1 }); } }}>上一页</Button><span>第 {data.page} 页</span><Button variant="secondary" className="min-h-11" disabled={loading || saving || filter.page * data.page_size >= data.total} onClick={() => { if (canLeave()) { setSelected(null); setFilter({ ...filter, page: filter.page + 1 }); } }}>下一页</Button></nav>}
      {selected && <section aria-label="线索详情" className="space-y-4 rounded-md border border-[var(--cd-color-border)] bg-white p-4 sm:p-5">
        <Button variant="secondary" className="min-h-11" disabled={saving} onClick={() => {
          if (protection.cloud.identity) void protection.waitLocal().then(() => setSelected(null)).catch(() => setError('本机未能保存，请先导出草稿。'));
          else if (canLeave()) setSelected(null);
        }}>返回清单</Button>
        <h2 className="break-words text-lg font-semibold">{value(selected.source.company)} · 预计到期</h2>
        <div className="space-y-2">
          {estimateAvailable && <p>预计到期区间：{selected.proxy_start} — {selected.proxy_end}</p>}
          {reviewReasons.length > 0 && <p>{estimateAvailable && '待核对：'}{reviewReasons.join('；')}。</p>}
        </div>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[
            ['数据来源', sourceLabel(selected)],
            ['成交期间', `${value(selected.source.period_start)} — ${value(selected.source.period_end)}`],
            ['录入租期', `${value(selected.source.lease_term_months)} 个月${selected.source_kind === 'history' ? `；原文：${value(selected.source.source_lease_term_raw)}` : ''}`],
            ['期间依据', selected.source.period_source?.includes('inferred') ? '由资料日期推定' : '录入的成交期间'],
            ['原资料信息日期', value(selected.source.source_info_date)],
            ['楼宇关联范围', ({ exact: '精确关联', project: '项目级关联，不能确定楼座', reference: '参考关联', unmapped: '尚未关联' } as Record<string, string>)[selected.source.building_match_scope] ?? selected.source.building_match_scope],
            ['来源定位', selected.source_kind === 'live' ? '成交填报' : `${value(selected.source.source_file)} / ${value(selected.source.source_sheet)} / 第 ${value(selected.source.source_row)} 行`],
          ].map(([label, text]) => <div key={label} className="min-w-0"><dt className="text-[var(--cd-color-text-secondary)]">{label}</dt><dd className="break-words">{text}</dd></div>)}
        </dl>
        {readOnly ? <dl className="space-y-2 border-t border-[var(--cd-color-border)] pt-3">
          <div><dt>跟进顾问</dt><dd>{selected.assigned_name || (selected.review?.assigned_to ? '已分派' : '未分派')}</dd></div>
          <div><dt>核实状态</dt><dd>{selected.review ? reviewStatusLabels[selected.review.status] : '尚未核实'}</dd></div>
          {selected.review?.evidence_reference && <div><dt>依据定位</dt><dd className="break-words">{selected.review.evidence_reference}</dd></div>}
          {selected.review?.notes && <div><dt>补充备注</dt><dd className="whitespace-pre-wrap break-words">{selected.review.notes}</dd></div>}
        </dl> : <details key={candidateKey(selected)} onToggle={event => { if (event.currentTarget.open) setEditing(true); }} className="border-t border-[var(--cd-color-border)] pt-2">
          <summary className="min-h-11 cursor-pointer py-2 focus-visible:outline-2 focus-visible:outline-[var(--cd-color-brand)]">补充资料或标记问题（可选）</summary>
          <div className="space-y-4 pt-2">
        <FormDraftPanel draft={protection} />
        {stale && <div role="alert">原成交或跟进记录已更新。已保留你的备注，请核对最新记录后继续。
          {latest?.source_available && <>
            <p>最新备注：{latest.review?.notes || '无'} · 依据：{latest.review?.evidence_reference || '无'}</p>
            <Button variant="secondary" onClick={() => {
              setSelected(latest); setBase(reviewBase(latest)); setConflict(false); setError(''); attempt.current = null;
            }}>已核对，保留我的修改</Button>
          </>}
        </div>}
        {selected.review && <p>最近补充于 {new Date(selected.review.updated_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}（北京时间）</p>}
        <fieldset disabled={!canEdit || saving || protection.busy || !selected.source_available} className="space-y-4">
          <label className="block">资料标记<select className={control} value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as ReviewStatus })}>{Object.entries(reviewStatusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label className="block">依据定位<input className={control} value={draft.evidence_reference} maxLength={1000} placeholder="选填：已有资料位置或沟通记录" onChange={e => setDraft({ ...draft, evidence_reference: e.target.value })} /></label>
          <label className="block">补充备注<textarea className={`${control} min-h-32 resize-y`} value={draft.notes} maxLength={4000} placeholder="选填：跟进中发现的新情况、资料缺口或来源差异" onChange={e => setDraft({ ...draft, notes: e.target.value })} /></label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" className="min-h-11" loading={saving} loadingLabel="正在保存…" disabled={!canEdit || !selected.source_available || saving || conflict || stale || protection.offered || protection.busy || (draft.status !== 'pending' && !draft.notes.trim())} onClick={() => void save()}>保存补充记录</Button>
          {dirty && <span>尚未正式提交</span>}
          {conflict && <Button variant="secondary" className="min-h-11" onClick={() => { if (canLeave()) { setSelected(null); setConflict(false); setReload(n => n + 1); } }}>放弃当前输入并重新载入</Button>}
        </div>
          </div>
        </details>}
      </section>}
    </>}
  </div>;
}
