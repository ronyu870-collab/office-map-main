import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { ProtectedReasonDialog } from '@/src/components/drafts/ProtectedReasonDialog';
import { formDraft } from '@/src/lib/drafts/registry';
import { directEdit } from '@/src/app/update/quarterlyEditLinks';
import * as React from 'react';
import styles from './market.module.css';
import { Button } from '@/src/components/ui';
import { clearMapReadCache } from '@/src/services/mapReadCache';
import { useSubmissionRead } from '../useSubmissionRead';
import { quarterlyReportAdminHref } from '../adminNavigation';
import { formatNumber, formatRate, periodLabel, snapshotLabel, type Detail, type Report } from './model';
import { publicationRequest, type PublishAction } from './publication';

export function EditLink({ id, period }: { id: string; period: Report['period'] }) {
  return (
    <a
      className="inline-flex min-h-9 shrink-0 items-center whitespace-nowrap text-[13px] font-medium text-[#003e7e] hover:underline"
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
  const state = useSubmissionRead(periodLabel(report.period), (signal) =>
    publicationRequest(report.period, undefined, signal),
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [rollbackTarget, setRollbackTarget] = React.useState<string>();
  const running = React.useRef(false);
  const label = periodLabel(report.period);
  const status = state.data;
  useDraftEntry('quarterlyRollback', target => {
    if (!status?.published || !status.snapshotId || state.error ||
        target.draft_id !== formDraft('quarterlyRollback', report.period.year, report.period.quarter, status.snapshotId).draftId) return false;
    setRollbackTarget(status.snapshotId);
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
        {state.error}{' '}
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

  const { pending, snapshotId, published, publishedAt } = status;
  const blocked = (p: (typeof pending)[number]) => {
    const row = latest.get(p.building_id);
    return !row || row.source.id !== p.submission_id || !!row.values.issues.length;
  };

  async function apply(body: PublishAction) {
    if (running.current) {
      if (body.action === 'rollback') throw new Error('请等待当前操作完成。');
      return;
    }
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await publicationRequest(report.period, body);
      clearMapReadCache();
      refresh();
    } catch (e) {
      if (body.action === 'rollback') throw e;
      setError(e instanceof Error ? e.message : '操作未确认，请刷新后核对');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function publish() {
    if (
      window.confirm(
        '确认将 ' +
          label +
          ' 的 ' +
          report.latest.length +
          ' 栋楼宇正式发布至地图与看板？将保存整季发布前快照，可整季回滚。',
      )
    ) {
      void apply({ action: 'publish', expectedIds: report.latest.map((d) => String(d.source.id)) });
    }
  }

  function rollback() {
    if (!snapshotId) return;
    setRollbackTarget(snapshotId);
  }

  function patch(rows: typeof pending) {
    void apply({
      action: 'patch_buildings',
      buildingIds: rows.map((p) => p.building_id),
      expectedIds: rows.map((p) => p.submission_id),
    });
  }

  return (
    <div className="mb-4 space-y-3 text-sm">
      {rollbackTarget && <ProtectedReasonDialog key={rollbackTarget}
        form={formDraft('quarterlyRollback', report.period.year, report.period.quarter, rollbackTarget)}
        title="整季回滚" label="回滚原因" confirmLabel="确认回滚" onClose={() => setRollbackTarget(undefined)}
        onConfirm={async reason => {
          if (rollbackTarget !== snapshotId || !published) throw new Error('发布快照已变化，请重新核对。');
          await apply({ action: 'rollback', snapshotId, reason });
        }}>
        <p>将 {label} 恢复至发布前的快照，发布后的勘误也会撤销。</p>
      </ProtectedReasonDialog>}
      {pending.length > 0 && (
        <div className="rounded-[13px] border border-[#f5d89e] bg-[#fffbf2] px-5 py-3.5 text-[#7a4405]">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
            <strong className="font-semibold">已有 {pending.length} 栋发布后新修订</strong>
            <Button size="sm" disabled={busy || pending.some(blocked)} onClick={() => patch(pending)}>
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
                  className="ml-auto min-h-9 font-semibold text-[#003e7e] hover:underline disabled:text-[#b4232c]"
                  onClick={() => patch([p])}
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
            {published && publishedAt && <span>{snapshotLabel(publishedAt)}</span>}
          </div>

          {published ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <a
                className="inline-flex min-h-10 items-center font-semibold text-[#003e7e] hover:underline"
                href={quarterlyReportAdminHref(`${report.period.year}Q${report.period.quarter}`)}
              >
                去生成/发布本季季报 →
              </a>
              <Button variant="secondary" size="sm" disabled={busy} onClick={rollback}>
                回滚至发布前快照
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {invalid > 0 && <button type="button" className={styles.primary} onClick={onErrors}>查看错误</button>}
              <Button size="sm" aria-label="一键正式发布至地图与看板" disabled={busy || !!invalid || !report.latest.length} onClick={publish}>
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
        {error && (
          <p role="alert" className="mt-2 text-[13px] font-medium text-[#b4232c]">
            {error}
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
