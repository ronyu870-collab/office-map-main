'use client';

import * as React from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, FileDown, FileUp, FolderClock, PencilLine, RotateCcw } from 'lucide-react';
import { supabase } from '@/src/services/supabaseClient';
import { authorizeCriticalExport } from '@/src/utils/criticalExport';
import { quarterlyPresentation } from '../quarterlyPresentation';
import {
  categories,
  comparisonPeriods,
  editableFields,
  effectiveArea,
  original,
  fields,
  labels,
  missing,
  prev,
  periodName,
  changes,
  paste,
  validate,
  version,
  type Building,
  type Drafts,
  type EditableField,
  type Grade,
  type Period,
} from './model';
import { Comparison, comparisonLabels, type Comparisons } from './Comparison';
import { draftQueue, reconcile, type CloudSnapshot, type CloudState } from './cloud';
import { ProgressView, type Progress } from './Progress';
import s from './backfill.module.css';

type Props = { active: Period; grade?: Grade; account?: string; onReturn?: () => void; onSubmitted?: () => void };
type HistoryEntry = {
  time: string;
  name: string;
  manager: boolean;
  reason: string | null;
  before: Building['values'] & { total?: number | null };
  patch: Partial<Record<EditableField, number>>;
};
type Snapshot = CloudSnapshot & { progress?: Progress; actor: string; rows: Building[]; history?: HistoryEntry[]; comparisons?: Record<string, Comparisons> };
type Attempt = { revision?: number; key: string; rows: ReturnType<typeof changes>; reason: string };

// Keep the current-quarter workspace mounted, including its draft stores,
// toolbar state and scroll position. Fetch history only on explicit entry.
export function PreviousQuarterButton({ active, grade, account, onSubmitted }: Props) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button
        type="button"
        className={
          s.shortcut +
          ' inline-flex min-h-9 shrink-0 items-center gap-1 rounded px-1 text-[13px] text-zinc-600 hover:bg-zinc-50 sm:px-2'
        }
        aria-label="上季补录"
        title="上季补录"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        <FolderClock size={14} className="hidden sm:block" aria-hidden="true" />
        <span>
          <span className={s.last}>上季</span>补录
        </span>
      </button>
      <dialog className={s.dialog} ref={ref} aria-label="上季补录" onClose={() => setOpen(false)}>
        {open && (
          <Backfill
            active={active}
            grade={grade}
            account={account}
            onReturn={() => ref.current?.close()}
            onSubmitted={onSubmitted}
          />
        )}
      </dialog>
    </>
  );
}

export function Backfill({ active, grade, account, onReturn, onSubmitted }: Props) {
  const admin = !onReturn;
  const [period, setPeriod] = React.useState(() => prev(active));
  const name = periodName(period);
  const [retry, setRetry] = React.useState(0);
  const [snapshot, setSnapshot] = React.useState<Snapshot>();
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [storageError, setStorageError] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [drafts, setDrafts] = React.useState<Drafts>({});
  const [attempt, setAttempt] = React.useState<Attempt>();
  const [review, setReview] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [edit, setEdit] = React.useState<string[]>([]);
  const [category, setCategory] = React.useState<Grade>(grade ?? 'GradeA');
  const cloud = React.useRef<ReturnType<typeof draftQueue> | undefined>(undefined);
  const [sync, setSync] = React.useState<CloudState>('local');
  const [progress, setProgress] = React.useState(false);
  const [records, setRecords] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);
  const periods = React.useMemo(() => comparisonPeriods(period), [period]);
  const expanded = showHistory && !review;
  const historyWidth = expanded ? periods.length * comparisonLabels.length : 0;
  const scroll = React.useRef<HTMLDivElement>(null);
  const [market, setMarket] = React.useState('');
  const [owner, setOwner] = React.useState('');
  const [filter, setFilter] = React.useState('');
  const [status, setStatus] = React.useState('missing');
  const file = React.useRef<HTMLInputElement>(null);
  const panel = React.useRef<HTMLElement>(null);
  const inFlight = React.useRef(false);
  const justSubmitted = React.useRef(false);
  const categoryRef = React.useRef(category);
  categoryRef.current = category;
  const args = { p_year: period.year, p_quarter: period.quarter, p_admin: admin };
  const storagePrefix = ['quarter-backfill', admin ? 'admin' : 'self', name, ''].join(':');
  const storageKey = snapshot && storagePrefix + snapshot.actor;
  const locked = busy || !!attempt || sync === 'conflict';
  const invalidate = () => {
    setSnapshot(undefined);
    setRetry((x) => x + 1);
  };
  React.useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const { data, error } = await supabase
        .rpc('read_quarterly_backfill_v1', {
          p_year: period.year,
          p_quarter: period.quarter,
          p_admin: admin,
        })
        .abortSignal(signal);
      if (signal.aborted) return;
      if (error || !data?.actor || !Array.isArray(data.rows) || (account && data.actor !== account)) throw Error();
      const key = storagePrefix + data.actor;
      const remote = (data.drafts ?? {}) as Drafts;
      const enabled = Number.isInteger(data.revision);
      let stored: { drafts?: Drafts; attempt?: Attempt; revision?: number; conflict?: boolean } = {};
      setAttempt(undefined);
      setReview(false);
      setSync(enabled ? 'saved' : 'local');
      try {
        stored = JSON.parse(sessionStorage.getItem(key) || '{}') || {};
      } catch {
        setStorageError(true);
      }
      const local = stored.drafts;
      const { valid, stale } = reconcile(data.rows, local ?? remote);
      const pending = stored.attempt;
      const retrying = pending && !stale && pending.rows.every((x) => valid[x.id]);
      if (retrying) {
        setAttempt(pending);
        setReason(pending.reason);
        setReview(true);
      }
      if (enabled) {
        const queue = draftQueue({
          p_year: period.year, p_quarter: period.quarter, p_admin: admin, p_actor: data.actor,
        }, data.revision, (state, rev) => {
          if (signal.aborted) return;
          setSync(state);
          if (state === 'saved') {
            try { sessionStorage.removeItem(key); } catch { setStorageError(true); }
          } else if (state === 'conflict' || state === 'saving') {
            try {
              const current = JSON.parse(sessionStorage.getItem(key) || '{}') || {};
              if (state === 'conflict') {
                sessionStorage.setItem(key, JSON.stringify({ ...current, conflict: true }));
              } else if (current.drafts !== undefined && !current.conflict && current.revision !== rev) {
                sessionStorage.setItem(key, JSON.stringify({ ...current, revision: rev }));
              }
            } catch { setStorageError(true); }
          }
        });
        cloud.current = queue;
        if (!retrying && (local || stale)) {
          const changedElsewhere = !!local && (!!stored.conflict || (stored.revision ?? 0) !== data.revision);
          // A response may have been lost after a successful save or submit.
          const keys = Array.from(new Set([...Object.keys(valid), ...Object.keys(remote), 'version', 'patch', ...editableFields]));
          const same = JSON.stringify(valid, keys) === JSON.stringify(remote, keys);
          if (same) {
            try { sessionStorage.removeItem(key); } catch { setStorageError(true); }
          } else {
            if (changedElsewhere) {
              try {
                sessionStorage.setItem(key, JSON.stringify({ drafts: valid, revision: stored.revision, conflict: true }));
              } catch { setStorageError(true); }
            }
            queue.queue(valid, changedElsewhere);
          }
        }
      }
      if (stale) setMessage('楼宇或分配已更新，已保留仍可填写的草稿，请重新核对。');
      if (admin && Object.keys(valid).length) {
        setEdit(Object.keys(valid));
        setStatus('all');
      } else if (justSubmitted.current) {
        justSubmitted.current = false;
        const scoped = (data.rows as Building[]).filter((b) => admin || b.category === categoryRef.current);
        if (scoped.length > 0 && !scoped.some(missing)) {
          setStatus((current) => (current === 'missing' ? 'done' : current));
        }
      }
      setDrafts(valid);
      setSnapshot(data);
      setError('');
    }
    load().catch(() => {
      if (!signal.aborted) setError('补录清单读取失败，请检查当前季度和填报权限后重试。');
    });
    const restore = () => void cloud.current?.flush();
    const leaving = (e: BeforeUnloadEvent) => {
      if (cloud.current?.dirty() || inFlight.current) e.preventDefault();
    };
    window.addEventListener('online', restore);
    window.addEventListener('beforeunload', leaving);
    document.addEventListener('visibilitychange', restore);
    return () => {
      controller.abort();
      window.removeEventListener('online', restore);
      window.removeEventListener('beforeunload', leaving);
      document.removeEventListener('visibilitychange', restore);
      const queue = cloud.current;
      cloud.current = undefined;
      if (queue) void queue.flush().finally(() => queue.stop());
    };
  }, [period.year, period.quarter, admin, account, retry, storagePrefix]);

  React.useEffect(() => {
    function cancel(e: Event) {
      if (inFlight.current || cloud.current?.dirty() || (storageError && Object.keys(drafts).length)) e.preventDefault();
    }
    const dialog = panel.current?.closest('dialog');
    dialog?.addEventListener('cancel', cancel);
    return () => dialog?.removeEventListener('cancel', cancel);
  }, [drafts, storageError, snapshot]);

  function persist(next: Drafts, pending?: Attempt, changed = true) {
    setDrafts(next);
    setAttempt(pending);
    if (!storageKey) return;
    if (changed && !pending) cloud.current?.queue(next);
    try {
      if (Object.keys(next).length || (changed && cloud.current)) {
        const conflicted = cloud.current?.conflicted();
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({
            drafts: next,
            attempt: pending,
            revision: conflicted ? undefined : cloud.current?.revision(),
            conflict: conflicted || undefined,
          }),
        );
      }
      else sessionStorage.removeItem(storageKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  function reset(id: string) {
    const next = { ...drafts };
    delete next[id];
    persist(next);
    setEdit(edit.filter((x) => x !== id));
    setMessage('');
  }
  function update(b: Building, k: EditableField, v: string) {
    const prior = original(b, k);
    if (locked || ((k === 'total' || prior != null) && !(admin && edit.includes(b.id)))) return;
    const patch = { ...drafts[b.id]?.patch };
    if ((!v && prior == null) || (v !== '' && prior === Number(v))) delete patch[k];
    else patch[k] = v;
    const next = { ...drafts };
    if (Object.keys(patch).length) next[b.id] = { patch, version: version(b) };
    else delete next[b.id];
    persist(next);
    setMessage('');
  }
  const rows = snapshot?.rows ?? [];
  const filtered = rows.filter(
    (b) =>
      (admin || b.category === category) &&
      (!market || market === b.area) &&
      (!owner || owner === (b.assignee || '未分配')) &&
      b.name.includes(filter.trim()),
  );
  const gaps = filtered.filter(missing);
  const visible = status === 'missing' ? gaps : status === 'done' ? filtered.filter((b) => !missing(b)) : filtered;
  const dirty = rows.filter((b) => drafts[b.id]);
  const correction = dirty.some((b) =>
    drafts[b.id].patch.total !== undefined ||
    fields.some((k) => drafts[b.id].patch[k] !== undefined && b.values[k] != null),
  );
  const failure = (e: unknown) => setMessage(e instanceof Error ? e.message : '请检查数据。');
  function apply(result: ReturnType<typeof paste>) {
    persist(result.drafts);
    setStatus('missing');
    setMessage('已填入 ' + result.count + ' 项草稿，已有值未覆盖。');
  }
  async function excel(input?: File) {
    if (locked) return;
    setBusy(true);
    setMessage('');
    try {
      const { buildWorkbook, importBook } = await import('./workbook');
      if (input) {
        if (input.size > 10_000_000) throw Error('请分批导入 10 MB 以内的清单。');
        apply(await importBook(await input.arrayBuffer(), filtered, name, drafts));
      } else {
        const { downloadWorkbook } = await import('@/src/lib/excel');
        const book = buildWorkbook(gaps, name);
        await authorizeCriticalExport(
          'EXPORT_DATA',
          'quarterly_backfill_' + period.year + 'Q' + period.quarter,
          gaps.length,
        );
        await downloadWorkbook(book, name + ' 缺失清单.xlsx');
      }
    } catch (e) {
      setMessage(
        input
          ? '导入未完成。' +
              (e instanceof Error && /[\u4e00-\u9fa5]/.test(e.message) ? e.message : '请使用导出的 Excel 清单。')
          : '导出未完成，请检查权限后重试。',
      );
    } finally {
      setBusy(false);
    }
  }
  function prepare() {
    try {
      if (!changes(rows, drafts, admin).length) return;
      setReview(true);
      setMessage('');
    } catch (e) {
      failure(e);
    }
  }
  async function submit() {
    if (inFlight.current || !snapshot || !dirty.length) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (!attempt && cloud.current && !(await cloud.current.flush())) {
        setReview(false);
        return;
      }
      const pending = attempt ?? {
        revision: cloud.current?.revision(),
        key: crypto.randomUUID(),
        rows: changes(rows, drafts, admin),
        reason: correction ? reason.trim() : '',
      };
      persist(drafts, pending);
      const payload = {
        ...args,
        p_actor: snapshot.actor,
        p_request: pending.key,
        p_rows: pending.rows,
        p_reason: pending.reason || null,
      };
      const { data, error } = pending.revision === undefined
        ? await supabase.rpc('submit_quarterly_backfill_v1', payload)
        : await supabase.rpc('submit_quarterly_backfill_v2', { ...payload, p_revision: pending.revision });
      if (error?.message?.includes('BACKFILL_METRIC_CONFLICT') || error?.code === '23514') {
        persist(drafts, undefined, false);
        setReview(false);
        setMessage('正式表已有不同数据或面积不一致，本批未提交。请核对季度更新数据。');
        return;
      }
      if (error && (error.message?.includes('BACKFILL_') || ['42501', '22023', 'PGRST202'].includes(error.code))) {
        const invalid = error.message?.includes('BACKFILL_INVALID') || error.message?.includes('BACKFILL_AREA');
        if (invalid) {
          persist(drafts, undefined, false);
          setReview(false);
          setMessage('请核对数字、总面积及提交栋数，每次最多 1000 栋。');
          return;
        }
        persist(drafts, undefined, false);
        setReview(false);
        setEdit([]);
        setMessage('楼宇分配、已有数据或填报权限发生变化，请重新核对。');
        invalidate();
        return;
      }
      if (error || data?.request !== pending.key || data?.count !== pending.rows.length) throw Error();
      persist({}, undefined, false);
      setEdit([]);
      setReview(false);
      setReason('');
      setMessage(name + ' 已提交 ' + data.count + ' 栋' +
        (data.synced === data.count ? '，已同步至季度更新数据。' : '，请核对季度更新数据。'));
      justSubmitted.current = true;
      onSubmitted?.();
      invalidate();
    } catch {
      setMessage('尚未收到提交确认。请重试确认，同一笔补录不会重复提交。');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const leave = async () => {
    if (busy) return;
    if (cloud.current?.dirty()) {
      setBusy(true);
      const ok = await cloud.current.flush();
      setBusy(false);
      if (!ok && !window.confirm('草稿还未保存到云端，确定离开？')) return;
    }
    if (!storageError || !dirty.length || window.confirm('当前草稿无法暂存，确定离开？')) onReturn?.();
  };
  const back = onReturn && (
    <button type="button" onClick={leave} disabled={busy}>
      <ArrowLeft size={15} />
      返回本季
    </button>
  );
  if (!snapshot)
    return (
      <section className={s.panel}>
        <div className={s.bar}>
          {back}
          <strong>{name} 补录</strong>
          <span role="status">{error || '正在读取楼宇…'}</span>
          {error && <button onClick={invalidate}>重试</button>}
        </div>
      </section>
    );
  const display = [...(review ? dirty : visible)];
  if (admin) display.sort((a, b) => a.area.localeCompare(b.area, 'zh-CN'));
  return (
    <section ref={panel} className={s.panel} aria-label={name + ' 补录'}>
      <div className={s.bar}>
        {admin ? (
          <>
            <strong>历史补录</strong>
            <select
              aria-label="补录季度"
              value={name}
              disabled={locked || review || sync === 'saving' || sync === 'offline'}
              onChange={(e) => {
                if (storageError && dirty.length && !window.confirm('当前草稿无法暂存，确定切换季度？')) return;
                const [year, quarter] = e.target.value.split(' Q').map(Number);
                setPeriod({ year, quarter });
                setShowHistory(false);
                setRecords(false);
                setProgress(false);
                setSnapshot(undefined);
                setMessage('');
                setEdit([]);
                setReason('');
                setStatus('missing');
              }}
            >
              {Array.from({ length: (active.year - 2000) * 4 + active.quarter - 1 }, (_, i) => {
                const n = active.year * 4 + active.quarter - 2 - i;
                const label = Math.floor(n / 4) + ' Q' + ((n % 4) + 1);
                return <option key={label}>{label}</option>;
              })}
            </select>
          </>
        ) : (
          <>
            <strong>{name} 上季补录</strong>
            {back}
          </>
        )}
        {!review && (
          <div className={s.actions}>
            {admin && snapshot.progress && (
              <button aria-pressed={progress}
                disabled={locked || sync !== 'saved'}
                onClick={() => {
                  setProgress(!progress);
                  setRecords(false);
                  if (!progress) invalidate();
                }}>
                {progress ? '返回清单' : '填报进度'}
              </button>
            )}
            {admin && (
              <button
                aria-pressed={records}
                disabled={busy || (storageError && !!dirty.length) || (sync !== 'saved' && sync !== 'local')}
                onClick={() => {
                  setProgress(false);
                  setRecords(!records);
                  if (!records) invalidate();
                }}
              >
                {records ? '返回清单' : '补录记录'}
              </button>
            )}
            {!records && !progress && (
              <>
                <button disabled={locked || !gaps.length} onClick={() => void excel()}>
                  <FileDown size={15} />
                  导出缺失清单
                </button>
                <button disabled={locked} onClick={() => file.current?.click()}>
                  <FileUp size={15} />
                  批量导入
                </button>
              </>
            )}
            <input
              ref={file}
              type="file"
              accept=".xlsx"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void excel(f);
              }}
            />
          </div>
        )}
      </div>
      {progress && admin && snapshot.progress ? (
        <ProgressView rows={rows} progress={snapshot.progress} refresh={invalidate} />
      ) : records ? (
        <div className={s.scroll}>
          {!snapshot.history?.length ? (
            <div className={s.empty}>本季度还没有补录记录</div>
          ) : (
            snapshot.history.map((record, i) => (
              <article key={i} className={s.record}>
                <strong>{record.name}</strong>
                <span>
                  {record.manager ? '管理员更正或补录' : '填报人补录'}　
                  {new Date(record.time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}
                </span>
                <div>
                  {editableFields
                    .filter((k) => record.patch[k] != null)
                    .map((k) => (
                      <span key={k}>
                        {labels[k]}　{record.before[k] ?? '—'} → <strong>{record.patch[k]}</strong>
                      </span>
                    ))}
                </div>
                {record.reason && <div>修改原因　{record.reason}</div>}
              </article>
            ))
          )}
        </div>
      ) : (
        <>
          {!review && (
            <div className={s.filters}>
              {!admin &&
                (Object.keys(categories) as Grade[]).map((g) => (
                  <button key={g} aria-pressed={category === g} onClick={() => setCategory(g)}>
                    {categories[g]}
                  </button>
                ))}
              <select aria-label="填报状态" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="missing">待补录 {gaps.length}</option>
                <option value="done">已齐全 {filtered.length - gaps.length}</option>
                <option value="all">全部 {filtered.length}</option>
              </select>
              <button
                type="button"
                className={s.toggle}
                aria-expanded={expanded}
                disabled={!snapshot.comparisons}
                title={!snapshot.comparisons ? '暂未开放前三季度对比' : undefined}
                onClick={() => {
                  if (scroll.current) scroll.current.scrollLeft = 0;
                  setShowHistory(!expanded);
                }}
              >
                {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                前三季度对比
              </button>
              {expanded && (
                <button
                  type="button"
                  className={s.jump}
                  onClick={() => {
                    if (scroll.current) scroll.current.scrollLeft = scroll.current.scrollWidth;
                  }}
                >
                  定位补录列
                </button>
              )}
              <input
                type="search"
                aria-label="搜索楼宇"
                value={filter}
                placeholder="搜索楼宇"
                onChange={(e) => setFilter(e.target.value)}
              />
              <select aria-label="子市场" value={market} onChange={(e) => setMarket(e.target.value)}>
                <option value="">全部子市场</option>
                {[...new Set(rows.map((b) => b.area))].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              {admin && (
                <select aria-label="本季负责人" value={owner} onChange={(e) => setOwner(e.target.value)}>
                  <option value="">本季负责人</option>
                  {[...new Set(rows.map((b) => b.assignee || '未分配'))].sort().map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              )}
            </div>
          )}
          {review && (
            <div className={s.filters}>
              <strong>核对全部改动 · {dirty.length} 栋</strong>
              {correction && (
                <input
                  className={s.reason}
                  value={reason}
                  disabled={locked}
                  maxLength={300}
                  aria-label="修改原因"
                  placeholder="更正已有数据，请填写原因"
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
              {attempt && <span>正在核对提交结果</span>}
            </div>
          )}
          {storageError && <p role="alert">此窗口暂存失败，请确认云端保存状态。</p>}
          {sync === 'offline' && <p role="alert">
            草稿尚未保存到云端。<button onClick={() => void cloud.current?.flush()}>重试保存</button>
          </p>}
          {sync === 'conflict' && <p role="alert">
            云端数据已变化，当前改动未覆盖云端。请先记下本页改动。
            <button onClick={() => {
              if (!storageKey || !window.confirm('放弃本页未同步的改动，重新读取云端数据？')) return;
              try { sessionStorage.removeItem(storageKey); } catch { setStorageError(true); return; }
              invalidate();
            }}>重新读取云端</button>
          </p>}
          {message && <p role="status">{message}</p>}
          <div className={s.scroll} ref={scroll}>
            {!display.length ? (
              <div className={s.empty}>
                {status === 'missing' ? '当前范围没有待补录的楼宇' : '没有符合条件的楼宇'}
                {!review && filtered.length > 0 && (
                  <button className={s.toggle} onClick={() => setStatus('all')}>
                    查看全部匹配楼宇（{filtered.length}）
                  </button>
                )}
              </div>
            ) : (
              <table className={s.grid} data-expanded={expanded}>
                <thead>
                  <tr>
                    <th colSpan={admin ? 2 : 4}>项目概况</th>
                    {expanded && periods.map((label) => (
                      <th scope="colgroup" className={s.period} key={label} colSpan={comparisonLabels.length}>
                        {label}
                      </th>
                    ))}
                    <th colSpan={admin ? 9 : 11}>{name} 补录</th>
                  </tr>
                  <tr>
                    {(admin ? ['项目', '本季负责人'] : ['序号', '项目', '子市场', '业主 / 物业']).map((t) => (
                      <th key={t}>{t}</th>
                    ))}
                    {expanded && periods.map((label) =>
                      comparisonLabels.map((t, i) => (
                        <th key={label + t} className={s.history} data-start={i === 0}>{t}</th>
                      )),
                    )}
                    {[
                      '总面积',
                      '报价',
                      '物业费',
                      '表面租金',
                      '免租期',
                      '净有效租金',
                      ...(admin ? [] : ['租金变化']),
                      '空置面积',
                      ...(admin ? [] : ['面积变化']),
                      '空置率',
                      '操作',
                    ].map((t) => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {display.map((b, index) => {
                    const patch = drafts[b.id]?.patch ?? {};
                    const v = quarterlyPresentation({ ...b.values, ...patch }, effectiveArea(b, patch), b.reference);
                    const issue = drafts[b.id] && validate(b, patch);
                    const cell = (k: EditableField) => {
                      const prior = original(b, k);
                      const value = patch[k] ?? prior ?? '';
                      const canEdit = admin && edit.includes(b.id);
                      const can = !review && (k === 'total' ? canEdit && !!snapshot.comparisons : prior == null || canEdit);
                      const format = (x: number | string) => k === 'total' ? Number(x).toLocaleString('zh-CN') : x;
                      return (
                        <td key={k} data-label={labels[k]} className={patch[k] !== undefined ? s.modified : ''}>
                          {can ? (
                            <input
                              aria-label={b.name + labels[k]}
                              disabled={locked}
                              inputMode="decimal"
                              value={value}
                              onKeyDown={(e) => {
                                if (e.key !== 'Enter') return;
                                const inputs = Array.from(
                                  e.currentTarget
                                    .closest('table')!
                                    .querySelectorAll<HTMLInputElement>('input:not(:disabled)'),
                                );
                                const target = inputs[inputs.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)];
                                if (target) {
                                  e.preventDefault();
                                  target.focus();
                                  target.select();
                                }
                              }}
                              onChange={(e) => update(b, k, e.target.value)}
                              onPaste={(e) => {
                                const text = e.clipboardData.getData('text/plain');
                                if (!/[\t\n]/.test(text)) return;
                                e.preventDefault();
                                if (k === 'total') {
                                  setMessage('请逐栋更正总面积。');
                                  return;
                                }
                                try {
                                  apply(paste(display, index, k, text, drafts));
                                } catch (cause) {
                                  failure(cause);
                                }
                              }}
                            />
                          ) : (
                            <span>
                              {review && patch[k] !== undefined && prior != null ? format(prior) + ' → ' : ''}
                              {value === '' ? '—' : format(value)}
                            </span>
                          )}
                        </td>
                      );
                    };
                    return (
                      <React.Fragment key={b.id}>
                        {admin && display[index - 1]?.area !== b.area && (
                          <tr className={s.zone}>
                            <td colSpan={11 + historyWidth}><span>{b.area}</span></td>
                          </tr>
                        )}
                        <tr>
                          {!admin && <td className={s.index}>{index + 1}</td>}
                          <td className={s.name}>
                            {b.name}
                            {issue && <span role="alert">{issue}</span>}
                          </td>
                          {admin ? (
                            <td data-label="本季负责人">{b.assignee || '未分配'}</td>
                          ) : (
                            <>
                              <td data-label="子市场">{b.area}</td>
                              <td className={s.company} data-label="业主 / 物业">
                                {b.owner || '—'}　{b.management || '—'}
                              </td>
                            </>
                          )}
                          {expanded && <Comparison periods={periods} metrics={snapshot.comparisons?.[b.id]} />}
                          {cell('total')}
                          {fields.slice(0, 4).map(cell)}
                          <td data-label="净有效租金" className={s.net}>
                            {v.current.net}
                          </td>
                          {!admin && <td data-label="租金变化">{v.current.rentDelta}</td>}
                          {cell('qVacArea')}
                          {!admin && <td data-label="面积变化">{v.current.areaDelta}</td>}
                          <td data-label="空置率">{v.current.vacancy}</td>
                          <td className={s.tools}>
                            {!review &&
                              admin &&
                              !edit.includes(b.id) && (
                                <button
                                  title="更正已有值"
                                  aria-label={b.name + '更正已有值'}
                                  disabled={locked}
                                  onClick={(event) => {
                                    const row = event.currentTarget.closest('tr');
                                    setEdit([...edit, b.id]);
                                    requestAnimationFrame(() => {
                                      const first = row?.querySelector('input');
                                      first?.focus();
                                      first?.select();
                                    });
                                  }}
                                >
                                  <PencilLine size={16} />
                                </button>
                              )}
                            {!review && (drafts[b.id] || edit.includes(b.id)) && (
                              <button title="撤销本行" disabled={locked} onClick={() => reset(b.id)}>
                                <RotateCcw size={16} />
                              </button>
                            )}
                          </td>
                        </tr>
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          <footer className={s.bar}>
            <span>
              {dirty.length
                ? dirty.length + ' 栋有改动' + (sync === 'saved' ? ' · 草稿已保存到云端' :
                  sync === 'saving' ? ' · 正在保存' : !storageError ? ' · 本页暂存' : '')
                : '待补录 ' + gaps.length + ' 栋'}
            </span>
            <div className={s.actions}>
              {review && !attempt && (
                <button disabled={busy} onClick={() => setReview(false)}>
                  返回编辑
                </button>
              )}
              <button
                className={s.primary}
                disabled={busy || sync === 'conflict' || !dirty.length || (review && correction && !reason.trim())}
                onClick={() => (review ? void submit() : prepare())}
              >
                {busy ? '处理中…' : attempt ? '重试确认' : review ? '确认提交' : '核对补录'}
              </button>
            </div>
          </footer>
        </>
      )}
    </section>
  );
}
