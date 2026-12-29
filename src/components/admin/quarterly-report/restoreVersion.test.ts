import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  buildRestoreOverrideRow,
  commitRestoreVersion,
  computeLatestRowIds,
  defaultRestoreReason,
  diffRestoreMaster,
  diffSubmissionVersions,
  restoreTabForGrade,
} from './restoreVersion';
import type { MetricRow, SupplySubmission } from './model';

const submit = vi.hoisted(() => vi.fn());
vi.mock('@/src/services/adminSubmission', () => ({ adminSubmission: submit }));

const baseStock = (overrides: Partial<MetricRow> = {}): MetricRow => ({
  id: 'sub-1',
  building_id: '11111111-1111-4111-8111-111111111111',
  record_year: 2026,
  record_quarter: 3,
  created_at: '2026-10-10T01:00:00Z',
  total_area: 10000,
  asking_rent: 300,
  management_fee: 30,
  face_rent: 270,
  rent_free_period: 4,
  net_effective_rent: 240,
  vacant_area: 1000,
  vacancy_rate: 10,
  owner: '原业主集团',
  property_management: '仲量联行',
  notes: '原备注',
  actual_operator_name: '刘韵清',
  submission_source: 'self',
  ...overrides,
});

describe('single-building historical version restore', () => {
  it.each([undefined, null, 'invalid', '2026-02-31T09:30:00Z', 17])(
    '数量正确但缺少有效提交时间时不确认历史恢复 %#', async submitted_at => {
      const targetRow = baseStock();
      const options = {
        kind: 'stock', entityId: targetRow.building_id, tab: 'GradeA', period: { year: 2026, quarter: 3 },
        targetRow, latest: baseStock({id:'latest',asking_rent:320}), masterArea: 10000, reason: '恢复历史版本',
      } as const;
      submit.mockResolvedValueOnce({regular_count:1,future_count:0,submitted_at});
      await expect(commitRestoreVersion(options)).rejects.toThrow('恢复结果未确认');
    });

  it('computes only genuine field diffs between current latest and historical target', () => {
    const latest = baseStock({
      id: 'sub-2',
      created_at: '2026-10-10T02:00:00Z',
      asking_rent: 320,
      face_rent: '288.0',
      net_effective_rent: 256,
      owner: '误改业主',
      notes: '管理员误改',
      actual_operator_name: '管理员',
      submission_source: 'admin_override',
    });
    const historical = baseStock({
      id: 'sub-1',
      management_fee: '30.0', // numerically equal to 30 -> should NOT appear in diff
      notes: null,
    });

    const diffs = diffSubmissionVersions(latest, historical);
    expect(diffs.map(d => d.field)).toEqual(['asking_rent', 'face_rent', 'net_effective_rent', 'owner', 'notes']);
    expect(diffs.find(d => d.field === 'owner')).toMatchObject({ before: '误改业主', after: '原业主集团' });
    expect(diffs.find(d => d.field === 'notes')).toMatchObject({ before: '管理员误改', after: '空' });
  });

  it('previews only nonempty changes to the real master rather than the latest quarterly snapshot', () => {
    const master = { owner: '主档业主', property_management: '现物业' };
    expect(diffRestoreMaster(master, baseStock({ property_management: '  ' }))).toEqual([
      { field: 'owner', label: '业主', before: '主档业主', after: '原业主集团' },
    ]);
    expect(diffRestoreMaster(master, baseStock({ owner: ' 主档业主 ', property_management: null }))).toEqual([]);
    expect(diffRestoreMaster({ ...master, property_management: null }, baseStock({ owner: null }))).toEqual([
      { field: 'property_management', label: '物业公司', before: '空', after: '仲量联行' },
    ]);
  });

  it('builds an override payload with expected_id lock and explicit nulls so cleared fields restore cleanly', () => {
    const historical = baseStock({
      id: 'sub-1',
      notes: null,
      property_management: '  ',
    });
    const payload = buildRestoreOverrideRow('stock', historical.building_id, historical, 'sub-latest');
    expect(payload).toEqual({
      building_id: historical.building_id,
      expected_id: 'sub-latest',
      total_area: 10000,
      vacant_area: 1000,
      vacancy_rate: 10,
      asking_rent: 300,
      management_fee: 30,
      face_rent: 270,
      rent_free_period: 4,
      net_effective_rent: 240,
      owner: '原业主集团',
      property_management: null,
      notes: null,
    });

    const futureRow: SupplySubmission = {
      id: 'fsub-1',
      future_supply_id: '22222222-2222-4222-8222-222222222222',
      record_year: 2026,
      record_quarter: 3,
      created_at: '2026-10-10T01:00:00Z',
      total_area: 50000,
      asking_rent: 350,
      management_fee: 35,
      face_rent: 315,
      rent_free_period: 4,
      net_effective_rent: 280,
      vacant_area: 50000,
      owner: '未来业主',
      property_management: '未来物业',
      notes: '预计入市',
    };
    const futurePayload = buildRestoreOverrideRow('future', futureRow.future_supply_id, futureRow, 'fsub-2');
    expect(futurePayload.future_supply_id).toBe(futureRow.future_supply_id);
    expect(futurePayload.expected_id).toBe('fsub-2');
    expect(futurePayload.owner).toBe('未来业主');
  });

  it('重算存量空置率，主档无效时回退历史面积，超限阻止提交', () => {
    const row = baseStock({ vacancy_rate: 9 });
    const restore = (area: number) => buildRestoreOverrideRow('stock', row.building_id, row, 'latest', area);
    expect(restore(12000)).toMatchObject({ total_area: 12000, vacancy_rate: 8.33 });
    expect(buildRestoreOverrideRow('stock', row.building_id, { ...row, vacant_area: null }, 'latest', 12000))
      .toMatchObject({ total_area: 12000, vacancy_rate: null });
    expect(buildRestoreOverrideRow('stock', row.building_id, { ...row, vacant_area: 201 }, 'latest', 20000))
      .toMatchObject({ total_area: 20000, vacancy_rate: 1.01 });
    expect(restore(-1)).toMatchObject({ total_area: 10000, vacancy_rate: 10 });
    expect(restore(1000)).toMatchObject({ total_area: 1000, vacancy_rate: 100 });
    expect(() => restore(999)).toThrow(/超过主档面积/);
    expect(buildRestoreOverrideRow('future', 'f', row, 'latest', 80)).toMatchObject({ total_area: 10000, vacancy_rate: 9 });
  });

  it('identifies latest row per building/future project cleanly regardless of input order', () => {
    const ids = computeLatestRowIds(
      [
        baseStock({ id: 'a1', building_id: 'b-a', created_at: '2026-10-10T01:00:00Z' }),
        baseStock({ id: 'a2', building_id: 'b-a', created_at: '2026-10-10T03:00:00Z' }),
        baseStock({ id: 'b1', building_id: 'b-b', created_at: '2026-10-10T02:00:00Z' }),
      ],
      'stock',
    );
    expect([...ids].sort()).toEqual(['a2', 'b1']);
    expect(restoreTabForGrade('P')).toBe('GradeA');
    expect(restoreTabForGrade('B')).toBe('GradeB');
    expect(restoreTabForGrade('BP')).toBe('BP');
    expect(defaultRestoreReason(baseStock())).toContain('刘韵清');
  });

  it('syncs non-empty owner and property_management back to buildings, brochure, provenance, and future_supplies in the DB migration', () => {
    const sql = readFileSync('supabase/migrations/20261217202000_sync_quarterly_owner_pm_to_master.sql', 'utf8');
    expect(sql).toContain('private.sync_quarterly_owner_pm_to_master_v1');
    expect(sql).toContain('update public.buildings');
    expect(sql).toContain('update public.building_brochure_data');
    expect(sql).toContain('update public.building_field_provenance');
    expect(sql).toContain('update public.future_supplies');
    expect(sql).toContain('create or replace function public.submit_quarterly_batch_v2');
    expect(sql).toContain('create or replace function public.submit_quarterly_admin_override_v1');
    expect(sql).toContain("'master_synced_fields',master_synced");
  });
});
