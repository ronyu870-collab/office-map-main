import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { leasePeriod } from '../leaseTableQuery';
import { aggregateTeamWeeks, calculateTeamWeeks } from '../teamMonitoringStats';
import { parseLeasePaste } from '../parseLeasePaste';
import { getAvailableLeasePeriods, mapLeaseRecordToFormDefaults } from '../leaseEntryModel';
import { LEASE_EXPORT_COLUMNS, buildLeaseExportRows } from '../leaseExport';

describe('租赁成交期间一致性', () => {
  it('个人记录和重复提示都拆分成交年份与成交季度', () => {
    const page = readFileSync('src/app/lease-submission/page.tsx', 'utf8');
    const form = readFileSync(
      'src/app/lease-submission/components/LeaseTransactionWorkspaceForm.tsx',
      'utf8',
    );

    expect(page).toContain("'成交年份','成交季度'");
    expect(page).toContain("{item.transaction_year || '-'}");
    expect(page).toContain("{item.transaction_quarter || '-'}");
    expect(form).toContain('current.transaction_year,item.transaction_year');
    expect(form).toContain('current.transaction_quarter,item.transaction_quarter');
  });

  it('导出仍然把成交年份紧邻放在成交季度之前', () => {
    const keys = LEASE_EXPORT_COLUMNS.map((column) => column.key);
    const yearIndex = keys.indexOf('transaction_year');
    const quarterIndex = keys.indexOf('transaction_quarter');

    expect(yearIndex).toBeGreaterThanOrEqual(0);
    expect(quarterIndex).toBe(yearIndex + 1);

    const rows = buildLeaseExportRows([
      { transaction_year: 2026, transaction_quarter: 'Q3' },
    ]);
    const header = rows[0];
    const row = rows[1];

    expect(row[header.indexOf('成交年份')]).toBe(2026);
    expect(row[header.indexOf('成交季度')]).toBe('Q3');
  });
});

it.each([[2000,'Q1'],[2023,'Q2'],[2024,'Q4'],[2025,'Q1'],[2050,'Q4']] as const)('粘贴、回填和导出保留 %i %s', (transaction_year, transaction_quarter) => {
  const period = { transaction_year, transaction_quarter };
  const pasted = parseLeasePaste('成交季度：' + transaction_year + transaction_quarter, []);
  expect(pasted.values.find(item => item.field === 'period')?.value).toBe(transaction_year + transaction_quarter);
  const defaults = mapLeaseRecordToFormDefaults({company:'甲',new_building:'乙',submitter_id:'u',submitter_name:'经纪人',...period});
  expect(defaults).toMatchObject(period);
  const { years, quarters } = getAvailableLeasePeriods(new Date(2026, 11, 25), defaults.transaction_year);
  expect(years.slice(0, 3)).toEqual([2026, 2025, 2024]);
  expect(years.filter(year => year === transaction_year)).toHaveLength(1);
  expect(quarters).toContain(transaction_quarter);
  const [header, row] = buildLeaseExportRows([period]);
  expect(row[header.indexOf('成交年份')]).toBe(transaction_year);
  expect(row[header.indexOf('成交季度')]).toBe(transaction_quarter);
});

it('历史补录按原季度查询，团队工作量按实际提交周计数', () => {
  const row = {company:'甲', new_building:'乙', submitter_id:'u', submitter_name:'经纪人',
    transaction_year:2023, transaction_quarter:'Q2', created_at:'2026-12-23T06:00:00Z'};
  const {weeks, currentWeekNumber} = calculateTeamWeeks(new Date(2026,11,24));
  const [broker] = aggregateTeamWeeks([{user_id:'u', name:'经纪人'}], [row], weeks, currentWeekNumber);
  expect(leasePeriod(row)).toBe('2023Q2');
  expect(broker.totalSubmitted).toBe(1);
  expect(broker.weeklyData.get(currentWeekNumber)).toBe(1);
});
