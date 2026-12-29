import type { SystemConfig } from '@/src/lib/system-config/schema';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import { authorizeCriticalExport } from '@/src/utils/criticalExport';
import { logAction } from '@/src/utils/audit';
import { loadFutureSupply, loadReport, type createDirectoryReader } from './data';
import { futureSummaryRows, type Period, type Report } from './model';
import type { FutureSupplyReport, QuarterlyExportScope } from './workbook';

export interface UnifiedExportOptions {
  period: Period;
  scope?: QuarterlyExportScope;
  config?: SystemConfig;
  report?: Report;
  loadUsers?: ReturnType<typeof createDirectoryReader>;
  futureSupply?: FutureSupplyReport;
  isCurrent?: () => boolean;
}

export async function exportUnifiedQuarterlyWorkbook(options: UnifiedExportOptions): Promise<{
  filename: string;
  recordCount: number;
  scope: QuarterlyExportScope;
}> {
  const { period, scope = 'all', config = DEFAULT_SYSTEM_CONFIG, isCurrent } = options;
  const active = () => (isCurrent ? isCurrent() : true);
  const [report, futureSupply, workbookModule, { default: saveAs }] = await Promise.all([
    options.report ? Promise.resolve(options.report) : loadReport(period, config, options.loadUsers),
    scope === 'grade_a'
      ? Promise.resolve(undefined)
      : (options.futureSupply ? Promise.resolve(options.futureSupply) : loadFutureSupply(period, config, options.loadUsers)),
    import('./workbook'),
    import('file-saver'),
  ]);
  const summaryRows = futureSupply && futureSummaryRows(report, futureSupply.rows);
  const exportSupply = futureSupply && summaryRows !== futureSupply.rows
    ? { ...futureSupply, summaryRows }
    : futureSupply;
  const bytes = await workbookModule.unifiedWorkbookBytes(report, exportSupply, scope);
  if (!active()) return { filename: '', recordCount: 0, scope };

  const stockCount = scope === 'grade_a'
    ? report.stockSummary.filter(r => r.grade === 'A').length
    : report.stockSummary.length;
  const latestCount = scope === 'grade_a'
    ? report.latest.filter(d => d.grade === 'A').length
    : report.latest.length;
  const rawCount = scope === 'grade_a'
    ? report.raw.filter(d => d.grade === 'A').length
    : report.raw.length + (futureSupply?.submissions?.length ?? 0);
  const futureCount = summaryRows?.length ?? 0;
  const count = stockCount + futureCount;
  const filename = scope === 'grade_a'
    ? `季度总表_${period.year}Q${period.quarter}_甲级.xlsx`
    : `季度总表_${period.year}Q${period.quarter}.xlsx`;
  await authorizeCriticalExport('EXPORT_DATA', 'quarterly_submissions', count);
  if (!active()) return { filename: '', recordCount: 0, scope };

  saveAs(
    new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename,
  );
  logAction(undefined, 'EXPORT_DATA', {
    export_type: 'quarterly_unified_workbook',
    export_scope: scope,
    record_count: count,
    stock_building_count: stockCount,
    latest_building_count: latestCount,
    future_supply_count: futureCount,
    raw_submission_count: rawCount,
    file_name: filename,
    year: period.year,
    quarter: period.quarter,
    baseline_year: report.previous.year,
    baseline_quarter: report.previous.quarter,
    export_mode: scope === 'grade_a' ? 'quarterly_grade_a_workbook' : 'quarterly_unified_workbook',
    snapshot_at: report.capturedAt,
    target_name: filename,
  });
  return { filename, recordCount: count, scope };
}
