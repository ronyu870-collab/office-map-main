import type { QuarterlyCoverage } from '../../intelligence/query/quarterlySources';

export const syntheticQ3: QuarterlyCoverage = {
  version: 'quarterly-source-coverage/1', permission_revision: 'a'.repeat(64), year: 2026, quarter: 3,
  fields: ['netEffectiveRent', 'totalArea'], read_at: '2026-11-20T00:00:00Z', database_snapshot: '1:2:', catalog_buildings: 36,
  formal: { source: 'building_metrics', rows: 3, buildings: 3, valid_buildings: 2, unlocked_rows: 2, draft_rows: 1,
    incomplete_lock_evidence: 0, locked_draft_conflicts: 0, duplicate_metric_rows: 0 },
  submitted: { source: 'quarterly_submissions', rows: 69, buildings: 36, latest_rows: 36, superseded_rows: 33,
    latest_field_complete: 36, zero_area_latest: 0, missing_rent_latest: 0, submitted_outside_calendar_quarter: 0 },
  overlap: { buildings: 2, conflicting_values: 1 },
};
