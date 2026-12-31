import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, calls: [] as string[], fail: '' }));
vi.mock('@/src/services/supabaseClient', () => ({ supabase: {
  from(table: string) {
    mock.calls.push(`from:${table}`);
    const filters: Array<(r: Record<string, unknown>) => boolean> = [];
    const q = {
      select(_fields: string, options?: { count: string }) {
        if (table === 'future_supplies') mock.calls.push(_fields);
        if (options?.count === 'exact') mock.calls.push(table + ':count');
        return q;
      },
      eq(key: string, value: unknown) { mock.calls.push(`${table}:eq:${key}:${value}`); filters.push(r => r[key] === value); return q; },
      not(key: string, _op: string, value: unknown) { filters.push(r => r[key] !== value); return q; },
      lte(key: string, value: string) { mock.calls.push(`${table}:lte:${key}`); filters.push(r => Date.parse(String(r[key])) <= Date.parse(value)); return q; },
      order(key: string) { mock.calls.push(`${table}:order:${key}`); return q; },
      async range(from: number, to: number) {
        mock.calls.push(`${table}:range:${from}`);
        if (mock.fail === table) return { data: null, error: { message: 'synthetic read failure' } };
        const rows = (mock.tables[table] ?? []).filter(r => filters.every(f => f(r)));
        return { data: rows.slice(from, Math.min(to + 1, from + 73)), error: null }; // Server cap smaller than the requested page.
      },
    };
    return q;
  },
} }));
import { createDirectoryReader, loadFutureSupply, loadReport } from './data';
import { DEFAULT_SYSTEM_CONFIG } from '@/src/lib/system-config/defaults';

beforeEach(() => { mock.tables = {}; mock.calls = []; mock.fail = ''; });
describe('quarterly report reads', () => {
  it('reads all pages beyond 1000 rows and uses the immediate previous metrics quarter without person filters', async () => {
    mock.tables.buildings = Array.from({ length: 1101 }, (_, i) => ({ id: `b${i}`, name: `测试${i}`, grade: 'A', submarket: 'CBD' }));
    mock.tables.quarterly_submissions = mock.tables.buildings.map((b, i) => ({ id: `s${i}`, building_id: b.id, record_year: 2026, record_quarter: 1, created_at: '2026-01-01T00:00:00Z', total_area: 100, net_effective_rent: 100, vacant_area: 10 }));
    mock.tables.building_metrics = mock.tables.buildings.map((b, i) => ({ id: i + 1, building_id: b.id, record_year: 2025, record_quarter: 4, created_at: '2025-12-31T00:00:00Z', total_area: 100, net_effective_rent: 125, vacant_area: 10 }));
    const report = await loadReport({ year: 2026, quarter: 1 });
    expect(mock.calls.filter(c => c === 'quarterly_submissions:count')).toHaveLength(1);
    expect(report.raw).toHaveLength(1101); expect(report.latest).toHaveLength(1101);
    expect(report.markets[0].rows[0].previous.count).toBe(1101);
    expect(mock.calls).toContain('building_metrics:eq:record_year:2025');
    expect(mock.calls).toContain('building_metrics:eq:record_quarter:4');
    expect(mock.calls).toContain('quarterly_submissions:range:73');
    expect(mock.calls.some(c => /eq:(user_id|is_active|tracking_scope|building_id)/.test(c))).toBe(false);
    expect(mock.calls).toContain('quarterly_submissions:lte:created_at');
    expect(mock.calls.some(c => c.includes('update_drafts'))).toBe(false);
  });
  it('keeps unpublished history out of both comparisons in the editor', async () => {
    mock.tables.building_metrics = [
      { id: 1, building_id: 'b1', record_year: 2026, record_quarter: 3, created_at: '2026-09-30T00:00:00Z', is_draft: true },
      { id: 2, building_id: 'b2', record_year: 2026, record_quarter: 3, created_at: '2026-09-30T00:00:00Z', is_draft: null },
      { id: 3, building_id: 'b3', record_year: 2025, record_quarter: 4, created_at: '2025-12-30T00:00:00Z', is_draft: true },
    ];
    const report = await loadReport({ year: 2026, quarter: 4 }, undefined, undefined, undefined, 'formal');
    expect(report.prior.map(d => d.source.id)).toEqual([2]);
    expect(report.yoy).toHaveLength(0);
  });
  it('propagates a baseline read failure rather than exporting fabricated blank or zero history', async () => {
    mock.fail = 'building_metrics';
    await expect(loadReport({ year: 2026, quarter: 3 })).rejects.toThrow('synthetic read failure');
  });
});

it('reads the selected future submissions, retains unsubmitted tracked projects and uses configured order', async () => {
  const period = {year:2026,quarter:4};
  const current = {record_year:2026,record_quarter:4};
  mock.tables.future_supplies = [
    {id:'a',name:'甲',submarket:'CBD',grade:'P',launch_year:'2027',launch_quarter:'H1'},
    {id:'b',buildingId:'stock-b',name:'乙',submarket:'金融街',grade:'A',is_entered_market:true},
    {id:'c',name:'丙',submarket:'金融街',grade:'A',is_entered_market:true},
  ];
  mock.tables.future_supply_assignments = [{...current,future_supply_id:'a',user_id:'u',user_name:'负责人甲'}];
  mock.tables.future_supply_submissions = [
    {...current,id:'01',future_supply_id:'b',created_at:'2026-11-01T00:00:00Z',asking_rent:100},
    {...current,id:'02',future_supply_id:'b',created_at:'2026-11-02T00:00:00Z',asking_rent:200,owner_user_name:'负责人乙'},
    {...current,record_year:2025,id:'03',future_supply_id:'c',created_at:'2025-11-03T00:00:00Z'},
  ];
  const result = await loadFutureSupply(period,{...DEFAULT_SYSTEM_CONFIG,submarket_order:{...DEFAULT_SYSTEM_CONFIG.submarket_order,A:['金融街','CBD']}});
  expect(result.rows.map(r=>[r.id,r.responsible,r.submission?.asking_rent])).toEqual([['b','负责人乙',200],['a','负责人甲',undefined]]);
  expect(mock.calls).toContainEqual(expect.stringContaining('buildingId:building_id'));
  expect(result.rows[0].buildingId).toBe('stock-b');
  expect(result.submissions).toHaveLength(2);
});

it('shares only concurrent directory requests within one manager and retries failures', async () => {
  const users = createDirectoryReader();
  const period = { year: 2026, quarter: 3 };
  mock.fail = 'user_roles';
  const first = users();
  expect(users()).toBe(first);
  await expect(first).rejects.toThrow('synthetic read failure');
  mock.fail = '';
  await Promise.all([loadReport(period, undefined, users), loadFutureSupply(period, undefined, users)]);
  expect(mock.calls.filter(c => c === 'from:user_roles')).toHaveLength(2);
  await Promise.all([users(), createDirectoryReader()()]);
  expect(mock.calls.filter(c => c === 'from:user_roles')).toHaveLength(4);
});
