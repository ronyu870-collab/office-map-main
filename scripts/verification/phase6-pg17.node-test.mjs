import { verifyWorkflows } from './phase6-workflows.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

function migration(name, start, end) {
  const input = readFileSync('supabase/migrations/' + name + '.sql', 'utf8');
  if (!start) return input;
  const from = input.indexOf(start);
  const to = input.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, 'Missing baseline in ' + name);
  return input.slice(from, to);
}

// Keep the actual building and lease column types and the real phase 0 policy.
// Only the surrounding Supabase Auth/Storage and unrelated AI tables are fixtures.
function bootstrap() {
  const config = '20261215060000_unified_system_config_and_role_permissions';
  return `
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema private;
    create schema storage;
    grant usage on schema auth,private to authenticated;
    create table auth.users(id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
    create table auth.sessions(id uuid primary key, user_id uuid, not_after timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid
    $$;
    create table public.user_roles(user_id uuid primary key, role text, session_id uuid, is_offboarded boolean default false);
    create table public.audit_logs(user_id text, auth_session_id uuid, action_type text, request_source text,
      module text, target_table text, target_id text, target_name text, details jsonb);
    create table private.ai_control_state(singleton boolean, paused boolean, version int);
    create table private.ai_control_versions(version int, config jsonb);
    create table private.ai_query_control(singleton boolean, enabled boolean);
    create table private.ai_model_budget_totals(scope text,period text,starts_on date,held_nanos bigint);
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(bucket_id text);
    alter table storage.objects enable row level security;
    ${migration('20261125165826_pitch_studio_foundation', 'create function private.pitch_session()', 'create function private.pitch_access(')}
    ${migration(config, 'create table if not exists public.site_system_config', 'alter table public.site_system_config')}
    ${migration(config, 'insert into public.site_system_config(key,value)', 'create or replace function private.site_config_change')}
    ${migration(config, 'create or replace function private.unified_context', '-- Session-bearing')}
    ${migration('20260730043721_create_colliers_lite_schema','create table public.buildings (','create table public.user_roles (')}
    create table public.lease_transactions_history (like public.lease_transactions including defaults);
    alter table public.lease_transactions add column record_status text default 'active';
    ${migration('20261215063000_quarterly_publish_and_lease_family_active_view','create or replace view public.lease_transactions_active_v1', 'grant select on public.lease_transactions_active_v1')}
    create table public.quarterly_publish_snapshots(id uuid primary key default gen_random_uuid(),record_year int,
      record_quarter int,snapshot_kind text,published_at timestamptz default now());
    insert into auth.users(id) select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid from generate_series(1,3) i;
    insert into auth.sessions select id,id,null from auth.users;
    insert into public.user_roles(user_id,role,session_id)
      select id,(array['admin','viewer','editor'])[right(id::text,1)::int],id from auth.users;
    insert into public.lease_transactions(company,suspected_company_fullname,record_status) values
      ('清风','  北京清风科技有限公司（疑似） ','active'),('撤销科技有限公司',null,'void');
    insert into public.lease_transactions_history(company,suspected_company_fullname,remarks) values
      ('清风','北京清风科技有限公司','原文不变'),('北辰咨询有限公司',null,'保留'),
      ('保密', '未知','  '),('TestCo','TestCo Limited',null);
    insert into public.buildings(name,city,grade,submarket) values ('慧谷中心','北京','A','中关村');
    insert into public.building_metrics(building_id,record_year,record_quarter,total_area,vacancy_rate,net_effective_rent,is_locked,is_draft)
      select id,2026,q,10000,0.152,220,q<>1,q=2 from public.buildings cross join generate_series(1,4) q;
    insert into public.quarterly_publish_snapshots(record_year,record_quarter,snapshot_kind) values(2026,4,'full_publish');
  `;
}

test('PG17 · phase 6 · registry, quarterly publishing, share revocation, bookings, stacking and lease revisions', () => {
  const bin = process.env.PG17_BIN || (process.platform === 'darwin' ? '/opt/homebrew/opt/postgresql@17/bin' : '/usr/lib/postgresql/17/bin');
  const run = (name, args, input) => execFileSync(join(bin, name), args, { encoding: 'utf8', input, stdio: 'pipe' });
  const socket = mkdtempSync(join(tmpdir(), 'p6pg-'));
  const db = join(socket, 'db');
  const sql = input => run('psql', ['-XAtq', '-h', socket, '-U', 'phase6', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], input).trim();
  const actor = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const as = (n, query) => sql(`set role authenticated; set request.jwt.claims='{"sub":"${actor(n)}","session_id":"${actor(n)}"}'; ${query}`);
  const leases = () => ['lease_transactions','lease_transactions_history'].map(table =>
    sql('select count(*),jsonb_agg(to_jsonb(t) order by id) from public.' + table + ' t'));
  const registry = migration('20261215210000_phase6_standard_company_registry');
  const cms = migration('20261215211000_phase6_quarterly_report_cms');
  let started = false;
  try {
    assert.match(run('postgres', ['--version']), /PostgreSQL\) 17\./);
    run('initdb', ['-D', db, '--no-locale', '-E', 'UTF8', '-U', 'phase6', '-A', 'trust']);
    run('pg_ctl', ['-D', db, '-o', "-c listen_addresses='' -k " + socket, '-l', join(socket, 'pg.log'), '-w', 'start']);
    started = true;
    sql(bootstrap());
    const before = leases();
    sql(registry);
    sql(cms);
    sql(registry);
    sql(cms);
    assert.deepEqual(leases(), before);
    assert.equal(sql("select count(*) from pg_indexes where indexname in ('standard_company_registry_search_trgm','quarterly_research_publication_visibility_idx')"), '2');
    assert.equal(sql('select count(*) from standard_company_registry'), '3');
    assert.equal(sql("select hit_count from standard_company_registry where canonical_name='北京清风科技有限公司'"), '1');
    assert.equal(sql("select * from search_standard_company_registry_v1('北辰')"), '');
    assert.equal(sql(`select * from search_standard_company_registry_v1('北辰',8,true,'${actor(1)}','${actor(1)}')`), '北辰咨询有限公司');
    assert.equal(sql("select seed_standard_company_registry_from_leases_v1()->>'inserted'"), '0');
    assert.equal(sql("select seed_standard_company_registry_from_leases_v1(true)->>'newCandidates'"), '0');
    const cli = (flag, useUrl = false) => JSON.parse(execFileSync(process.execPath, ['scripts/migrations/seed-standard-company-registry.mjs', flag], {
      encoding: 'utf8', env: useUrl
        ? { PATH: bin, DATABASE_URL: 'postgresql:///postgres?host=' + encodeURIComponent(socket) + '&user=phase6' }
        : { PATH: bin, PGUSER: 'phase6', PGHOST: socket, PGDATABASE: 'postgres' },
    }));
    sql("delete from standard_company_registry where canonical_name='北辰咨询有限公司'");
    assert.deepEqual(cli('--dry-run'), { dryRun: true, candidates: 3, newCandidates: 1, inserted: 0 });
    assert.equal(cli('--apply', true).inserted, 1);
    assert.equal(cli('--apply').inserted, 0);
    assert.equal(sql("select * from search_standard_company_registry_v1('清风')"), '北京清风科技有限公司');
    assert.equal(sql("select * from search_standard_company_registry_v1('北京青风')"), '北京清风科技有限公司');
    assert.equal(sql("select * from search_standard_company_registry_v1('云杉')"), '');
    const confirm = n => `set role service_role; select confirm_standard_company_registry_v1('${actor(n)}','${actor(n)}',
      '云杉网络有限公司',null,'云杉','雪松','aliyun_invoice');`;
    for (const n of [2,3]) assert.throws(() => sql(confirm(n)), /COMPANY_REGISTRY_DENIED/);
    sql(confirm(1));
    sql(confirm(1));
    assert.equal(sql("select * from search_standard_company_registry_v1('雪松')"), '云杉网络有限公司');
    assert.equal(sql("select hit_count,cardinality(aliases),cardinality(brand_keywords) from standard_company_registry where canonical_name='云杉网络有限公司'"), '2|1|1');
    assert.equal(sql("select count(*) from audit_logs where action_type='COMPANY_REGISTRY_CONFIRM'"), '2');
    assert.throws(() => as(2, 'select * from standard_company_registry'), /permission denied/);
    assert.throws(() => as(1, 'select seed_standard_company_registry_from_leases_v1()'), /permission denied/);
    assert.equal(as(1, 'select jsonb_array_length(quarterly_research_available_quarters_v1())'), '2');
    assert.equal(as(1, "select quarterly_research_source_v1('2026Q4')#>>'{current,0,vacancy_rate}'"), '0.152');
    assert.equal(as(1, "select quarterly_research_source_v1('2026Q2') is null"), 't');
    sql("insert into quarterly_publish_snapshots(record_year,record_quarter,snapshot_kind) values(2026,3,'rollback')");
    assert.equal(as(1, "select quarterly_research_source_v1('2026Q3') is null"), 't');
    assert.equal(as(1, "select quarterly_research_source_v1('2026Q4')->'previous'"), '[]');
    sql(`insert into building_metrics(building_id,record_year,record_quarter,total_area,vacancy_rate,net_effective_rent,is_locked)
      select id,2027,q,20000,0.123,300,true from buildings cross join generate_series(1,2) q`);
    const insert = `insert into quarterly_research_publications(quarter_key,title,visibility,snapshot_payload)
      select quarter,'北京写字楼',status,jsonb_build_object('edition',quarter,
        'sourceVersion',quarterly_research_source_v1(quarter)->>'sourceFingerprint') from (values
      ('2026Q4','draft'),('2027Q1','admin_only'),('2027Q2','all')) d(quarter,status)`;
    as(1, insert);
    assert.equal(as(1,'select count(*) from quarterly_research_publications'), '3');
    for (const n of [2,3]) {
      assert.equal(as(n,'select quarter_key from quarterly_research_publications'), '2027Q2');
      assert.throws(() => as(n, `insert into quarterly_research_publications(quarter_key,title,snapshot_payload)
        values('2028Q1','越权','{"edition":"2028Q1"}')`), /row-level security/);
      assert.equal(as(n, "update quarterly_research_publications set title='越权' returning 1"), '');
      assert.throws(() => as(n, "select quarterly_research_source_v1('2026Q4')"), /ADMIN_REQUIRED/);
    }
    assert.throws(() => sql('set role anon; select * from quarterly_research_publications'), /permission denied/);
    assert.equal(as(1, "set request.headers='{\"x-colliers-impersonate-user\":\"viewer\"}'; select quarter_key from quarterly_research_publications"), '2027Q2');
    as(1, "update quarterly_research_publications set visibility='draft' where visibility='all'");
    assert.equal(as(2,'select count(*) from quarterly_research_publications'), '0');
    assert.equal(sql("select count(*) from audit_logs where action_type='QUARTERLY_RESEARCH_PUBLICATION_CHANGE'"), '4');
    const publish = "update quarterly_research_publications set visibility='all' where quarter_key='2026Q4'";
    const refresh = `update quarterly_research_publications
      set source_snapshot_id=(quarterly_research_source_v1('2026Q4')->>'sourceSnapshotId')::uuid,
          snapshot_payload=jsonb_build_object('edition','2026Q4','sourceVersion',quarterly_research_source_v1('2026Q4')->>'sourceFingerprint')
      where quarter_key='2026Q4'`;
    // A rollback in the comparison quarter changes the report even when the current snapshot is unchanged.
    sql("insert into quarterly_publish_snapshots(record_year,record_quarter,snapshot_kind) values(2026,3,'full_publish')");
    as(1,refresh);
    sql("insert into quarterly_publish_snapshots(record_year,record_quarter,snapshot_kind) values(2026,3,'rollback')");
    assert.throws(() => as(1,publish), /QUARTERLY_RESEARCH_SOURCE_CHANGED/);
    as(1,refresh);
    sql("insert into quarterly_publish_snapshots(record_year,record_quarter,snapshot_kind) values(2026,4,'single_patch')");
    assert.throws(() => as(1,publish), /QUARTERLY_RESEARCH_SOURCE_CHANGED/);
    as(1,refresh);
    as(1,publish);
    assert.equal(as(2,'select quarter_key from quarterly_research_publications'), '2026Q4');
    sql("insert into quarterly_publish_snapshots(record_year,record_quarter,snapshot_kind) values(2026,4,'rollback')");
    as(1, "update quarterly_research_publications set visibility='draft' where quarter_key='2026Q4'");
    assert.throws(() => as(1,publish), /QUARTERLY_RESEARCH_SOURCE_CHANGED/);
    assert.equal(as(2,'select count(*) from quarterly_research_publications'), '0');
    assert.equal(sql("select public from storage.buckets where id='quarterly-report-covers'"), 'f');
    assert.deepEqual(leases(), before);
    verifyWorkflows({ sql, actor, as, migration });
  } finally {
    if (started) run('pg_ctl', ['-D', db, '-m', 'fast', '-w', 'stop']);
    rmSync(socket, { recursive: true, force: true });
  }
});
