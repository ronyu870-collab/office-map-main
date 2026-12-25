// Usage: node admin-save.mjs [absolute path to the isolated PGlite ESM module]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.argv[2] || '@electric-sql/pglite');
const db = new PGlite();
const source = (name) => readFile(new URL('../../migrations/' + name + '.sql', import.meta.url), 'utf8');
const base = await source('20260730043721_create_colliers_lite_schema');
const identity = await source('20261027100738_protect_building_identity_renames');
const slice = (s, start, end) => s.slice(s.indexOf(start), s.indexOf(end, s.indexOf(start)));
try {
  await db.exec(`
create schema private; create schema auth; create role authenticated;
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function private.is_admin() returns boolean language sql as 'select true';
create function private.require_assignment_admin_v1() returns void language plpgsql as 'begin return; end';
create function private.baseline_grade_v1(text) returns text language sql as 'select $1';
create function private.media_audit_v1(text,uuid,text,jsonb) returns void language plpgsql as 'begin return; end';
${slice(base, 'create table public.buildings (', 'create table public.building_metrics (')}
alter table buildings add tracking_scope text default 'tracked',add merged_into_id uuid,add quarterly_reporting_enabled boolean default false;
create table future_supplies(id uuid default gen_random_uuid(),building_id uuid,name text,former_names text[],is_entered_market boolean);
create table lease_building_name_map(market_code text,alias_name text,building_id uuid,match_method text,verification_status text,primary key(market_code,alias_name));
create table lease_building_project_map(market_code text,alias_name text);
create table building_assignments(building_id uuid,project_name text,grade text,submarket text);
create table building_brochure_data(id uuid default gen_random_uuid(),building_id uuid,created_at timestamptz default now(),name_cn text,grade text,submarket text,district text,property_management text,address text,developer text,gfa_total numeric,building_height numeric,building_floors int,standard_floor_area numeric,clear_height numeric,elevator_passenger int,parking_total int,hvac_system text,metro_access text,leed_certification text,delivery_standard text);
create table audit_logs(user_id text,action_type text,request_source text,module text,target_table text,target_id text,target_name text,old_values jsonb,new_values jsonb,details jsonb,event_id text);
${slice(identity, 'create or replace function private.prepare_building_identity_update', 'create or replace function private.guard_future_supply_identity')}
create trigger buildings_prepare_identity_update before update of name,former_names on buildings for each row execute function private.prepare_building_identity_update();
create trigger buildings_finish_identity_update after update of name,former_names on buildings for each row execute function private.finish_building_identity_update();
insert into buildings(name,city,former_names) values('远洋锐中心',' 北京市 ','["丽泽远洋锐中心","锐中心"]'),('别楼','北京','["别名"]');
insert into lease_building_name_map values ('BJ','其他映射',gen_random_uuid());
insert into lease_building_project_map values ('BJ','多座项目');
insert into future_supplies(name,former_names) values ('在建楼',array['规划名']);
`);
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  let id = (await query("select id from buildings where name='远洋锐中心'"))[0].id;
  const save = async (name, former_names = [], city = ' 北京市 ', more = {}) => {
    const version = (
      await query(
        'select xmin::text revision,(select xmin::text from building_brochure_data where building_id=$1) brochure_revision from buildings where id=$1',
        [id],
      )
    )[0];
    return (
      await query("select admin_save_building_v1('edit',$1::jsonb) as result", [
        JSON.stringify({ ...version, id, name, former_names, grade: 'A', submarket: '丽泽', city, ...more }),
      ])
    )[0].result;
  };
  const old = await source('20261217143000_building_field_provenance_and_enrichment');
  await db.exec(slice(old, 'create or replace function public.admin_save_building_v1', '-- Stage AI enrichment'));
  await assert.rejects(save('平安中心C座'), (e) => e.code === '22023' && e.message.includes('北京'));
  await db.exec(await source('20261225090000_building_identity_save'));
  const first = await save('平安中心C座', [' 锐中心 ', '远洋锐中心', '平安中心c座']);
  assert.equal(first.renamed_from, '远洋锐中心');
  assert.equal(first.auto_added_former_name, true);
  assert.deepEqual(first.former_names.sort(), ['丽泽远洋锐中心', '锐中心', '远洋锐中心'].sort());
  assert.equal((await query('select city from buildings where id=$1', [id]))[0].city, '北京');
  assert.equal((await query('select * from lease_building_name_map where building_id=$1', [id])).length, 4);
  assert.equal((await save('平安中心C座', first.former_names)).renamed_from, null);
  assert.deepEqual(
    (await save('远洋锐中心', [], null)).former_names.sort(),
    ['平安中心C座', '丽泽远洋锐中心', '锐中心'].sort(),
  );
  await save('平安中心C座');
  const chain = await save('丽泽平安中心', ['ABC', ' abc '], ' ');
  assert.deepEqual(
    chain.former_names.sort(),
    ['丽泽远洋锐中心', '锐中心', '远洋锐中心', '平安中心C座', 'ABC'].sort(),
  );
  const snapshot = () =>
    Promise.all(
      ['buildings', 'building_brochure_data', 'audit_logs', 'lease_building_name_map'].map((t) =>
        query('select *,xmin::text from ' + t),
      ),
    );
  const before = await snapshot();
  for (const name of ['别楼', '别名', '其他映射', '多座项目', '在建楼', '规划名']) {
    await assert.rejects(save(name), (e) => e.code === '23505' && e.message.includes(name));
    await assert.rejects(save('新名称', [name]), (e) => e.code === '23505' && e.message.includes(name));
  }
  await assert.rejects(save('新名称', [], '北京', { revision: '0' }), /STALE_BUILDING/);
  await assert.rejects(save('新名称', [], '北京', { brochure_revision: '0' }), /STALE_BUILDING/);
  assert.deepEqual(await snapshot(), before);
  console.log(
    'PASS admin_save_building_v1: historical failure, aliases, rename chain, revert, idempotence, 12 collisions, stale revisions and rollback',
  );
  id = (
    await query(
      `insert into buildings(name,city,former_names,project_type) values('存量楼宇',null,'["存量楼宇","存量别称"]','stock') returning id`,
    )
  )[0].id;
  const legacy = await save('存量新名', [], null);
  assert.equal(legacy.auto_added_former_name, false);
  assert.deepEqual(legacy.former_names.sort(), ['存量别称', '存量楼宇'].sort());
  assert.equal((await query('select city from buildings where id=$1', [id]))[0].city, '北京');
  console.log('PASS missing city and pre-existing former name');
  const lease = await source('20261215063000_quarterly_publish_and_lease_family_active_view');
  await db.exec(`
${slice(base, 'create table public.lease_transactions (', 'create table public.user_roles (')}
${slice(lease, 'alter table public.lease_transactions\n  add column if not exists family_id', '-- Metadata backfill')}
${slice(lease, 'create table if not exists private.lease_version_requests', 'alter table private.lease_version_requests')}
create table user_roles(user_id uuid,role text,chinese_name text,full_name text);
create function private.foundation_actor_v1(boolean) returns public.user_roles language sql as
  $$select gen_random_uuid(),'admin'::text,'隔离管理员'::text,null::text$$;
alter table audit_logs add occurred_at timestamptz;
create table private.ai_lease_verified_duplicates(live_id uuid,live_fingerprint text);
create table lease_expiry_reviews(source_id uuid,live_source_id uuid,source_kind text);
create view lease_transactions_read_v1 as select id source_record_id,'live'::text record_source from lease_transactions;
create view lease_transactions_active_v1 with(security_invoker=true) as select * from lease_transactions where record_status='active';
${slice(lease, 'create or replace function private.change_lease_version_v1', 'revoke all on function private.change_lease_version_v1')}
${slice(lease, 'create or replace function public.revise_lease_transaction_v1', 'create or replace function public.void_lease_transaction_v1')}
`);
  await db.exec(await source('20261225091000_lease_manual_flags'));
  await db.exec(`insert into lease_transactions(transaction_year,transaction_quarter,transaction_date,is_manual_building,is_manual_old_building,is_face_rent_estimated,is_effective_rent_estimated)
values(2023,'Q2','2023-06-30',true,true,true,true)`);
  const [inserted] = await query('select * from lease_transactions_active_v1');
  const flags = [
    'is_manual_building',
    'is_manual_old_building',
    'is_face_rent_estimated',
    'is_effective_rent_estimated',
  ];
  assert.ok(flags.every((k) => inserted[k] === true));
  const patch = Object.fromEntries(flags.map((k) => [k, false]));
  await query('select revise_lease_transaction_v1(id,updated_at,$1::jsonb) from lease_transactions_active_v1', [
    JSON.stringify(patch),
  ]);
  const [revised] = await query('select * from lease_transactions_active_v1');
  assert.equal(revised.supersedes_id, inserted.id);
  assert.equal(revised.transaction_quarter, 'Q2');
  assert.ok(flags.every((k) => revised[k] === false));
  console.log('PASS lease insert and versioned revision: all four flags, date, historical quarter');
} finally {
  await db.close();
}
