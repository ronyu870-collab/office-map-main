import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_QUARTERLY_EXEMPT_SUBMARKETS, defaultQuarterlyReportingEnabled } from './quarterlyScope';

describe('quarterly reporting scope defaults and migration contract', () => {
  it('defaults Sijiqing and Yuyuantan to exempt while keeping all other submarkets enabled', () => {
    expect([...DEFAULT_QUARTERLY_EXEMPT_SUBMARKETS].sort()).toEqual(['四季青', '玉渊潭']);
    expect(defaultQuarterlyReportingEnabled('四季青')).toBe(false);
    expect(defaultQuarterlyReportingEnabled(' 玉渊潭 ')).toBe(false);
    expect(defaultQuarterlyReportingEnabled('CBD')).toBe(true);
    expect(defaultQuarterlyReportingEnabled('望京-酒仙桥')).toBe(true);
    expect(defaultQuarterlyReportingEnabled('')).toBe(true);
    expect(defaultQuarterlyReportingEnabled(null)).toBe(true);
  });

  it('enforces quarterly_reporting_enabled across the database migration while preserving assigned/submitted exceptions', () => {
    const sql = readFileSync('supabase/migrations/20261217120000_quarterly_reporting_scope.sql', 'utf8');
    expect(sql).toContain('alter table public.buildings');
    expect(sql).toContain('alter table public.future_supplies');
    expect(sql).toContain('quarterly_reporting_enabled boolean not null default true');
    expect(sql).toContain("where b.submarket in ('四季青', '玉渊潭')");
    expect(sql).toContain('not exists (\n    select 1 from public.building_assignments a where a.building_id = b.id');
    expect(sql).toContain('not exists (\n    select 1 from public.quarterly_submissions s where s.building_id = b.id');
    for (const fn of [
      'public.project_assignment_snapshot_v1',
      'public.assign_projects_v1',
      'public.undo_project_assignment_batch_v1',
      'public.admin_health_v1',
      'private.refresh_quarter_notification_v1',
      'public.submit_quarterly_batch_v2',
      'public.submit_quarterly_admin_override_v1',
      'public.admin_buildings_read_v1',
      'public.admin_save_building_v1',
    ]) {
      expect(sql).toContain(`create or replace function ${fn}`);
    }
  });
});
