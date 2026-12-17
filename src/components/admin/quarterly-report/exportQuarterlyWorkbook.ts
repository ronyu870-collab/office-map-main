import type { SystemConfig } from '@/src/lib/system-config/schema';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';
import { authorizeCriticalExport } from '@/src/utils/criticalExport';
import { logAction } from '@/src/utils/audit';
import { loadFutureSupply, loadReport } from './data';
import type { Period, Report } from './model';
import type { FutureSupplyReport } from './workbook';

export interface UnifiedExportOptions {
  period: Period;
  config?: SystemConfig;
  report?: Report;
  futureSupply?: FutureSupplyReport;
  isCurrent?: () => boolean;
}

export async function exportUnifiedQuarterlyWorkbook(options: UnifiedExportOptions): Promise<{
  filename: string;
  recordCount: number;
}> {
  const { period, config = DEFAULT_SYSTEM_CONFIG, isCurrent } = options;
  const active = () => (isCurrent ? isCurrent() : true);
  const [report, futureSupply, workbookModule, { default: saveAs }] = await Promise.all([
    options.report ? Promise.resolve(options.report) : loadReport(period, config),
    options.futureSupply ? Promise.resolve(options.futureSupply) : loadFutureSupply(period, config),
    import('./workbook'),
    import('file-saver'),
  ]);
  const bytes = await workbookModule.unifiedWorkbookBytes(report, futureSupply);
  if (!active()) return { filename: '', recordCount: 0 };

  const count = report.stockSummary.length + futureSupply.rows.length;
  const filename = `季度总表_${period.year}Q${period.quarter}.xlsx`;
  await authorizeCriticalExport('EXPORT_DATA', 'quarterly_submissions', count);
  if (!active()) return { filename: '', recordCount: 0 };

  saveAs(
    new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename,
  );
  logAction(undefined, 'EXPORT_DATA', {
    export_type: 'quarterly_unified_workbook',
    record_count: count,
    stock_building_count: report.stockSummary.length,
    latest_building_count: report.latest.length,
    future_supply_count: futureSupply.rows.length,
    raw_submission_count: report.raw.length + (futureSupply.submissions?.length ?? 0),
    file_name: filename,
    year: period.year,
    quarter: period.quarter,
    baseline_year: report.previous.year,
    baseline_quarter: report.previous.quarter,
    export_mode: 'quarterly_unified_workbook',
    snapshot_at: report.capturedAt,
    target_name: filename,
  });
  return { filename, recordCount: count };
}
