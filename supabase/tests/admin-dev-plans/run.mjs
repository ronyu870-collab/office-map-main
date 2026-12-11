import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ADMIN, VIEWER, createLeaseTestDatabase } from '../lease-change-history/database.mjs';

const db = await createLeaseTestDatabase();
const sql = db.setup;
const scoped = async (role, statement, args = []) => {
  await sql.query('begin');
  try {
    await sql.query('set local role ' + role);
    const result = await sql.query(statement, args);
    await sql.query('commit');
    return result;
  } catch (error) {
    await sql.query('rollback');
    throw error;
  }
};
const action = async (operation, id, input = {}, actor = ADMIN, role = 'service_role') =>
  (await scoped(role, 'select public.admin_dev_plan_action($1,$2,$3,$4::jsonb) as result', [actor, operation, id, JSON.stringify(input)])).rows[0].result;
const planId = randomUUID();
const issueId = randomUUID();
const first = randomUUID();
const second = randomUUID();
const denied = error => error.code === '42501';

try {
  await sql.query(`
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select, insert on storage.objects to authenticated;
    create policy permissive_test_policy on storage.objects for all to authenticated using(true) with check(true);
    create table public.admin_issues(id uuid primary key,title text,description text,module text,priority text);
    grant select,update on public.user_roles,public.admin_issues to service_role;
    grant insert on public.audit_logs to service_role;
    create policy fixture_dev_plan_roles on public.user_roles to service_role using(true);
    create policy fixture_dev_plan_audit on public.audit_logs for insert to service_role with check(true);
    grant usage,select on all sequences in schema public to service_role;
    alter table public.audit_logs add column if not exists request_source text;
    alter table public.audit_logs add column if not exists target_name text;
    alter table public.audit_logs add column if not exists event_id text;
  `);
  await sql.query(await readFile(new URL('../../migrations/20261211025430_admin_dev_plans.sql', import.meta.url), 'utf8'));
  // The shared PG fixture uses plain roles while the Supabase service role bypasses RLS.
  // Supply per-table service policies here so the other fixture databases are unaffected.
  for (const table of ['admin_dev_plans','admin_dev_plan_images','admin_dev_plan_image_cleanup']) {
    await sql.query(`create policy fixture_service on public.${table} to service_role using(true) with check(true)`);
  }
  assert.equal((await sql.query("select public from storage.buckets where id='admin-dev-plan-images'")).rows[0].public,false);
  await assert.rejects(scoped('authenticated', "insert into storage.objects(bucket_id) values('admin-dev-plan-images')"), denied);
  await assert.rejects(scoped('anon','select * from public.admin_dev_plans'),denied);
  await assert.rejects(scoped('authenticated','select * from public.admin_dev_plan_images'),denied);
  await assert.rejects(action('create',planId,{ title:'拒绝' },ADMIN,'authenticated'),denied);
  await assert.rejects(action('create',planId,{ title:'拒绝' },VIEWER),denied);

  assert.equal((await action('create',planId,{ title:'隔离计划',prompt_body:'原始正文',module:'pitch' })).created,true);
  assert.equal((await action('create',planId,{ title:'重试' })).created,false);
  const readPlan = async () => (await sql.query("select *,updated_at::text as revision from public.admin_dev_plans where id=$1",[planId])).rows[0];
  const revision = (await readPlan()).revision;
  assert.equal((await readPlan()).plan_code,'DEV-001');
  await action('patch',planId,{ status:'in_progress',updated_at:revision });
  await assert.rejects(action('patch',planId,{ status:'done',updated_at:revision }),error => error.code === '40001');
  assert.equal((await readPlan()).prompt_body,'原始正文');
  assert.equal((await readPlan()).status,'in_progress');

  await sql.query("insert into public.admin_issues values($1,'反馈标题','反馈原文','research','high')",[issueId]);
  const converted = await action('convert',null,{ source_issue_id:issueId });
  assert.equal((await action('convert',null,{ source_issue_id:issueId })).id,converted.id);
  const issuePlan = (await sql.query('select * from public.admin_dev_plans where id=$1',[converted.id])).rows[0];
  assert.deepEqual([issuePlan.status,issuePlan.module,issuePlan.prompt_body],['draft','research','反馈原文']);

  for (const id of [first,second]) {
    const image = await action('reserve',planId,{ id,file_name:'a.png',mime_type:'image/png',size_bytes:68 });
    assert.equal(image.uploaded_at,null);
    await action('complete',planId,{ image_id:id });
  }
  const beforeOrder = (await readPlan()).revision;
  await assert.rejects(action('order',planId,{ updated_at:beforeOrder, images:[{ id:first,caption:'' }] }),error => error.code === '40001');
  await action('order',planId,{ updated_at:beforeOrder,images:[{ id:second,caption:'图注' },{ id:first,caption:'' }] });
  const ordered = (await sql.query('select id,caption from public.admin_dev_plan_images order by sort_order')).rows;
  assert.deepEqual(ordered,[{ id:second,caption:'图注' },{ id:first,caption:'' }]);

  await action('export',planId,{ updated_at:(await readPlan()).revision });
  await action('delete_image',planId,{ image_id:first });
  await sql.query("alter table public.audit_logs add constraint fixture_deny_delete check (details->>'operation' <> 'delete')");
  await assert.rejects(action('delete',planId),error => error.code === '23514');
  assert.equal((await readPlan()).id,planId);
  assert.equal((await sql.query('select count(*)::int as count from public.admin_dev_plan_images')).rows[0].count,1);
  await sql.query('alter table public.audit_logs drop constraint fixture_deny_delete');
  await action('delete',planId);
  assert.equal(await readPlan(),undefined);
  assert.equal((await sql.query('select count(*)::int as count from public.admin_dev_plan_images')).rows[0].count,0);
  assert.equal((await sql.query('select count(*)::int as count from public.admin_dev_plan_image_cleanup')).rows[0].count,2);

  const audit = (await sql.query("select user_id,details->>'operation' op from public.audit_logs where target_table='admin_dev_plans' order by id")).rows;
  assert.deepEqual(audit.map(row => row.op),['create','patch','convert','complete','complete','order','export','delete_image','delete']);
  assert.ok(audit.every(row => row.user_id === ADMIN));
  console.log('PASS PostgreSQL 17: real role checks, idempotency, image ordering, transactional audit and rollback');
} finally { await db.close(); }
