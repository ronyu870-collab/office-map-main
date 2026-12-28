import type { LeaseTransaction } from '@/src/types/lease-transaction';
import type { LeaseTransactionFormData } from './schemas/leaseTransactionSchema';

export function monthlyRent(value: number | undefined, unit: 'monthly' | 'daily') {
  const amount = value ?? 0;
  return unit === 'daily' ? amount * 365 / 12 : amount;
}

export function dbGradeToFormGrade(value: string | null | undefined): '' | '甲级' | '乙级' | '产业园' | '其他' {
  if (!value) return '';
  const normalized = value.trim().toUpperCase();
  if (normalized === 'A' || normalized === 'P' || normalized === '甲级') return '甲级';
  if (normalized === 'B' || normalized === '乙级') return '乙级';
  if (normalized === 'BP' || normalized === '产业园') return '产业园';
  return '其他';
}

export function matchesLeasePeriod(date?: string | null, year?: number | null, quarter?: string | null) {
  if (!date) return true;
  const parsed = new Date(date + 'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0,10) === date
    && parsed.getUTCFullYear() === year && 'Q' + (Math.floor(parsed.getUTCMonth()/3) + 1) === quarter;
}

export const FIRST_LEASE_YEAR = 2000;
export const LAST_LEASE_YEAR = 2050;
const allYears = Array.from({ length: LAST_LEASE_YEAR - FIRST_LEASE_YEAR + 1 }, (_, i) => FIRST_LEASE_YEAR + i);
const quarters = ['Q1', 'Q2', 'Q3', 'Q4'];

export function isLeaseYear(year: number) {
  return Number.isInteger(year) && year >= FIRST_LEASE_YEAR && year <= LAST_LEASE_YEAR;
}

export function currentLeasePeriod(now = new Date()) {
  return { transaction_year: now.getFullYear(), transaction_quarter: 'Q' + (Math.floor(now.getMonth() / 3) + 1) };
}

export function getAvailableLeasePeriods(now: Date, selectedYear = now.getFullYear()) {
  const current = now.getFullYear();
  const years = [
    ...allYears.filter(year => year <= current).reverse(),
    ...allYears.filter(year => year > current),
  ];
  return { years, quarters: isLeaseYear(selectedYear) ? quarters : [] };
}

export function mapLeaseRecordToFormDefaults(record: LeaseTransaction): Partial<LeaseTransactionFormData> {
  const validEnterpriseTypes = ['央国企', '外企', '民企', '其他'] as const;
  const enterpriseType = validEnterpriseTypes.includes(record.enterprise_type as (typeof validEnterpriseTypes)[number])
    ? record.enterprise_type as (typeof validEnterpriseTypes)[number]
    : undefined;

  return {
    company: record.company || '',
    suspected_company_fullname: record.suspected_company_fullname || '',
    enterprise_type: enterpriseType,
    lease_start_month: record.lease_start_month?.slice(0, 7) ?? '',
    is_lease_start_unknown: record.is_lease_start_unknown ?? false,
    demand_type: (record.demand_type as LeaseTransactionFormData['demand_type']) || undefined,
    relocation_area_change: (record.relocation_area_change as LeaseTransactionFormData['relocation_area_change']) || '',
    is_manual_building: record.is_manual_building || false,
    is_manual_old_building: record.is_manual_old_building || false,
    new_building: record.new_building || '',
    floor_info: record.floor_info || '',
    floor: record.floor || '',
    sub_market: record.sub_market || '',
    district: record.district || '',
    building_grade: dbGradeToFormGrade(record.building_grade),
    old_address: record.old_address || '',
    old_sub_market: record.old_sub_market || '',
    old_district: record.old_district || '',
    old_building_grade: record.old_building_grade === '未知' ? '未知' : dbGradeToFormGrade(record.old_building_grade),
    area_sqm: record.area_sqm ?? undefined,
    face_rent: record.face_rent ?? undefined,
    is_face_rent_estimated: record.is_face_rent_estimated === true,
    lease_term_months: record.lease_term_months ?? undefined,
    fit_out_months: record.fit_out_months ?? undefined,
    rent_free_months: record.rent_free_months ?? undefined,
    effective_rent: record.effective_rent ?? undefined,
    is_effective_rent_estimated: record.is_effective_rent_estimated === true,
    transaction_date: record.transaction_date ?? null,
    transaction_year: record.transaction_year ?? undefined,
    transaction_quarter: record.transaction_quarter || '',
    remarks: record.remarks || '',
  };
}

export const leaseMonthPattern = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/;

export function leaseMonthToDate(value?: string | null) {
  return value && leaseMonthPattern.test(value) ? value + '-01' : null;
}

export function formatLeaseStartMonth(value?: string | null, unknown?: boolean | null) {
  if (unknown) return '未知';
  const month = value?.slice(0, 7);
  if (!month || !leaseMonthPattern.test(month)) return '—';
  return month.slice(0, 4) + '年' + Number(month.slice(5)) + '月';
}
