// Reuse the local-only PG17 harness and real quarterly column types, trigger and permissions.
// External permission/configuration helpers have only synthetic users and a fixed open quarter.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createLeaseTestDatabase, OWNER, OTHER } from '../lease-change-history/database.mjs';

const sql = name => readFile(new URL('../../migrations/' + name + '.sql', import.meta.url), 'utf8');
async function section(name, start, stop) {
  const source = await sql(name);
  const i = source.indexOf(start);
  const j = source.indexOf(stop, i);
  assert.ok(i >= 0 && j > i, 'Missing quarterly schema in ' + name);
  return source.slice(i, j);
}

export async function openDatabase() {
  const db = await createLeaseTestDatabase();
  try {
    await db.setup.query(`
      create table auth.users(id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
      insert into auth.users select user_id from public.user_roles;
      alter table public.user_roles add column full_name text, add column is_offboarded boolean not null default false;
      create table public.site_system_config(key text primary key, value jsonb);
      create function private.has_unified_permission(text) returns boolean language sql
        as $$ select private.is_admin() $$;
      create function private.is_current_submission_period(int,int) returns boolean language sql
        as $$ select $1=2026 and $2=4 $$;
      ${await section('20260730043721_create_colliers_lite_schema','create table public.buildings (','create table public.lease_transactions (')}
      ${await section('20260801110130_restore_quarterly_oss_admin','create table public.app_settings (','create table public.quarterly_updates (')}
      ${await section('20261215103000_phase1_admin_direct_quarterly_edit','alter table public.quarterly_submissions','update public.quarterly_submissions set')}
      ${await section('20261215100000_phase1_user_offboarding_and_assignments','create or replace function private.require_assignment_admin_v1','revoke all on function private.require_assignment_admin_v1')}
      ${await section('20261216020000_offboarding_active_submission_period','create or replace function private.active_submission_period_v1','create or replace function public.offboard_user')}
      ${await section('20261008075610_preserve_quarterly_drafts_and_idempotent_submission','create function private.quarterly_category_for_grade','revoke all on function private.quarterly_category_for_grade')}
      ${await section('20261215063000_quarterly_publish_and_lease_family_active_view','create or replace function private.validate_building_metric_vacancy','alter table public.lease_transactions')}
      alter table public.buildings add column tracking_scope text default 'tracked',
        add column quarterly_reporting_enabled boolean default true;
      insert into public.app_settings(key,value) values ('current_submission_year','2026'),('current_submission_quarter','4');
      insert into public.buildings(name, grade, leasable_area, sort_order)
        select 'Tower '||n, 'A', 10000, n from generate_series(1,8) n;
      insert into public.building_assignments(building_id, project_name, user_id, user_name)
        select b.id,b.name,r.user_id,r.chinese_name from public.buildings b
        join public.user_roles r on r.user_id=case when b.sort_order=8 then '${OTHER}' else '${OWNER}' end::uuid;
    `);
    await db.setup.query(await sql('20261223043000_quarterly_backfill'));
    await db.setup.query(await sql('20261224095500_backfill_comparison_area'));
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export const install = async db => db.setup.query(await sql('20261225100000_backfill_cloud_sync'));
