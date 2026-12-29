'use client';
import { useDraftEntry } from '@/src/hooks/useDraftTarget';
import { AdminNavigationLink } from '../AdminSidebar';
import { Checklist, EditLink, PublishQuarter, QuarterOverview, useQuarterQuery } from './ReviewWorkspace';
import styles from './market.module.css';
import { evaluatePermission } from '@/src/lib/permissions';
import { usePermissionContext, useSystemConfig } from '@/src/lib/system-config/client';
import * as React from 'react';
import { Button } from '@/src/components/ui';
import { businessError } from '@/src/components/ui/businessError';
import { useSubmissionRead, type useSubmissionPeriod } from '../useSubmissionRead';
import { loadReport, type createDirectoryReader } from './data';
import { exportUnifiedQuarterlyWorkbook } from './exportQuarterlyWorkbook';
import { QuarterlyExcelActions } from './QuarterlyExcelActions';
import type { QuarterlyExportScope } from './workbook';
import { aggregate, difference, rateChange, formatNumber, formatRate, METHOD_NOTE, periodLabel, snapshotLabel, type Aggregate, type Report } from './model';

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
  const { query, navigate } = useQuarterQuery();
  const grade = report.markets.find(group => group.key === query.get('grade'))?.key ?? '';
  const setGrade = (key: string) => {
    if (key !== grade) navigate({ grade: key || null });
    setOpen('');
  };
  const rows = React.useMemo(() => {
    const group = report.markets.find(g => g.key === grade);
    if (group) return group.rows;
    const names = new Set([...report.latest, ...report.prior].map(d => d.submarket));
    return Array.from(names, name => {
      const current = aggregate(report.latest.filter(d => d.submarket === name));
      const previous = aggregate(report.prior.filter(d => d.submarket === name));
      return { name, current, previous, total: false,
        rentChange: rateChange(current.rent, previous.rent),
        vacancyChange: difference(current.vacancy, previous.vacancy) };
    }).sort((a,b) => b.current.count - a.current.count || a.name.localeCompare(b.name,'zh-CN'));
  }, [grade, report]);
  const before = 'Q' + report.previous.quarter;
  const now = 'Q' + report.period.quarter;
  const columns = ['商圈','已交',before + ' 租金',now + ' 租金',before + ' 空置率',now + ' 空置率'];
  const labels = ['商圈', '已交', ...['租金', '空置率'].flatMap(metric =>
    [report.previous, report.period].map(period => periodLabel(period) + metric))];
  return (
    <section className={styles.paper} aria-label="北京办公市场">
      <div className={styles.tools}>
        <h3>北京办公市场</h3>
        <div className={styles.tabs}>
          <button type="button" aria-pressed={!grade} onClick={() => setGrade('')}>全部</button>
          {report.markets.map(group => (
            <button type="button" key={group.key} aria-pressed={grade === group.key}
              onClick={() => setGrade(group.key)}>
              <span>{group.label}</span>{group.key === 'A' && '（含超甲）'}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.tally}>
        <span>全市净有效租金 <strong>{formatNumber(report.city.current.rent)}</strong> 元/㎡/月</span>
        <span>全市空置率 <strong>{formatRate(report.city.current.vacancy)}</strong></span>
      </div>
      <table className={styles.table}>
        <thead><tr>{columns.map((c, i) => <th aria-label={labels[i]} scope="col" key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.map(row => {
            const id = grade + '/' + row.name;
            const expanded = open === id;
            const buildings = expanded ? report.latest.filter(d => (!grade || d.grade === grade) && d.submarket === row.name) : [];
            return (
              <React.Fragment key={id}>
                <tr className={row.total ? styles.totalRow : ''}>
                  <th scope="row">
                    {row.total ? row.name : (
                      <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? '' : id)}>
                        {row.name}<span aria-hidden>{expanded ? ' −' : ' +'}</span>
                      </button>
                    )}
                  </th>
                  <td>{row.current.count}</td>
                  <td data-period={before} title={sampleTitle(row.previous,'rent')}>{formatNumber(row.previous.rent)}</td>
                  <td data-period={now} title={sampleTitle(row.current,'rent')}>{formatNumber(row.current.rent)}</td>
                  <td title={sampleTitle(row.previous,'vacancy')}>{formatRate(row.previous.vacancy)}</td>
                  <td title={sampleTitle(row.current,'vacancy')}>{formatRate(row.current.vacancy)}</td>
                </tr>
                {expanded && (
                  <tr>
                    <td colSpan={6} className={styles.detail}>
                      <div className={styles.tally}>
                        <span>上季 {row.previous.count} 栋</span>
                        <span>租金环比 <DeltaChip value={row.rentChange} formatted={formatRate(row.rentChange,true)} /></span>
                        <span>空置率变化 <DeltaChip value={row.vacancyChange} formatted={formatRate(row.vacancyChange,true,true) + ' 个百分点'} /></span>
                      </div>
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
      <details className="mt-3 text-sm text-slate-600">
        <summary className="cursor-pointer py-2">统计口径 · 截至 {snapshotLabel(report.capturedAt)}</summary>
        <p>{METHOD_NOTE}</p>
        <p>北京整体 · 已交 {report.city.current.count} 栋 / 在跟 {report.city.trackedCount} 栋，租金环比 {formatRate(report.city.rentChange,true)}，空置率变化 {formatRate(report.city.vacancyChange,true,true)} 个百分点。</p>
      </details>
    </section>
  );
}

export function QuarterlyReportPanel({
  period,
  history,
  future,
  reportRef,
  loadUsers,
  hideExportButton = false,
  revision = 0,
  onRefresh,
}: {
  period: PeriodControl;
  history: React.ReactNode;
  future?: React.ReactNode;
  reportRef?: React.RefObject<Report | null>;
  loadUsers?: ReturnType<typeof createDirectoryReader>;
  hideExportButton?: boolean;
  revision?: number;
  onRefresh?: () => void;
}) {
  const { query, href, navigate } = useQuarterQuery();
  const view = query.get('view') === 'audit' ? 'audit' : 'market';
  const auditKind = query.get('kind') === 'future' ? 'future' : 'stock';
  const viewChanges = (target: 'market' | 'audit') => ({
    section: 'submissions', tab: 'review', view: target === 'audit' ? 'audit' : null, grade: null,
    ...(target === 'market' ? { kind: null, userId: null, filter: null, q: null, log: null } : {}),
  });
  const [refresh, setRefresh] = React.useState(0);
  const { year, quarter, configured } = period;
  useDraftEntry('quarterlyRestore', target => {
    const [y, q, kind] = target.parts;
    if (String(year) !== y || String(quarter) !== q || (kind !== 'stock' && kind !== 'future')) return false;
    navigate({ ...viewChanges('audit'), kind: kind === 'future' ? 'future' : null }, true, true);
    return true;
  });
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

  const key = JSON.stringify([year, quarter, refresh, revision, config.submarket_order, config.anomaly_thresholds]);
  const read = useSubmissionRead(key, () => loadReport({ year, quarter }, config, loadUsers), !configured.loading);
  React.useLayoutEffect(() => {
    if (!reportRef) return;
    reportRef.current = allowed && !configured.loading && !read.error ? read.data ?? null : null;
    return () => { reportRef.current = null; };
  }, [reportRef, allowed, configured.loading, read.data, read.error]);
  const [exportState, setExportState] = React.useState<{ key: string; busy: boolean; error?: string }>({ key, busy: false });
  // Returning to a previous quarter must not revive its cancelled export.
  if (exportState.key !== key) setExportState({ key, busy: false });
  const reviewControl = React.useRef<{ showErrors: () => void }>(null);
  const generation = React.useRef(0);
  const busyKey = React.useRef<string | null>(null);
  React.useEffect(() => () => {
    generation.current++;
    busyKey.current = null;
  }, [key]);
  const exporting = exportState.key === key && exportState.busy;
  const error = exportState.key === key ? exportState.error : undefined;

  async function handleExport(scope: QuarterlyExportScope = 'all') {
    const report = read.data;
    if (!report || read.loading || read.error || busyKey.current === key) return;
    const request = ++generation.current;
    busyKey.current = key;
    setExportState({ key, busy: true });
    try {
      await exportUnifiedQuarterlyWorkbook({
        period: { year, quarter },
        scope,
        config,
        report,
        isCurrent: () => generation.current === request,
      });
      if (generation.current === request) setExportState({ key, busy: false });
    } catch (cause) {
      if (generation.current === request) {
        setExportState({ key, busy: false, error: businessError(cause, '导出失败，请重试') });
      }
    } finally {
      if (generation.current === request) busyKey.current = null;
    }
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <div className="mb-4 flex shrink-0 flex-wrap items-center gap-2">
        <div className={styles.tabs} role="tablist" aria-label="核查数据视图">
          <AdminNavigationLink
            href={href(viewChanges('market'))}
            selected={view === 'market'}
            navigate={() => navigate(viewChanges('market'))}
            role="tab"
            aria-selected={view === 'market'}
            className={`inline-flex min-h-11 items-center rounded-lg px-3.5 py-1.5 text-[13.5px] max-sm:min-h-11 ${
              view === 'market' ? 'bg-white font-semibold text-[#003e7e] shadow-sm' : 'font-medium text-[#4a607a] hover:text-[#0f1e33]'
            }`}
          >
            核查与市场看板
          </AdminNavigationLink>
          <AdminNavigationLink
            href={href(viewChanges('audit'))}
            selected={view === 'audit'}
            navigate={() => navigate(viewChanges('audit'))}
            role="tab"
            aria-label="提交流水与修改痕迹"
            aria-selected={view === 'audit'}
            className={`inline-flex min-h-11 items-center rounded-lg px-3.5 py-1.5 text-[13.5px] max-sm:min-h-11 ${
              view === 'audit' ? 'bg-white font-semibold text-[#003e7e] shadow-sm' : 'font-medium text-[#4a607a] hover:text-[#0f1e33]'
            }`}
          >
            提交记录
          </AdminNavigationLink>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={onRefresh ?? reload} disabled={read.loading || configured.loading || exporting}>
            刷新
          </Button>
          {!hideExportButton ? (
            <QuarterlyExcelActions
              exportOnly
              onExport={handleExport}
              exporting={exporting}
              exportDisabled={!read.data || read.loading || !!read.error}
            />
          ) : null}
        </div>
      </div>

      {error ? <p role="alert" className="mb-2 text-sm text-red-700">{error}</p> : null}
      {read.error ? (
        <p role="alert" className="mb-2 text-sm text-red-700">
          数据读取失败：{businessError(read.error, '请稍后重试')}{' '}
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
              {allowed && <PublishQuarter onErrors={() => reviewControl.current?.showErrors()} report={read.data} refresh={reload} />}
              <div className={styles.split}>
                <MarketDashboard report={read.data} />
                <Checklist control={reviewControl} report={read.data} />
              </div>
            </React.Fragment>
          ) : null}
        </div>
      ) : (
        <div key={year + 'Q' + quarter} className="flex min-h-0 flex-1 flex-col overflow-auto" role="tabpanel" aria-label="提交流水与修改痕迹">
          {allowed && period.ready && <QuarterOverview quarterKey={year + 'Q' + quarter} revision={key} />}
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
            {future ? (
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                <AdminNavigationLink
                  href={href({ kind: null, log: null })}
                  navigate={() => navigate({ kind: null, log: null })}
                  selected={auditKind === 'stock'}
                  aria-current={auditKind === 'stock' ? 'page' : undefined}
                  className={`inline-flex min-h-11 items-center rounded-md px-3 py-1.5 font-medium transition ${
                    auditKind === 'stock' ? 'bg-[#003e7e] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  存量提交记录
                </AdminNavigationLink>
                <AdminNavigationLink
                  href={href({ kind: 'future', log: null })}
                  navigate={() => navigate({ kind: 'future', log: null })}
                  selected={auditKind === 'future'}
                  aria-current={auditKind === 'future' ? 'page' : undefined}
                  className={`inline-flex min-h-11 items-center rounded-md px-3 py-1.5 font-medium transition ${
                    auditKind === 'future' ? 'bg-[#003e7e] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  未来供应记录
                </AdminNavigationLink>
              </div>
            ) : null}
            <p className="text-xs text-zinc-500">筛选仅影响下方流水，导出季度总表始终包含所选季度全部存量与未来供应数据。</p>
          </div>
          <div className="flex min-h-[32rem] flex-1 flex-col">
            {auditKind === 'future' && future ? future : history}
          </div>
        </div>
      )}
    </div>
  );
}
