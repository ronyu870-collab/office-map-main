import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { useFormDraft } from '@/src/hooks/useFormDraft';
import { FormDraftPanel } from '@/src/components/drafts/FormDraftPanel';
import { formDraft } from '@/src/lib/drafts/registry';
import { directEdit } from '@/src/app/update/quarterlyEditLinks';
import * as React from 'react';
import styles from './market.module.css';
import { Button, Dialog } from '@/src/components/ui';
import type { MetricChange, QuarterlySummary } from '@/src/app/api/admin/quarterly-publish/route';
import { authFetch } from '../adminRequest';
import { useWorkspaceSearch, writeWorkspaceLocation } from '@/src/components/ui/useWorkspaceSearch';
import { businessError } from '@/src/components/ui/businessError';
import { useAdminDirtyGuard } from '../AdminEditProtection';
import { clearMapReadCache } from '@/src/services/mapReadCache';
import { useSubmissionRead } from '../useSubmissionRead';
import { quarterlyReportAdminHref } from '../adminNavigation';
import { formatNumber, formatRate, periodLabel, snapshotLabel, type Report } from './model';
import type { Publication, PublishAction } from './publication';

type Changes = Record<string, string | null>;

export function useQuarterQuery() {
  const search = useWorkspaceSearch();
  const query = React.useMemo(() => new URLSearchParams(search), [search]);
  function href(changes: Changes) {
    const next = new URLSearchParams(search);
    for (const [name, value] of Object.entries(changes)) {
      if (!value) next.delete(name);
      else next.set(name, value);
    }
    return '/admin?' + next;
  }
  function navigate(changes: Changes, replace = false, resumeDraft = false) {
    const url = href(changes);
    if (url === window.location.pathname + window.location.search) return;
    writeWorkspaceLocation(url + (resumeDraft ? '#my-draft' : ''), replace);
  }
  return { query, href, navigate };
}

const endpoint = '/api/admin/quarterly-publish';
type Pending = Publication['pending'][number] & { revision: string; changes: MetricChange[] };
type ReviewStatus = Omit<Publication, 'pending'> & { pending: Pending[]; summary: QuarterlySummary };
type Confirm = { action: 'publish'; expectedIds: string[]; expectedEventId: string | null; expectedMetricsFingerprint: string }
  | { action: 'rollback'; snapshotId: string; expectedMetricsFingerprint: string; latest: Publication['snapshots'][number] }
  | { action: 'patch_buildings'; rows: Pending[] };

export function useQuarterlySummary(key: string, revision = '', enabled = true) {
  const state = useSubmissionRead(key + '/' + revision, async signal => {
    const [year, quarter] = key.split('Q');
    const data: QuarterlySummary = await authFetch(endpoint + '?year=' + year + '&quarter=' + quarter + '&summary=1',
      { method: 'GET', cache: 'no-store', signal });
    if (data.quarterKey !== key || !Number.isInteger(data.lockedCount)) throw new Error('季度状态未确认');
    return data;
  }, !!key && enabled);
  const refresh = React.useEffectEvent(() => state.reload());
  React.useEffect(() => {
    if (!enabled || !key) return;
    const onFocus = () => refresh();
    const onRestore = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onRestore);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onRestore);
    };
  }, [enabled, key]);
  return state;
}

function sourceLabel(version: QuarterlySummary['live'] | QuarterlySummary['draft']) {
  if (!version?.sourceSnapshotAt) return version?.sourceSnapshotId ? '来源快照待核对' : '历史锁定数据';
  return (version.sourceKind === 'single_patch' ? '勘误版 ' : '整季版 ') + snapshotLabel(version.sourceSnapshotAt);
}

export function QuarterlyStatusBar({ data, error, reload, editor = false }: {
  data?: QuarterlySummary; error?: string; reload: () => void; editor?: boolean;
}) {
  if (error) return (
    <div role="alert" className="mb-2 flex flex-wrap items-center gap-2 text-sm text-red-800">
      季度状态读取失败，{businessError(error, '请稍后重试')}
      <button type="button" className="min-h-11 font-semibold underline" onClick={reload}>重新读取</button>
    </div>
  );
  if (!data) return <p role="status" className="mb-2 text-sm text-slate-600">正在核对季度状态…</p>;
  const { live, draft, fullPublishedAt, quarterKey, archived } = data;
  const stale = Boolean(live?.sourceChanged || draft?.sourceChanged);
  return (
    <section aria-label={quarterKey + ' 季度状态'} className="mb-2 border-y border-slate-200 py-2 text-[13px] text-slate-600 tabular-nums">
      <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
        <div className="flex flex-wrap gap-x-2"><dt>数据库锁定</dt><dd className="font-semibold text-slate-900">{data.lockedCount} 栋</dd></div>
        <div className="flex flex-wrap gap-x-2"><dt>地图整季快照</dt>
          <dd className="font-medium text-slate-900" title={data.fullSnapshotId ?? undefined}>
            {fullPublishedAt ? snapshotLabel(fullPublishedAt) : data.rolledBack ? '已回滚' : '未发布'}
          </dd>
          {data.lastPatchAt && <dd>最新勘误 · {snapshotLabel(data.lastPatchAt)}</dd>}
        </div>
        <div className="flex flex-wrap gap-x-2"><dt>研究季报</dt>
          <dd className="font-medium text-slate-900">
            {archived ? '静态归档' : live ? (live.visibility === 'all' ? '全员可见' : '仅管理员') : '未公开'}
          </dd>
          {!archived && (live || draft) && <dd title={(live || draft)?.sourceSnapshotId ?? undefined}>
            {live ? '来源' : '草稿来源'} · {sourceLabel(live || draft)}
          </dd>}
        </div>
      </dl>
      {!archived && stale && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 text-amber-900" role="alert">
          <span>{live?.sourceChanged
            ? '线上季报与地图来源不一致。请核对后重新发布或下架。'
            : '草稿来源已变化，发布前请刷新季度数据。'}</span>
          {!editor && <a className="inline-flex min-h-11 items-center font-semibold underline"
            href={quarterlyReportAdminHref(quarterKey)}>处理本季季报</a>}
        </div>
      )}
    </section>
  );
}

export function QuarterOverview({ quarterKey, revision }: { quarterKey: string; revision?: string }) {
  const summary = useQuarterlySummary(quarterKey, revision);
  return <QuarterlyStatusBar {...summary} />;
}

const metrics = {
  total_area: ['总面积', '㎡'], vacant_area: ['空置面积', '㎡'], vacancy_rate: ['空置率', '%'],
  asking_rent: ['报价', '元/㎡/月'], management_fee: ['物业费', '元/㎡/月'], face_rent: ['表面租金', '元/㎡/月'],
  rent_free_period: ['免租期', '个月'], net_effective_rent: ['净有效租金', '元/㎡/月'],
};

function FieldChanges({ rows }: { rows: Pending[] }) {
  return <ul className="divide-y divide-slate-200 text-sm">
    {rows.map(row => <li key={row.building_id} className="py-2">
      <strong>{row.name}</strong>
      {row.changes.length ? <dl className="mt-1 space-y-1">{row.changes.map(({ field, before, after }) => {
        const [name, unit] = metrics[field];
        const value = (n: number | null) => n === null ? '空值' : String(n) + unit;
        return <div key={field} className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-slate-600">{name}</dt>
          <dd className="text-right tabular-nums">{value(before)} → {value(after)}</dd>
        </div>;
      })}</dl> : <p className="text-slate-600">指标值相同，仅更新提交版本。</p>}
    </li>)}
  </ul>;
}

export function EditLink({ id, period }: { id: string; period: Report['period'] }) {
  return (
    <a
      className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-[13px] font-medium text-[#003e7e] hover:underline"
      href={directEdit(id, period)}
    >
      去填报页直改 →
    </a>
  );
}

function WarningBadge({ text }: { text: string }) {
  const positive = /\+/.test(text);
  const negative = /-/.test(text);
  const tone = positive
    ? 'bg-[#fef2f2] text-[#b4232c]'
    : negative
      ? 'bg-[#eef6ff] text-[#003e7e]'
      : 'bg-[#fef5e6] text-[#9a5504]';
  const match = text.match(/^(.*?)([+-]\d+(?:\.\d+)?(?:\s*%|(?:\s*个百分点)))$/);
  if (!match) {
    return <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${tone}`}>{text}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-[13px] text-[#334862]">
      <span>{match[1].trim()}</span>
      <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums ${tone}`}>
        {match[2].trim()}
      </span>
    </span>
  );
}

export function Checklist({ report, control }: { report: Report; control?: React.Ref<{ showErrors: () => void }> }) {
  const panel = React.useRef<HTMLElement>(null);
  const errors = report.latest.filter(d => d.values.issues.length);
  const warnings = report.latest.filter(d => d.warnings.length);
  const [warn, setWarn] = React.useState(false);
  const [show, setShow] = React.useState(false);
  React.useImperativeHandle(control, () => ({
    showErrors() {
      setWarn(false);
      setShow(true);
      requestAnimationFrame(() => {
        panel.current?.scrollIntoView?.({ block: 'nearest' });
        panel.current?.scrollTo?.(0, 0);
      });
    },
  }));
  const hard = !warn && errors.length > 0;
  const rows = hard ? errors : warnings;
  return (
    <aside ref={panel} className={styles.side} aria-label="待核查楼宇">
      <div className={styles.line}>
        <h3>待核查楼宇</h3>
        <button type="button" className="lg:hidden" aria-expanded={show} onClick={() => setShow(!show)}>
          {show ? '收起' : '展开 ' + rows.length + ' 栋'}
        </button>
      </div>
      <div className={show ? '' : 'max-lg:hidden'}>
        <div className={styles.tabs}>
          <button type="button" disabled={!errors.length} aria-pressed={hard} onClick={() => setWarn(false)}>必须修正 {errors.length}</button>
          <button type="button" aria-pressed={!hard} onClick={() => setWarn(true)}>建议复核 {warnings.length}</button>
        </div>
        <p className="mt-3 text-sm text-slate-600">{!rows.length ? '没有待处理项目' : hard ? '修正后才能正式发布。' : '建议抽查，不影响发布。'}</p>
        <ul>
          {rows.map((d) => (
            <li
              key={d.source.building_id}
              className={styles.issue}
            >
              <div className="min-w-0">
                <strong className="break-words font-semibold text-[#12243a]">{d.name}</strong>
                <span className="mt-0.5 block text-xs text-[#4a607a]">
                  {[d.submarket, d.submitter || '未分配'].filter(Boolean).join(' · ')}
                </span>
              </div>
              {hard ? (
                <span className="text-[13px] text-[#9f1d26]">{d.values.issues.join('、')}</span>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  {d.warnings.map((w, idx) => (
                    <WarningBadge key={idx} text={w} />
                  ))}
                  <span className="text-xs tabular-nums text-[#5b6f86]">
                    租金 {formatNumber(d.previousValues.rent)} → {formatNumber(d.values.rent)} · 空置率 {formatRate(d.previousValues.vacancy)} → {formatRate(d.values.vacancy)}
                  </span>
                </span>
              )}
              <EditLink id={d.source.building_id} period={report.period} />
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
export function PublishQuarter({ report, refresh, onErrors }: { report: Report; refresh: () => void; onErrors?: () => void }) {
  const { year, quarter } = report.period;
  const key = year + 'Q' + quarter;
  const state = useSubmissionRead(key, async (signal) => {
    const value: ReviewStatus = await authFetch(endpoint + '?year=' + year + '&quarter=' + quarter,
      { method: 'GET', cache: 'no-store', signal });
    if (value.summary?.quarterKey !== key || !Array.isArray(value.pending) || !value.metricsFingerprint) throw new Error('未能核对本季发布状态');
    return value;
  });
  const [confirm, setConfirm] = React.useState<Confirm & { periodKey: string }>();
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const running = React.useRef(false);
  const discardReason = useAdminDirtyGuard(!!reason.trim() || busy, '放弃已填写的回滚原因？', busy);
  const label = periodLabel(report.period);
  const status = state.data;
  const rollback = confirm?.action === 'rollback' && confirm.periodKey === key ? confirm : undefined;
  const rollbackDraft = useFormDraft({
    enabled: !!rollback && status?.published === true && rollback.snapshotId === status.snapshotId && !state.error,
    form: formDraft('quarterlyRollback', year, quarter, rollback?.snapshotId ?? 'inactive'),
    value: { reason }, dirty: !!reason.trim(), paused: busy,
    onRecover: value => {
      if (typeof value.reason !== 'string' || value.reason.length > 500) throw new Error('请重新核对回滚原因。');
      setReason(value.reason);
    },
  });
  useDraftEntry('quarterlyRollback', target => {
    if (!status?.published || !status.snapshotId || !status.snapshots[0] || state.error || busy || confirm ||
        target.draft_id !== formDraft('quarterlyRollback', report.period.year, report.period.quarter, status.snapshotId).draftId) return false;
    setConfirm({ action: 'rollback', periodKey: key, snapshotId: status.snapshotId,
      latest: status.snapshots[0], expectedMetricsFingerprint: status.metricsFingerprint });
    return true;
  });
  const invalid = report.latest.filter((d) => d.values.issues.length).length;
  const warningCount = report.latest.filter((d) => d.warnings.length).length;
  const latest = new Map(report.latest.map((d) => [d.source.building_id, d]));

  if (state.error) {
    return (
      <div
        role="alert"
        className="mb-4 rounded-[13px] border border-[#f5c2c7] bg-[#fff5f6] px-5 py-3.5 text-sm text-[#9f1d26]"
      >
        {businessError(state.error, '发布状态未确认，请稍后重试')}{' '}
        <button type="button" onClick={refresh} className="ml-2 font-semibold underline">
          重新读取
        </button>
      </div>
    );
  }
  if (!status) {
    return (
      <div
        role="status"
        className="mb-4 rounded-[13px] border border-[#dce5f0] bg-white px-5 py-3.5 text-sm text-[#4a607a]"
      >
        正在核对发布状态…
      </div>
    );
  }

  const { pending, snapshotId, published } = status;
  const latestEvent = status.snapshots[0];
  const blocked = (p: (typeof pending)[number]) => {
    const row = latest.get(p.building_id);
    return !row || row.source.id !== p.submission_id || !!row.values.issues.length;
  };

  function ask(next: Confirm) {
    setConfirm({ ...next, periodKey: key });
    setReason('');
    setError('');
  }

  async function cancel() {
    if (busy || rollbackDraft.busy || !await discardReason()) return;
    if (rollbackDraft.cloud.identity) {
      try { await rollbackDraft.waitLocal(); }
      catch { setError('本机草稿未保存，请先导出。'); return; }
    }
    setConfirm(undefined);
    setReason('');
    setError('');
  }

  async function apply() {
    if (!confirm || confirm.periodKey !== key || running.current) return;
    let body: PublishAction;
    if (confirm.action === 'publish') {
      const { action, expectedIds, expectedEventId, expectedMetricsFingerprint } = confirm;
      body = { action, expectedIds, expectedEventId, expectedMetricsFingerprint };
    } else if (confirm.action === 'rollback') {
      if (!snapshotId || !published || snapshotId !== confirm.snapshotId || !reason.trim()
        || rollbackDraft.busy || rollbackDraft.offered) return;
      body = { action: 'rollback', snapshotId: confirm.snapshotId, expectedEventId: confirm.latest.id,
        expectedMetricsFingerprint: confirm.expectedMetricsFingerprint, reason: reason.trim() };
    } else {
      if (!snapshotId || confirm.rows.some(blocked)) return;
      body = {
        action: 'patch_buildings', snapshotId,
        buildingIds: confirm.rows.map((p) => p.building_id),
        expectedIds: confirm.rows.map((p) => p.submission_id),
        expectedRevisions: confirm.rows.map((p) => p.revision),
      };
    }
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const revision = body.action === 'rollback' ? await rollbackDraft.prepare({ reason }) : null;
      const receipt = await authFetch(endpoint, {
        method: 'POST', cache: 'no-store', body: JSON.stringify({ year, quarter, ...body }),
      });
      const count = body.action === 'patch_buildings' ? body.buildingIds.length : 1;
      if (receipt.action !== body.action || !Array.isArray(receipt.snapshotIds) || receipt.snapshotIds.length !== count) {
        throw new Error('操作未确认，请刷新后核对');
      }
      if (body.action === 'rollback') await rollbackDraft.complete(revision);
      setConfirm(undefined);
      setReason('');
      clearMapReadCache();
      refresh();
    } catch (e) {
      setError(businessError(e, '操作未确认，请刷新后核对'));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 space-y-3 text-sm">
      <QuarterlyStatusBar data={status.summary} reload={refresh} />
      {confirm?.periodKey === key && (
        <Dialog open title={label + ' · ' + ({ rollback: '回滚地图', publish: '发布地图', patch_buildings: '同步正式指标' })[confirm.action]}
          dismissible={!busy} onOpenChange={open => { if (!open) void cancel(); }}
          footer={<>
            <Button variant="secondary" onClick={() => void cancel()} disabled={busy}>取消</Button>
            <Button variant={confirm.action === 'rollback' ? 'danger' : 'primary'} onClick={apply}
              disabled={busy || (confirm.action === 'rollback' && (!reason.trim() || rollbackDraft.busy || rollbackDraft.offered))}>
              {busy ? '提交中…' : ({ publish: '确认发布', rollback: '确认回滚', patch_buildings: '确认同步' })[confirm.action]}
            </Button>
          </>}>
          <div className="space-y-3 text-sm text-slate-800">
            {confirm.action === 'publish' && <p>将 {confirm.expectedIds.length} 栋楼宇发布至地图与看板，保留发布前快照，可整季回滚。</p>}
            {confirm.action === 'rollback' && <>
              <p>恢复至 {snapshotLabel(status.publishedAt!)} 发布前的整季快照，同时撤销这次发布后的勘误。</p>
              {confirm.latest.snapshot_kind === 'single_patch' && (
                <p>最近一次单栋勘误为 {snapshotLabel(confirm.latest.published_at)}，也将撤销。</p>
              )}
              <FormDraftPanel draft={rollbackDraft} />
              <label className="block">回滚原因
                <textarea required maxLength={500} className="mt-1 block w-full rounded-lg border border-slate-300 p-2"
                  disabled={busy} value={reason} onChange={event => setReason(event.target.value)} />
              </label>
            </>}
            {confirm.action === 'patch_buildings' && <>
              <p>将 {confirm.rows.length} 栋楼宇的正式指标由左侧原值更新为右侧提交值。</p>
              <FieldChanges rows={confirm.rows} />
            </>}
            {status.summary.live && <p className="text-amber-900">线上季报将保留当前版本。操作后请核对来源，必要时重新发布或下架。</p>}
            {error && <p role="alert" className="text-red-800">{error}</p>}
          </div>
        </Dialog>
      )}
      {pending.length > 0 && (
        <div className="rounded-[13px] border border-[#f5d89e] bg-[#fffbf2] px-5 py-3.5 text-[#7a4405]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
            <strong className="font-semibold">已有 {pending.length} 栋发布后新修订</strong>
            <Button size="sm" disabled={busy || pending.some(blocked)} onClick={() => ask({ action: 'patch_buildings', rows: pending })}>
              一键增量同步至正式地图与看板
            </Button>
          </div>
          <ul className="max-h-64 divide-y divide-[#f3dfb8] overflow-y-auto">
            {pending.map((p) => (
              <li key={p.building_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span className="font-semibold text-[#12243a]">{p.name}</span>
                <span className="text-[13px] text-[#5c4828]">
                  {p.operator_name} · {p.source === 'admin_override' ? '管理员修改' : '本人填报'} ·{' '}
                  {snapshotLabel(p.submitted_at)}
                </span>
                <button
                  type="button"
                  disabled={busy || blocked(p)}
                  className="ml-auto min-h-11 font-semibold text-[#003e7e] hover:underline disabled:text-[#b4232c]"
                  onClick={() => ask({ action: 'patch_buildings', rows: [p] })}
                >
                  {blocked(p) ? '请先核查或刷新' : '同步此栋'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.publish}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <strong className={'text-base font-semibold ' + (published ? 'text-[#146c43]' : 'text-[#0f1e33]')}>
              {label} {published ? '已发布' : '未发布'}
            </strong>
            <span>已核查 {report.latest.length} 栋</span>
            <span className={invalid ? 'text-red-800' : 'text-teal-800'}>必须修正 {invalid} 栋</span>
            <span className={styles.amber}>建议复核 {warningCount} 栋</span>
          </div>

          {published ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <a
                className="inline-flex min-h-10 items-center font-semibold text-[#003e7e] hover:underline"
                href={quarterlyReportAdminHref(`${report.period.year}Q${report.period.quarter}`)}
              >
                去生成/发布本季季报 →
              </a>
              <Button variant="secondary" size="sm" disabled={busy || !snapshotId || !latestEvent}
                onClick={() => snapshotId && latestEvent && ask({ action: 'rollback', snapshotId, latest: latestEvent,
                  expectedMetricsFingerprint: status.metricsFingerprint })}>
                回滚至发布前快照
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {invalid > 0 && <button type="button" className={styles.primary} onClick={onErrors}>查看错误</button>}
              <Button size="sm" aria-label="一键正式发布至地图与看板" disabled={busy || !!invalid || !report.latest.length} onClick={() => ask({
                action: 'publish', expectedIds: report.latest.map(d => String(d.source.id)),
                expectedEventId: latestEvent?.id ?? null, expectedMetricsFingerprint: status.metricsFingerprint,
              })}>
                发布至地图与看板
              </Button>
            </div>
          )}
        </div>

        {busy && (
          <p role="status" className="mt-2 text-[13px] text-[#003e7e]">
            正在更新正式指标…
          </p>
        )}

        {!!status.snapshots.length && (
          <details className="mt-3 border-t border-[#edf2f7] pt-2.5">
            <summary className="cursor-pointer py-1 text-[13px] font-semibold text-[#003e7e]">
              近期快照与指标变更
            </summary>
            <div className="mt-2 grid gap-3 text-[13px] text-[#2c3f55] lg:grid-cols-[1fr_2fr]">
              <ul className="max-h-52 divide-y divide-[#f1f5f9] overflow-y-auto rounded-lg bg-[#f8fafd] px-3 py-1">
                {status.snapshots.map((s) => (
                  <li className="py-1.5" key={s.id}>
                    {snapshotLabel(s.published_at)} ·{' '}
                    {{ full_publish: '整季发布', single_patch: '单栋勘误', rollback: '整季回滚' }[s.snapshot_kind]} ·{' '}
                    {s.building_count} 栋
                  </li>
                ))}
              </ul>
              <ul className="max-h-52 divide-y divide-[#f1f5f9] overflow-y-auto rounded-lg bg-[#f8fafd] px-3 py-1">
                {status.history.map((h) => (
                  <li className="py-1.5" key={h.snapshot_id + h.building_id}>
                    {snapshotLabel(h.changed_at)} · <strong className="font-medium text-[#0f1e33]">{h.name}</strong> · 租金{' '}
                    {formatNumber(h.old_rent)} → {formatNumber(h.new_rent)} · 空置率 {formatRate(h.old_vacancy)} →{' '}
                    {formatRate(h.new_vacancy)}
                  </li>
                ))}
              </ul>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
