import { describe, expect, it } from 'vitest';
import { CORE_TABLE_CONFIGS } from '../../tableConfigs';
import { leaseRevisionPatch, recordPayload } from '../recordModel';
import { getGridReadPlan } from '../gridReadPlan';

const TABLES = ['building_metrics', 'building_current_data', 'lease_transactions'];

describe('admin grid projected field contract', () => {
  it.each(TABLES)('%s retains all displayed, editable, reference, and concurrency fields', tableName => {
    const config = CORE_TABLE_CONFIGS.find(item => item.table === tableName)!;
    expect(config).toBeDefined();
    const plan = getGridReadPlan(tableName)!;
    expect(plan).not.toBeNull();
    const columns = new Set(plan.columns.split(','));
    const required = [
      ...config.cols.map(column => column.sourceKey ?? column.key),
      ...(config.uploadMatchKeys ?? []),
      plan.tieBreaker,
      ...(Array.isArray(config.orderBy) ? config.orderBy.map(column => column.col) : config.orderBy ? [config.orderBy] : []),
    ].filter((column): column is string => typeof column === 'string');
    for (const column of required) expect(columns.has(column)).toBe(true);
    expect(columns.has('updated_at')).toBe(true);
  });
});

it('管理表格读取起租信息和行业，编辑时四列均只读', () => {
  const config = CORE_TABLE_CONFIGS.find(item => item.table === 'lease_transactions')!;
  const columns = getGridReadPlan(config.table)!.columns.split(',');
  const values = { industry: '', sub_industry: '银行', lease_start_month: '2027-01-01', is_lease_start_unknown: false };
  expect(leaseRevisionPatch({industry: '', sub_industry: '银行', area_sqm: 70})).toEqual({area_sqm: 70});
  const { payload } = recordPayload(config, values);
  for (const key of Object.keys(values)) {
    expect(columns).toContain(key);
    expect(config.cols.find(col => col.key === key)?.readOnly).toBe(true);
    expect(payload).not.toHaveProperty(key);
  }
});
