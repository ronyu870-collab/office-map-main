import { describe, expect, it } from 'vitest';

import type { LeaseTransaction } from '@/src/types/lease-transaction';
import { currentLeasePeriod, matchesLeasePeriod, dbGradeToFormGrade, getAvailableLeasePeriods, mapLeaseRecordToFormDefaults } from './leaseEntryModel';

it('允许补录所有有效年份和季度，仍按自然季度检查成交日期', () => {
  const now = new Date(2026,11,15);
  const periods = getAvailableLeasePeriods(now);
  expect(periods.years).toEqual([
    ...Array.from({ length: 27 }, (_, i) => 2026 - i),
    ...Array.from({ length: 24 }, (_, i) => 2027 + i),
  ]);
  expect(getAvailableLeasePeriods(new Date(2027, 0, 1), 2024).years.slice(0, 4)).toEqual([2027, 2026, 2025, 2024]);
  expect(getAvailableLeasePeriods(new Date(2000, 0, 1)).years[0]).toBe(2000);
  expect(getAvailableLeasePeriods(new Date(2050, 11, 31)).years.at(-1)).toBe(2000);
  for (const year of periods.years) expect(getAvailableLeasePeriods(now, year).quarters).toEqual(['Q1','Q2','Q3','Q4']);
  for (const year of [1999, 2051, 2024.5]) expect(getAvailableLeasePeriods(now, year).quarters).toEqual([]);
  expect(matchesLeasePeriod('2026-04-01',2026,'Q2')).toBe(true);
  expect(matchesLeasePeriod('2026-07-01',2026,'Q2')).toBe(false);
  expect(matchesLeasePeriod('2026-04-31',2026,'Q2')).toBe(false);
  expect(matchesLeasePeriod(null,2026,'Q2')).toBe(true);
});

describe('lease entry model', () => {
  it('maps an existing record without dropping transaction fields', () => {
    const record: LeaseTransaction = {
      id: 'lease-1',
      company: 'Acme',
      enterprise_type: '外企',
      industry: 'Technology',
      sub_industry: 'Software',
      demand_type: '搬迁',
      relocation_area_change: '扩大面积',
      new_building: 'Tower A',
      floor_info: 'A座',
      floor: '15',
      sub_market: 'CBD',
      district: '朝阳区',
      building_grade: 'A',
      old_address: 'Tower B',
      old_sub_market: '燕莎',
      old_district: '朝阳区',
      old_building_grade: 'B',
      area_sqm: 1200,
      face_rent: 180,
      effective_rent: 165,
      lease_term_months: 36,
      rent_free_months: 3,
      fit_out_months: 2,
      transaction_year: 2026,
      transaction_quarter: 'Q3',
      remarks: 'Existing note',
      submitter_id: 'u1',
      submitter_name: 'Broker',
    };

    const defaults = mapLeaseRecordToFormDefaults(record);
    expect(defaults.company).toBe('Acme');
    expect(defaults.building_grade).toBe('甲级');
    expect(defaults.old_building_grade).toBe('乙级');
    expect(defaults.area_sqm).toBe(1200);
    expect(defaults.transaction_quarter).toBe('Q3');
    expect(defaults.remarks).toBe('Existing note');
  });

  it('defaults a new entry to the current calendar quarter across year rollover', () => {
    expect(currentLeasePeriod(new Date(2025,11,31))).toEqual({transaction_year:2025, transaction_quarter:'Q4'});
    expect(currentLeasePeriod(new Date(2026,0,1))).toEqual({transaction_year:2026, transaction_quarter:'Q1'});
  });

  it('maps database building grades to the form vocabulary', () => {
    expect(dbGradeToFormGrade('P')).toBe('甲级');
    expect(dbGradeToFormGrade('BP')).toBe('产业园');
  });
});
