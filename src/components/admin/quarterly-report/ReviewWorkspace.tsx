import { directEdit } from '@/src/app/update/quarterlyEditLinks';
import * as React from 'react';
import { AlertCircle, AlertTriangle } from 'lucide-react';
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

export function Checklist({ report }: { report: Report }) {
  const errors = report.latest.filter((d) => d.values.issues.length);
  const warnings = report.latest.filter((d) => d.warnings.length);
  if (!errors.length && !warnings.length) return null;

  const both = errors.length > 0 && warnings.length > 0;

  const renderCard = (rows: Detail[], hard: boolean) => {
    if (!rows.length) return null;
    return (
      <details
        open
        className="overflow-hidden rounded-[13px] border border-[#dce5f0] bg-white"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 border-b border-[#eaf0f6] bg-[#fafcfe] px-[18px] py-3">
          <span className="flex flex-wrap items-center gap-2.5 text-sm font-semibold text-[#0f1e33]">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                hard ? 'bg-[#feecee] text-[#b4232c]' : 'bg-[#fef5e6] text-[#9a5504]'
              }`}
            >
              {hard ? <AlertCircle size={13} aria-hidden="true" /> : <AlertTriangle size={13} aria-hidden="true" />}
              {hard ? '硬性错误' : '异常波动提醒'} · {rows.length} 栋
            </span>
            <span className="text-[13px] font-medium text-[#4a607a]">
              {hard ? '阻断发布，请优先处理' : '建议抽检核实，不阻断发布'}
            </span>
          </span>
          <span className="shrink-0 text-xs font-medium text-[#003e7e]">展开 / 收起</span>
        </summary>
        <ul className="max-h-72 divide-y divide-[#eff3f8] overflow-y-auto px-[18px]">
          {rows.map((d) => (
            <li
              key={d.source.building_id}
              className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 py-3 text-[13.5px] sm:grid-cols-[minmax(140px,190px)_minmax(0,1fr)_auto]"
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
      </details>
    );
  };

  return (
    <div className={`mb-4 grid items-start gap-4 text-sm ${both ? 'lg:grid-cols-[1fr_1.35fr]' : 'grid-cols-1'}`}>
      {renderCard(errors, true)}
      {renderCard(warnings, false)}
    </div>
  );
}

export function PublishQuarter({ report, refresh }: { report: Report; refresh: () => void }) {
  const state = useSubmissionRead(periodLabel(report.period), (signal) =>
    publicationRequest(report.period, undefined, signal),
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const running = React.useRef(false);
  const label = periodLabel(report.period);
  const status = state.data;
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
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await publicationRequest(report.period, body);
      clearMapReadCache();
      refresh();
    } catch (e) {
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
    const reason = window
      .prompt('将整季恢复至 ' + label + ' 发布前的快照，包括撤销本次发布后的勘误。请填写回滚原因。')
      ?.trim();
    if (reason) void apply({ action: 'rollback', snapshotId, reason });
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

      <div className="rounded-[13px] border border-[#d9e4f0] bg-white px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <strong className={'text-base font-semibold ' + (published ? 'text-[#146c43]' : 'text-[#0f1e33]')}>
              {label} {published ? '已发布' : '未发布'}
            </strong>
            {invalid > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#feecee] px-2.5 py-0.5 text-xs font-semibold text-[#b4232c]">
                <AlertCircle size={13} aria-hidden="true" />
                {invalid} 栋硬性错误待清零
              </span>
            )}
            {warningCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#fef5e6] px-2.5 py-0.5 text-xs font-semibold text-[#9a5504]">
                <AlertTriangle size={13} aria-hidden="true" />
                {warningCount} 栋异常波动提醒
              </span>
            )}
            {published && publishedAt ? (
              <span className="text-[13px] text-[#4a607a]">{snapshotLabel(publishedAt)}</span>
            ) : (
              <span className={`text-[13px] ${invalid ? 'font-medium text-[#b4232c]' : 'text-[#4a607a]'}`}>
                {invalid
                  ? '请先清零硬性错误，涉及 ' + invalid + ' 栋'
                  : report.latest.length
                    ? '已核查 ' + report.latest.length + ' 栋，无硬性错误'
                    : '本季尚无提交'}
              </span>
            )}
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
            <Button size="sm" disabled={busy || !!invalid || !report.latest.length} onClick={publish}>
              一键正式发布至地图与看板
            </Button>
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
