'use client';
import { Checklist, EditLink, PublishQuarter } from './ReviewWorkspace';
import styles from './market.module.css';
import { evaluatePermission } from '@/src/lib/permissions';
import { usePermissionContext, useSystemConfig } from '@/src/lib/system-config/client';
import * as React from 'react';
import { Download, RotateCcw } from 'lucide-react';
import { Button } from '@/src/components/ui';
import { useSubmissionRead, type useSubmissionPeriod } from '../useSubmissionRead';
import { loadReport } from './data';
import { exportUnifiedQuarterlyWorkbook } from './exportQuarterlyWorkbook';
import { formatNumber, formatRate, METHOD_NOTE, periodLabel, snapshotLabel, type Aggregate, type Report } from './model';

type PeriodControl = ReturnType<typeof useSubmissionPeriod>;
function sampleTitle(a: Aggregate, metric: 'rent' | 'vacancy') {
  return `有效样本：${metric === 'rent' ? a.rentCount : a.vacancyCount}栋 / 共${a.count}栋`;
}
function DeltaChip({ value, formatted }: { value: number | null; formatted: string }) {
  if (value === null || !Number.isFinite(value) || value === 0 || formatted === '—') {
    return <span>{formatted}</span>;
  }
  const tone = value > 0 ? 'bg-[#fef2f2] text-[#b4232c]' : 'bg-[#eef6ff] text-[#003e7e]';
  return (
    <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums ${tone}`}>
      {formatted}
    </span>
  );
}

export function MarketDashboard({ report }: { report: Report }) {
  const [open, setOpen] = React.useState('');
  const columns = [
    '商圈',
    '本季栋数',
    '上季栋数',
    periodLabel(report.previous) + '租金',
    periodLabel(report.period) + '租金',
    '租金环比',
    periodLabel(report.previous) + '空置率',
    periodLabel(report.period) + '空置率',
    '变化(pp)',
  ];
  return (
    <div className="space-y-4 text-sm text-[#1a2b40]">
      <div className="overflow-hidden rounded-[13px] border border-[#dce5f0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe9f5] bg-[#f4f8fd] px-5 py-3.5">
          <h3 className="text-[15.5px] font-semibold text-[#0b2545]">
            北京整体 · 已交 {report.city.current.count} 栋
            {report.city.trackedCount > 0 ? ` / 在跟 ${report.city.trackedCount} 栋` : ''}
          </h3>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13.5px] text-[#4a607a]">
            <span className="inline-flex items-center gap-1.5">
              <span>净有效租金</span>
              <strong className="text-base font-bold tabular-nums text-[#0f1e33]">{formatNumber(report.city.current.rent)}</strong>
              <span>元/㎡/月</span>
              <DeltaChip value={report.city.rentChange} formatted={formatRate(report.city.rentChange, true)} />
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span>空置率</span>
              <strong className="text-base font-bold tabular-nums text-[#0f1e33]">{formatRate(report.city.current.vacancy)}</strong>
              <DeltaChip value={report.city.vacancyChange} formatted={`${formatRate(report.city.vacancyChange, true, true)} 个百分点`} />
            </span>
          </div>
        </div>
        <div className="divide-y divide-[#edf2f7]">
          {report.markets.map(group => (
            <section key={group.key} aria-label={group.label} className="px-5 py-4">
              <h3 className="mb-2.5 text-sm font-semibold text-[#003e7e]">
                <span>{group.label}</span>
                {group.key === 'A' && '（含超甲）'}
              </h3>
              <table className={styles.table}>
                <thead>
                  <tr>
                    {columns.map(c => (
                      <th scope="col" key={c}>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map(row => {
                    const id = group.key + '/' + row.name;
                    const expanded = open === id;
                    const buildings = expanded ? report.latest.filter(d => d.grade === group.key && d.submarket === row.name) : [];
                    return (
                      <React.Fragment key={id}>
                        <tr className={row.total ? styles.totalRow : ''}>
                          <th scope="row">
                            {row.total ? (
                              <span className="font-semibold text-[#0f1e33]">{row.name}</span>
                            ) : (
                              <button
                                type="button"
                                className="min-h-9 text-left font-semibold text-[#003e7e] hover:underline"
                                aria-expanded={expanded}
                                onClick={() => setOpen(expanded ? '' : id)}
                              >
                                {row.name} <span aria-hidden>{expanded ? '−' : '+'}</span>
                              </button>
                            )}
                          </th>
                          <td data-label="本季栋数">{row.current.count}</td>
                          <td data-label="上季栋数">{row.previous.count}</td>
                          <td data-label="上季租金" title={sampleTitle(row.previous, 'rent')}>
                            {formatNumber(row.previous.rent)}
                          </td>
                          <td data-label="本季租金" title={sampleTitle(row.current, 'rent')}>
                            {formatNumber(row.current.rent)}
                          </td>
                          <td data-label="租金环比">
                            {row.total ? formatRate(row.rentChange, true) : <DeltaChip value={row.rentChange} formatted={formatRate(row.rentChange, true)} />}
                          </td>
                          <td data-label="上季空置率" title={sampleTitle(row.previous, 'vacancy')}>
                            {formatRate(row.previous.vacancy)}
                          </td>
                          <td data-label="本季空置率" title={sampleTitle(row.current, 'vacancy')}>
                            {formatRate(row.current.vacancy)}
                          </td>
                          <td data-label="变化(百分点)">
                            {row.total ? (
                              formatRate(row.vacancyChange, true, true)
                            ) : (
                              <DeltaChip value={row.vacancyChange} formatted={formatRate(row.vacancyChange, true, true)} />
                            )}
                          </td>
                        </tr>
                        {expanded && (
                          <tr>
                            <td colSpan={9} className={styles.detail}>
                              {!buildings.length && <p className="py-3 text-[#4a607a]">该商圈本季尚无提交</p>}
                              <ul className="divide-y divide-[#e2ebf4]">
                                {buildings.map(d => (
                                  <li key={d.source.building_id} className="grid items-center gap-x-4 py-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                                    <strong className="break-words font-semibold text-[#12243a]">{d.name}</strong>
                                    <span>面积 {formatNumber(d.values.area, 0)} ㎡</span>
                                    <span>租金 {formatNumber(d.values.rent)}</span>
                                    <span>空置率 {formatRate(d.values.vacancy)}</span>
                                    <EditLink id={d.source.building_id} period={report.period} />
                                  </li>
                                ))}
                              </ul>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      </div>
      <details className="rounded-lg border border-[#e2eaf3] bg-white px-4 py-2 text-[13px] text-[#4a607a]">
        <summary className="cursor-pointer py-1 font-medium text-[#2c3f55]">
          统计口径 · 截至 {snapshotLabel(report.capturedAt)}
        </summary>
        <p className="mt-1 pb-1 leading-6">{METHOD_NOTE}</p>
      </details>
    </div>
  );
}

export function QuarterlyReportPanel({
  period,
  history,
  future,
  hideExportButton = false,
}: {
  period: PeriodControl;
  history: React.ReactNode;
  future?: React.ReactNode;
  hideExportButton?: boolean;
}) {
  const [view, setView] = React.useState<'market' | 'audit'>('market');
  const [auditKind, setAuditKind] = React.useState<'stock' | 'future'>('stock');
  const [refresh, setRefresh] = React.useState(0);
  const { year, quarter, configured } = period;
  const config = useSystemConfig();
  const allowed = evaluatePermission(usePermissionContext(), 'manage');
  const reload = React.useCallback(() => setRefresh(n => n + 1), []);
  React.useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) reload();
    };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [reload]);

  const key = JSON.stringify([year, quarter, refresh, config.submarket_order, config.anomaly_thresholds]);
  const read = useSubmissionRead(key, () => loadReport({ year, quarter }, config), !configured.loading);
  const [exportState, setExportState] = React.useState<{ key: string; busy: boolean; error?: string }>({ key: '', busy: false });
  const generation = React.useRef(0);
  const busyKey = React.useRef<string | null>(null);
  React.useEffect(() => () => {
    generation.current++;
    busyKey.current = null;
  }, [key]);
  const exporting = exportState.key === key && exportState.busy;
  const error = exportState.key === key ? exportState.error : undefined;

  async function handleExport() {
    const report = read.data;
    if (!report || read.loading || read.error || busyKey.current === key) return;
    const request = ++generation.current;
    busyKey.current = key;
    setExportState({ key, busy: true });
    try {
      await exportUnifiedQuarterlyWorkbook({
        period: { year, quarter },
        config,
        report,
        isCurrent: () => generation.current === request,
      });
      if (generation.current === request) setExportState({ key, busy: false });
    } catch (cause) {
      if (generation.current === request) {
        setExportState({ key, busy: false, error: cause instanceof Error ? cause.message : '导出失败，请重试' });
      }
    } finally {
      if (generation.current === request) busyKey.current = null;
    }
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="mb-4 flex shrink-0 flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center rounded-[9px] bg-[#e4ecf4] p-0.5" role="tablist" aria-label="核查数据视图">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'market'}
            onClick={() => setView('market')}
            className={`rounded-[7px] px-3.5 py-1.5 text-[13.5px] max-sm:min-h-11 ${
              view === 'market' ? 'bg-white font-semibold text-[#003e7e] shadow-sm' : 'font-medium text-[#4a607a] hover:text-[#0f1e33]'
            }`}
          >
            核查与市场看板
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'audit'}
            onClick={() => setView('audit')}
            className={`rounded-[7px] px-3.5 py-1.5 text-[13.5px] max-sm:min-h-11 ${
              view === 'audit' ? 'bg-white font-semibold text-[#003e7e] shadow-sm' : 'font-medium text-[#4a607a] hover:text-[#0f1e33]'
            }`}
          >
            提交流水与修改痕迹
          </button>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={reload} disabled={read.loading || configured.loading || exporting}>
            刷新
          </Button>
          {!hideExportButton ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void handleExport()}
              disabled={!read.data || read.loading || !!read.error || exporting}
              className="gap-1.5"
            >
              {exporting ? <RotateCcw size={14} className="animate-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
              {exporting ? '正在导出…' : '导出季度总表 (.xlsx)'}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <p role="alert" className="mb-2 text-sm text-red-700">{error}</p> : null}
      {read.error ? (
        <p role="alert" className="mb-2 text-sm text-red-700">
          数据读取失败：{read.error}{' '}
          <button type="button" className="underline" onClick={() => setRefresh(n => n + 1)}>
            重试
          </button>
        </p>
      ) : null}

      {view === 'market' ? (
        <div className="min-h-0 flex-1 overflow-y-auto" role="tabpanel" aria-label="核查与市场看板">
          {read.loading || configured.loading ? (
            <p role="status" className="py-10 text-center text-sm text-zinc-600">
              正在读取季度数据…
            </p>
          ) : read.data ? (
            <React.Fragment key={key}>
              {allowed && <PublishQuarter report={read.data} refresh={reload} />}
              <Checklist report={read.data} />
              <MarketDashboard report={read.data} />
            </React.Fragment>
          ) : null}
        </div>
      ) : (
        <div key={key} className="flex min-h-0 flex-1 flex-col" role="tabpanel" aria-label="提交流水与修改痕迹">
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
            {future ? (
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                <button
                  type="button"
                  aria-pressed={auditKind === 'stock'}
                  onClick={() => setAuditKind('stock')}
                  className={`rounded-md px-3 py-1.5 font-medium transition ${
                    auditKind === 'stock' ? 'bg-[#003e7e] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  存量提交记录
                </button>
                <button
                  type="button"
                  aria-pressed={auditKind === 'future'}
                  onClick={() => setAuditKind('future')}
                  className={`rounded-md px-3 py-1.5 font-medium transition ${
                    auditKind === 'future' ? 'bg-[#003e7e] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  未来供应记录
                </button>
              </div>
            ) : null}
            <p className="text-xs text-zinc-500">筛选仅影响下方流水，导出季度总表始终包含所选季度全部存量与未来供应数据。</p>
          </div>
          <div className="min-h-0 flex-1">
            {auditKind === 'future' && future ? future : history}
          </div>
        </div>
      )}
    </div>
  );
}
