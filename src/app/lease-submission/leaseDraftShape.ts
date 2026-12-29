import { z } from 'zod';
import type { LeaseTransactionDraftSnapshot } from '@/src/services/leaseTransactionDraftService';
import { FIELD_CONFIG } from './leaseTransactionChangeHistory';

// Legacy rows, session recovery copies and per-task backups cross the same
// untyped JSON boundary. Narrow them before any value reaches a form control.
const numeric = new Set(['area_sqm', 'face_rent', 'effective_rent', 'transaction_year',
  'lease_term_months', 'fit_out_months', 'rent_free_months']);
const names = [...FIELD_CONFIG.map(([name]) => name).filter(name => !['industry', 'sub_industry'].includes(name)),
  'is_lease_start_unknown'];
const units = z.enum(['monthly', 'daily']);
const uiSchema = z.object({
  isOnBehalf: z.boolean().default(false), behalfUserId: z.string().default(''),
  manualBuilding: z.boolean().default(false), manualOldBuilding: z.boolean().default(false),
  buildingLocked: z.boolean().default(false), oldBuildingLocked: z.boolean().default(false),
  faceRentUnit: units.default('monthly'), effectiveRentUnit: units.default('monthly'),
  floorInfoUnknown: z.boolean().default(false), floorUnknown: z.boolean().default(false),
  oldAddressUnknown: z.boolean().default(false), oldSubmarketUnknown: z.boolean().default(false),
  oldDistrictUnknown: z.boolean().default(false), oldGradeUnknown: z.boolean().default(false),
});

export function leaseDraftValues(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const values: Record<string, unknown> = {};
  for (const key of names) {
    if (!Object.hasOwn(input, key)) continue;
    const value = input[key];
    if (value == null) values[key] = value;
    else if (numeric.has(key)) {
      if (typeof value === 'string' && !value.trim()) values[key] = null;
      else if (typeof value === 'number' && Number.isFinite(value)) values[key] = value;
      else if (typeof value === 'string' && /^-?(?:\d+\.?\d*|\.\d+)$/.test(value.trim()) && Number.isFinite(Number(value))) {
        values[key] = Number(value);
      } else return null;
    } else if (key.startsWith('is_')) {
      if (typeof value !== 'boolean') return null;
      values[key] = value;
    } else if (typeof value === 'string') {
      values[key] = key === 'lease_start_month' && /^\d{4}-\d{2}-01$/.test(value) ? value.slice(0, 7) : value;
    } else return null;
  }
  return values;
}

export function parseLeaseDraft(raw: unknown): LeaseTransactionDraftSnapshot | null {
  const value = raw as Partial<LeaseTransactionDraftSnapshot> | null;
  if (value?.version !== 1) return null;
  const values = leaseDraftValues(value.values);
  const ui = uiSchema.safeParse(value.ui ?? {});
  if (!values || !ui.success) return null;
  if (value.ui?.manualBuilding == null && values.is_manual_building === true) ui.data.manualBuilding = true;
  if (value.ui?.manualOldBuilding == null && values.is_manual_old_building === true) ui.data.manualOldBuilding = true;
  return { version: 1, values, ui: ui.data };
}

export function leaseDraftDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T| |$)/.test(value) && Number.isFinite(Date.parse(value));
}
