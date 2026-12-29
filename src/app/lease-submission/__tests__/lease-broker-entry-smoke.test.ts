import { describe, expect, it } from 'vitest';

import { formatLeaseStartMonth, leaseMonthToDate, getAvailableLeasePeriods } from '../leaseEntryModel';
import { createLeaseTransactionSchema, leaseTransactionSchema } from '../schemas/leaseTransactionSchema';

const validBrokerEntry = {
  company: '测试企业',
  new_building: '测试大厦',
  floor_info: 'A座',
  floor: '15',
  transaction_year: 2026,
  transaction_quarter: 'Q2',
  area_sqm: 500,
  effective_rent: 135,
  face_rent: 150,
  enterprise_type: '外企',
  lease_start_month: '2027-01',
  demand_type: '新租',
  sub_market: 'CBD',
  district: '朝阳区',
  building_grade: '甲级',
  is_manual_building: false,
  is_manual_old_building: false,
  is_face_rent_estimated: false,
  is_effective_rent_estimated: false,
};

describe('Lease broker entry smoke contract', () => {
  it('accepts a normal broker lease entry without changing business enum values', () => {
    const result = leaseTransactionSchema.safeParse(validBrokerEntry);
    expect(result.success).toBe(true);
    if (!result.success) return;

    expect(result.data.transaction_quarter).toBe('Q2');
    expect(result.data.enterprise_type).toBe('外企');
    expect(result.data.demand_type).toBe('新租');
    expect(result.data.building_grade).toBe('甲级');
    expect(result.data.area_sqm).toBe(500);
    expect(result.data.face_rent).toBe(150);
    expect(result.data.effective_rent).toBe(135);
  });

  it('rejects a translated or malformed quarter value so Q1-Q4 stays the database contract', () => {
    const translatedQuarter = leaseTransactionSchema.safeParse({
      ...validBrokerEntry,
      transaction_quarter: '第2季度',
    });
    const malformedQuarter = leaseTransactionSchema.safeParse({
      ...validBrokerEntry,
      transaction_quarter: '2026Q2',
    });

    expect(translatedQuarter.success).toBe(false);
    expect(malformedQuarter.success).toBe(false);
  });

  it('keeps the period selector output in professional Q notation', () => {
    const { quarters } = getAvailableLeasePeriods(new Date('2026-05-15T12:00:00+08:00'), 2026);
    expect(quarters.length).toBeGreaterThan(0);
    expect(quarters.every((quarter) => /^Q[1-4]$/.test(quarter))).toBe(true);
  });

  it('still enforces broker-facing required fields', () => {
    const result = leaseTransactionSchema.safeParse({
      ...validBrokerEntry,
      company: '',
      new_building: '',
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    const paths = result.error.issues.map((issue) => issue.path.join('.'));
    expect(paths).toContain('company');
    expect(paths).toContain('new_building');
  });
});

it('起租时间按月存储，未采集与明确未知分开显示', () => {
  expect(leaseMonthToDate('2027-01')).toBe('2027-01-01');
  expect(formatLeaseStartMonth('2027-01-01')).toBe('2027年1月');
  expect(formatLeaseStartMonth(null,true)).toBe('未知');
  expect(formatLeaseStartMonth(null,false)).toBe('—');
  const blank = {...validBrokerEntry, lease_start_month:''};
  expect(leaseTransactionSchema.safeParse(blank).success).toBe(false);
  expect(createLeaseTransactionSchema(true).safeParse(blank).success).toBe(true);
  expect(leaseTransactionSchema.safeParse({...blank,is_lease_start_unknown:true}).success).toBe(true);
  for (const month of ['2027-', '2027-13', '2027-1', '2027-01-01']) {
    expect(leaseTransactionSchema.safeParse({...blank,lease_start_month:month}).success).toBe(false);
  }
});

it.each(['新租', '续租', '扩租', '未知'])('切换到%s后，隐藏的搬迁字段不再阻断保存或随表单提交', demand_type => {
  const stale = {
    ...validBrokerEntry, old_address: '甲'.repeat(301), old_sub_market: 'CBD',
    old_district: '朝阳区', old_building_grade: '过时等级', relocation_area_change: '面积不变',
    is_manual_old_building: true,
  };
  expect(leaseTransactionSchema.safeParse({ ...stale, demand_type: '搬迁' }).success).toBe(false);
  expect(leaseTransactionSchema.parse({ ...stale, demand_type })).toMatchObject({
    old_address: null, old_sub_market: null, old_district: null, old_building_grade: null,
    relocation_area_change: null, is_manual_old_building: false,
  });
});
