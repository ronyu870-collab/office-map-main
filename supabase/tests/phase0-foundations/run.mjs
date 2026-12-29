import { leaseSearchAndInbox } from './leaseSearchAndInbox.mjs';
import { mediaLedger } from './mediaLedger.mjs';
import { publishReview } from './publishReview.mjs';
import { buildingSort } from './buildingSort.mjs';
import { adminOverride } from './adminOverride.mjs';
import { offboarding } from './offboarding.mjs';
// PostgreSQL 17 only. No ambient connection strings or application credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { read, section, installLeasePrerequisites } from './fixture.mjs';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

assert.ok(process.env.GITHUB_ACTIONS === 'true' || process.env.LEASE_TEST_ALLOW_LOCAL === 'disposable');
const port = Number(process.env.LEASE_TEST_PG_PORT);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
const config = { host: '127.0.0.1', port, user: 'postgres', password: 'synthetic_ci_only', connectionTimeoutMillis: 5000 };
const database = 'phase06_' + randomUUID().replaceAll('-', '');
const root = new pg.Client({ ...config, database: 'postgres' });
const db = new pg.Client({ ...config, database });
const second = new pg.Client({ ...config, database });
const query = (sql, args) => db.query(sql, args);
const one = async (sql, args) => (await query(sql, args)).rows[0];
const value = async (sql, args) => Object.values(await one(sql, args))[0];
const actor = randomUUID(), owner = randomUUID(), other = randomUUID(), viewer = randomUUID();
const a = randomUUID(), b = randomUUID(), live = randomUUID();
const login = async (id, conn = db) => {
  await conn.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  await conn.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({session_id:id})]);
  await conn.query('set role authenticated');
};
const denied = e => e.code === '42501';
const log = text => console.log('PASS ' + text);

async function install() {
  // Load actual live tables, triggers, RLS, mapping view and RPCs. Only the unrelated
  // history import schema and external Auth/AI authorization are synthetic.
  const base = await read('20260730043721');
  const history = await readFile(new URL('../lease-expiry/fixture.sql', import.meta.url), 'utf8');
  await query(`
    create schema private; create schema auth;
    create table auth.users(id uuid primary key,banned_until timestamptz,deleted_at timestamptz);
    create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth,private to authenticated;
    ${section(base,'create table public.buildings','create or replace function private.handle_new_user')}
    ${section(base,'create trigger building_metrics_set_updated_at','create trigger notices_set_updated_at')}
    alter table public.audit_logs add column occurred_at timestamptz default now();
    alter table public.buildings add column tracking_scope text default 'tracked';
    alter table public.lease_transactions enable row level security;
    grant select,insert,update,delete on public.lease_transactions to authenticated;
    grant select on public.user_roles, public.building_metrics to authenticated;
    grant update(is_locked,locked_at,locked_by) on public.building_metrics to authenticated;
    ${section(await read('20260801110130'),'create or replace function public.lock_quarter','-- A real backup password')}
    ${section(history,'create table public.lease_transactions_history','create table public.audit_logs').replace('submitter_id uuid','submitter_id varchar')}
    create table public.lease_building_record_map(market_code text,source_uid text,building_id uuid);
    ${section(await read('20260801110130'),'create table public.quarterly_submissions','create table public.quarterly_updates')}
    ${section(await read('20260921020006'),'create or replace view public.lease_transactions_read_v1','revoke all on public.lease_transactions_read_v1')}
    ${section(await read('20260927074605'),'create policy "role scoped read lease transactions"','-- The legacy global switch')}
    create function public.ai_query_authority(uuid,uuid,uuid) returns jsonb language sql as $$
      select '{"allowed":true,"capabilities":["query:catalog"],"all_submarkets":true,"all_buildings":true,"permission_revision":"test","permission_context":{"role":"admin","active":true,"config":{"module_flags":{"lease_expiry":"role_based"},"role_ai_policy":{"admin":{"lease_expiry":true,"business_read":true,"manage":true}}}}}'::jsonb $$;
  `);
  for (const prefix of ['20261102063824','20261111034942','20261111055947','20261113054057']) await query(await read(prefix));
  await installLeasePrerequisites(db);
  for (const [id, role] of [[actor,'admin'],[owner,'editor'],[other,'editor'],[viewer,'viewer']]) {
    await query('insert into auth.sessions(id,user_id) values($1,$1)',[id]);
    await query('insert into auth.users(id) values($1)', [id]);
    await query('insert into user_roles(user_id,role,chinese_name,email,session_id) values($1,$2,$2,$3,$1)', [id,role,id+'@test.invalid']);
  }
  await query(`insert into lease_transactions(id,company,new_building,submitter_id,submitter_name,original_submitter_id,
    original_submitter_name,updated_at,transaction_date,lease_term_months,transaction_year,transaction_quarter)
    values($1,'租户','甲楼',$2,'经办',$3,'首报','2026-01-01','2025-01-15',12,2025,'Q1')`,[live,owner,other]);
  const migration = await read('20261215063000');
  const audit = await read('20261121105118');
  await query(section(audit,'create trigger audit_critical_lease_lifecycle','create function public.admin_set_audit_retention'));

  await query("insert into buildings(id,name) values($1,'历史')",[randomUUID()]);
  await query("insert into building_metrics(building_id,record_year,record_quarter,vacancy_rate) select id,2001,1,15 from buildings");
  await query("insert into buildings(id,name) values($1,'甲楼'),($2,'乙楼')",[a,b]);
  await query(`insert into building_metrics(building_id,record_year,record_quarter,vacancy_rate,total_area,vacant_area)
    values($1,2026,3,15,100,15),($2,2026,3,0.0015,100,15)`,[a,b]);
  await query(migration);
  await query(migration);
  assert.equal(await value('select vacancy_rate::float8 from building_metrics where record_year=2001'),15);
  assert.equal(await value("select family_id=id and updated_at='2026-01-01' and version_no=1 from lease_transactions"),true);
  assert.equal(await value('select count(*)::int from audit_logs'),0);
  await query(section(audit,'create trigger audit_critical_metrics','-- Explicit safe config keys'));
  await assert.rejects(query('update building_metrics set vacancy_rate=16 where record_year=2001'),{code:'23514'});
  await query('delete from building_metrics where record_year=2001');
  log('repeatable upgrade preserves timestamps and does not invent business edits');
}

async function writePermissions() {
  const insert = id => query('insert into lease_transactions(submitter_id) values($1)',[id]);
  const submit = id => query("select submit_quarterly_batch_v2(null,$1,'经办',2026,3,'GradeA')",[id]);
  const transfer = id => query('select transfer_lease_submission_v1($1,$2,$3,$4,$5,$6)',
    [randomUUID(),id,live,other,owner,'2026-01-01']);
  for (const [id,change,restore] of [
    [viewer,'',''],
    [owner,"update site_system_config set value=jsonb_set(value,'{editor,business_write}','false') where key='role_ai_policy'",
      "update site_system_config set value=jsonb_set(value,'{editor,business_write}','true') where key='role_ai_policy'"],
    [owner,"update auth.users set banned_until='infinity'","update auth.users set banned_until=null"],
    [actor,`set request.headers='{"x-colliers-impersonate-user":"fake"}'`,'reset request.headers']
  ]) {
    if (change) await query(change);
    await login(id);
    assert.equal(await value('select private.can_write_business_data()'),false);
    await assert.rejects(insert(id),denied);
    await assert.rejects(submit(id),e=>denied(e)&&e.message==='business_write_forbidden');
    await query('reset role');
    await assert.rejects(transfer(id),denied);
    if (restore) await query(restore);
  }
  await login(owner);
  assert.equal(await value('select private.can_write_business_data()'),true);
  await assert.rejects(submit(owner),/submission_request_id_required/);
  await query('reset role');
  log('lease INSERT, transfer and quarterly RPC share active, real writer policy');
}

async function industries() {
  await query(`insert into industry_classification(industry_level1,sub_industry,aliases,is_active)
    values('金融','证券','{券商}',true),('金融','旧分类','{}',false);
    update site_system_config set value=value||'{"aliases":{"金融业":"金融"},"custom_sub_industry_allowed":false}'
      where key='industry_dictionary'`);
  const insert=sub=>one("insert into lease_transactions(submitter_id,industry,sub_industry) values($1,'金融业',$2) returning id,industry,sub_industry,updated_at::text",[owner,sub]);
  await login(owner);
  const row=await insert('券商');
  assert.equal(row.industry,'金融');
  assert.equal(row.sub_industry,'证券');
  await assert.rejects(insert('自定义'),{code:'23514'});
  await assert.rejects(query("select revise_lease_transaction_v1($1,$2,$3)",[row.id,row.updated_at,{sub_industry:'自定义'}]),{code:'23514'});
  await query('reset role');
  await query(`update site_system_config set value=value||'{"custom_sub_industry_allowed":true}' where key='industry_dictionary'`);
  await assert.rejects(insert('旧分类'),{code:'23514'});
  assert.equal((await insert('自定义')).sub_industry,'自定义');
  await query("delete from lease_transactions where industry='金融'");
  log('industry aliases, inactive rows and custom setting enforced on insert and revision');
}

async function quarterly() {
  await query(`insert into building_metrics(building_id,record_year,record_quarter,vacancy_rate,total_area,vacant_area)
    values($1,2026,2,0.1,1000,100)`,[a]);
  for(const [pct,vacant] of [[15,15],[-1,1],[0.5,101],[0.0015,15],[0.15012,15]]) {
    await assert.rejects(query('insert into building_metrics(building_id,record_year,record_quarter,total_area,vacant_area,vacancy_rate) values($1,2026,1,100,$2,$3)',[a,vacant,pct]),{code:'23514'});
  }
  await query('update building_metrics set vacancy_rate=0.10011 where record_quarter=2');
  await assert.rejects(query('update building_metrics set vacancy_rate=0.0015 where record_quarter=2'),/VACANCY_AREA_MISMATCH/);
  const metrics = () => value('select jsonb_agg(to_jsonb(m) order by id) from building_metrics m');
  const original = await metrics();
  await query(`insert into quarterly_submissions(building_id,user_id,user_name,record_year,record_quarter,total_area,vacant_area,vacancy_rate,created_at)
    values($1,$3,'经办',2026,3,1000,500,50,'2026-10-01'),($1,$4,'代改',2026,3,1000,5,0.5,'2026-10-02'),
    ($2,$3,'经办',2026,3,1000,125,12.5,'2026-10-02')`, [a,b,owner,actor]);
  await query('set role anon');
  await assert.rejects(query('select publish_quarterly_metrics_v1(2026,3)'),denied);
  await assert.rejects(query('select * from lease_transactions_active_v1'),denied);
  await query('reset role');
  const publish = () => value("select publish_quarterly_metrics_v1(2026,3,'首发')");
  await login(owner);
  await assert.rejects(publish(),denied);
  await login(actor);
  await query(`set request.headers='{"x-colliers-impersonate-user":"fake"}'`);
  await assert.rejects(publish(),denied);
  await query('reset request.headers');
  const snap = await publish();
  const metric = id => value('select to_jsonb(m) from building_metrics m where building_id=$1 and record_quarter=3',[id]);
  const first = await metric(a), untouched = await metric(b);
  assert.equal(first.vacancy_rate,0.005);
  assert.equal(untouched.vacancy_rate,0.125);
  assert.equal(first.locked_by,actor);
  assert.ok(first.is_locked && !first.is_draft && first.locked_at && first.data_source==='quarterly_publish_v1');
  assert.equal(await value('select count(*)::int from building_metric_change_history where snapshot_id=$1',[snap]),2);
  log('admin-only publish conserves 0.5% and 12.5%, taking the latest submission');
  await query('reset role');
  await query("update quarterly_submissions set vacant_area=1000,vacancy_rate=100 where building_id=$1",[a]);
  for (const [set,error] of [['vacancy_rate=101',/INVALID_VACANCY_PERCENT/],['vacancy_rate=-1',/INVALID_VACANCY_PERCENT/],
    ['vacancy_rate=100,vacant_area=1001',/INVALID_VACANT_AREA/],['vacancy_rate=5,vacant_area=125',/VACANCY_AREA_MISMATCH/],
    ['vacancy_rate=12.5,face_rent=-1',/INVALID_RENT/],['face_rent=0,rent_free_period=37',/INVALID_RENT_FREE_PERIOD/]]) {
    await query('update quarterly_submissions set '+set+' where building_id=$1',[b]);
    await login(actor);
    await assert.rejects(publish(),error);
    assert.deepEqual(await metric(a),first);
    assert.equal(await value('select count(*)::int from quarterly_publish_snapshots'),1);
    await query('reset role');
  }
  await login(actor);
  const patch = await value("select patch_published_building_metric_v1($1,2026,3,'勘误')",[a]);
  assert.equal((await metric(a)).vacancy_rate,1);
  assert.deepEqual(await metric(b),untouched);
  assert.deepEqual(await value('select old_values from building_metric_change_history where snapshot_id=$1',[patch]),first);
  await assert.rejects(query("select rollback_quarterly_publish_v1($1,'错选')",[patch]),/FULL_PUBLISH_SNAPSHOT_REQUIRED/);
  await query('begin');
  await query("select rollback_quarterly_publish_v1($1,'撤回')",[snap]);
  assert.deepEqual(await metrics(),original);
  assert.equal((await metric(a)).vacancy_rate,15);
  assert.equal((await metric(b)).vacancy_rate,0.0015);
  assert.notEqual(await value("select current_setting('app.quarterly_publish_rollback',true)"),'on');
  await query('reset role');
  await query('savepoint ordinary_write');
  await assert.rejects(query('insert into building_metrics(building_id,record_year,record_quarter,vacancy_rate) values($1,2025,1,15)',[a]),{code:'23514'});
  await query('rollback to ordinary_write');
  await query('commit');
  await login(actor);
  assert.equal(await value('select locked_count::int from lock_quarter(2026,3)'),2);
  const locked = await metric(a);
  assert.equal(locked.is_locked,true);
  assert.equal(locked.locked_by,actor);
  await query('select unlock_row($1)',[locked.id]);
  const unlocked = await metric(a);
  assert.equal(unlocked.is_locked,false);
  assert.equal(unlocked.locked_at,null);
  assert.equal(unlocked.locked_by,null);
  assert.equal((await metric(b)).is_locked,true);
  assert.equal(await value('select locked_count::int from lock_quarter(2026,3)'),2);
  assert.equal((await metric(a)).is_locked,true);
  assert.equal(await value("select unlocked_count::int from unlock_quarter(2026,3,'复核历史快照')"),2);
  for (const [id,rate] of [[a,15],[b,0.0015]]) {
    const row = await metric(id);
    assert.equal(row.is_locked,false);
    assert.deepEqual([row.vacancy_rate,row.vacant_area,row.total_area],[rate,15,100]);
  }
  await query('reset role');
  for (const change of ['vacancy_rate=16','vacant_area=14','total_area=101']) {
    await assert.rejects(query('update building_metrics set '+change+' where building_id=$1 and record_quarter=3',[b]),{code:'23514'});
  }
  log('rollback preserves invalid metrics through lock_quarter, unlock_row, relock and unlock_quarter; metric edits still rejected');
  log('historical invalid ratios and inconsistent areas restored byte-for-byte, normal writes guarded in the same transaction');
  assert.equal(await value("select count(*)::int from audit_logs where action_type like 'QUARTERLY_%' and user_id=$1",[actor]),3);
  log('invalid batch leaves no writes, single patch ignores other bad input, full rollback restores original rows exactly');
}

async function leases() {
  const concurrentFamily = randomUUID();
  await query('begin');
  await query('insert into lease_transactions(family_id) values($1)',[concurrentFamily]);
  const blocked = assert.rejects(second.query('insert into lease_transactions(family_id) values($1)',[concurrentFamily]),
    e => e.code==='23505' && e.constraint==='uq_lease_transactions_family_active');
  await query('commit');
  await blocked;
  await query("update lease_transactions set record_status='voided' where family_id=$1",[concurrentFamily]);
  log('two connections cannot commit two active versions in a family');

  // Use the same UUID on the independent history branch to catch accidental moves.
  await query("insert into lease_transactions_history(id,source_uid,company) values($1,'archive','历史租户')",[live]);
  const save = async (kind,id,rev) => value(`select lease_expiry_review_save($1,$2,$3,
    md5(private.lease_expiry_source_v2($4,$2)::text),$5,'missing_info','原有备注','证据页',$4)`,[actor,id,rev,kind,randomUUID()]);
  await query("update lease_transactions_history set transaction_date='2025-02-15',lease_term_months=12,new_building='甲楼',company='租户'");
  await query('begin');
  await query("set local timezone='UTC'");
  await query(`insert into private.ai_lease_verified_duplicates(live_id,history_id,live_fingerprint,history_fingerprint,
    evidence_reference,change_reference)
    select $1,$1,encode(sha256(convert_to(to_jsonb(l)::text,'UTF8')),'hex'),
      encode(sha256(convert_to(to_jsonb(h)::text,'UTF8')),'hex'),'核对原件','已核对'
    from lease_transactions_read_v1 l,lease_transactions_read_v1 h
    where l.record_source='live' and h.record_source='history' and l.source_record_id=$1 and h.source_record_id=$1`,[live]);
  await query('commit');
  const context = id=>value("select lease_expiry_context_list($1,'2026-01-01')",[id]);
  await assert.rejects(context(owner),denied);
  await query("update site_system_config set value=value||'{\"lease_expiry\":\"role_based\"}' where key='module_flags'");
  assert.equal((await context(actor)).total,2);
  const editorItems=await context(owner);
  assert.equal(editorItems.total,1);
  assert.equal(editorItems.items[0].source_kind,'live');
  assert.equal(editorItems.items[0].has_later_name_match,false);
  await assert.rejects(query("select lease_expiry_review_save($1,$2,0,repeat('a',32),$3,'pending','','','history')",[owner,live,randomUUID()]),denied);
  await save('history',live,0);
  await query(`select lease_expiry_review_save($1,$2,0,md5(private.lease_expiry_source_v2('live',$2)::text),
    $3,'pending','','','live')`,[owner,live,randomUUID()]);
  const saved=await value("select lease_expiry_review_list($1,'2026-01-01',1,'','saved')",[owner]);
  assert.deepEqual(saved.items.map(item=>item.source_kind),['live']);
  await query('update lease_transactions_history set transaction_date=null,lease_term_months=null');
  log('expiry timeline, saved reviews and writes isolate history even with colliding UUIDs');
  await save('live',live,1);
  const events = () => value(`select jsonb_agg(to_jsonb(e)-'source_id' order by request_id)
    from lease_expiry_review_events e where source_kind='live'`);
  const oldEvents = await events();
  const review = () => value("select to_jsonb(r)-'live_source_id'-'source_id' from lease_expiry_reviews r where source_kind='live'");
  const oldReview = await review();
  const active = () => value('select jsonb_agg(id) from lease_transactions_active_v1 where family_id=$1',[live]);
  const revise = (patch = {area_sqm:250}, expected = '2026-01-01', request = 'revision') =>
    value("select revise_lease_transaction_v1($1,$2,$3,'核对面积',$4)",[live,expected,patch,request]);
  const voidRow = (id, reason = '撤销重复', request = 'void') => value('select void_lease_transaction_v1($1,$2,$3)',[id,reason,request]);
  await login(other);
  await assert.rejects(revise(),denied);
  await login(viewer);
  await assert.rejects(revise(),denied);
  await login(owner);
  await assert.rejects(voidRow(live),denied);
  await assert.rejects(query('delete from lease_transactions where id=$1',[live]),denied);
  await assert.rejects(query("update lease_transactions set record_status='voided' where id=$1",[live]),denied);
  await assert.rejects(query('insert into lease_transactions(family_id,submitter_id) values($1,$2)',[live,owner]),denied);
  await assert.rejects(revise({area_sqm:'NaN'}),/INVALID_LEASE_NUMBER/);
  await assert.rejects(revise({submitter_id:other}),/INVALID_LEASE_PATCH/);
  await assert.rejects(revise(undefined,'2025-01-01'),/LEASE_VERSION_CONFLICT/);
  await assert.rejects(revise({area_sqm:-1}),e=>e.code==='23514');
  assert.deepEqual(await active(),[live]);
  await query(`set request.headers='{"x-colliers-impersonate-user":"demo"}'`);
  await assert.rejects(revise(),denied);
  await query('reset request.headers');
  log('forged metadata, stale tokens, physical deletes, viewers, impersonation and non-owners denied');

  await query('reset role');
  await query(`create function private.fail_revision() returns trigger language plpgsql as $$
      begin raise exception 'AUDIT_FAILURE'; end $$;
    create trigger fail_revision before insert on audit_logs for each row
      when (new.details->>'operation'='revise') execute function private.fail_revision()`);
  await login(owner);
  await assert.rejects(revise(),/AUDIT_FAILURE/);
  await query('reset role');
  assert.deepEqual(await active(),[live]);
  assert.equal(await value("select live_source_id from lease_expiry_reviews where source_kind='live'"),live);
  assert.equal(await value("select live_id from private.ai_lease_verified_duplicates"),live);
  await query('drop trigger fail_revision on audit_logs');
  await login(owner);
  await login(owner,second);
  const auditCount=()=>value("select count(*)::int from audit_logs where target_table='lease_transactions'");
  await query('reset role');
  const baseline=await auditCount();
  await login(owner);
  const [next,retry] = await Promise.all([revise(),second.query(
    "select revise_lease_transaction_v1($1,'2026-01-01',$2,'核对面积','revision') as result",[live,{area_sqm:250}])]);
  assert.deepEqual(retry.rows[0].result,next);
  assert.deepEqual(await revise(),next);
  await assert.rejects(revise({area_sqm:251}),/REQUEST_PAYLOAD_MISMATCH/);
  await assert.rejects(revise(undefined,undefined,'another'),/LEASE_VERSION_CONFLICT/);
  assert.deepEqual([next.family_id,next.version_no,next.supersedes_id,next.submitter_id,next.original_submitter_id,
    next.submitter_name,next.original_submitter_name,next.modified_by,next.area_sqm],[live,2,live,owner,other,'经办','首报',owner,250]);
  assert.deepEqual(await active(),[next.id]);
  assert.equal(await value('select count(*)::int from lease_transactions where family_id=$1',[live]),1);
  await query('reset role');
  assert.equal(await auditCount(),baseline+1);
  assert.equal(await value('select record_status from lease_transactions where id=$1',[live]),'superseded');
  assert.deepEqual(await events(),oldEvents);
  assert.deepEqual(await review(),oldReview);
  assert.equal(await value("select count(*)::int from lease_expiry_review_events where source_id=$1 and source_kind='live'",[next.id]),2);
  assert.equal(await value("select source_id from lease_expiry_reviews where source_kind='history'"),live);
  assert.equal(await value("select live_source_id from lease_expiry_reviews where source_kind='live'"),next.id);
  assert.equal(await value("select live_id from private.ai_lease_verified_duplicates"),next.id);
  assert.equal(await value("select private.lease_expiry_source_v2('live',$1)",[live]),null);
  await assert.rejects(query('select transfer_lease_submission_v1($1,$2,$3,$4,$5,$6)',
    [randomUUID(),actor,live,other,owner,next.updated_at]),/TRANSFER_RECORD_NOT_FOUND/);
  await save('live',next.id,2);
  log('audit failure rolls back all references, concurrent retries produce one V2, notes and event evidence survive exactly');

  const projections = async (id, linked = Boolean(id)) => {
    assert.deepEqual(await value("select jsonb_agg(source_record_id) from lease_transactions_read_v1 where record_source='live'"),id?[id]:null);
    const ai = await value("select private.ai_lease_research_snapshot($1,$1,$2,'combined')",[actor,randomUUID()]);
    assert.deepEqual(ai.rows.filter(r=>r.source==='live').map(r=>r.id),id?['live:'+id]:[]);
    assert.equal(ai.rows.filter(r=>r.source==='history').length,1);
    assert.deepEqual(ai.links.map(l=>l.live),linked?['live:'+id]:[]);
    const expiry = await value("select private.ai_lease_expiry_leads($1,$1,$2,'2026-01-01',6,null,null,null,null,null,20)",[actor,randomUUID()]);
    assert.deepEqual(expiry.items.map(i=>i.sourceId),id?[id]:[]);
  };
  await projections(next.id);
  await login(actor);
  await assert.rejects(voidRow(next.id,'  '),/VOID_REASON_REQUIRED/);
  const voided = await voidRow(next.id);
  assert.deepEqual(await voidRow(next.id),voided);
  assert.equal(voided.voided_by,actor);
  assert.equal(await active(),null);
  await query('reset role');
  assert.equal(await auditCount(),baseline+2);
  await projections(null);
  const conflict = await value('insert into lease_transactions(family_id) values($1) returning id',[live]);
  await login(actor);
  const restore = () => value("select restore_lease_transaction_v1($1,'复核恢复','restore')",[next.id]);
  await assert.rejects(restore(),/LEASE_FAMILY_ALREADY_ACTIVE/);
  await query('reset role');
  await query("update lease_transactions set record_status='voided' where id=$1",[conflict]);
  const beforeRestore=await auditCount();
  await login(actor);
  assert.equal((await restore()).record_status,'active');
  assert.deepEqual(await active(),[next.id]);
  const v3 = await value("select revise_lease_transaction_v1($1,$2,$3,'管理员修订','admin')",[next.id,(await restore()).updated_at,{area_sqm:300}]);
  await query('reset role');
  assert.equal(await auditCount(),beforeRestore+2);
  // Void and restore advance the stored timestamp, invalidating the old live fingerprint.
  await projections(v3.id, false);
  assert.equal(await value("select live_id from private.ai_lease_verified_duplicates"),next.id);
  await query('select transfer_lease_submission_v1($1,$2,$3,$4,$5,$6)',
    [randomUUID(),actor,v3.id,other,owner,v3.updated_at]);
  assert.equal(await value('select submitter_id from lease_transactions_active_v1 where id=$1',[v3.id]),other);
  const diff = await value("select details from audit_logs where target_id=$1 and details->>'operation'='revise'",[v3.id]);
  assert.equal(diff.is_admin_override,true);
  assert.deepEqual(diff.changed_fields.area_sqm,{old:250,new:300});
  assert.equal(await value("select count(*)::int from audit_logs where action_type in ('LEASE_TRANSACTION_VOID','LEASE_TRANSACTION_RESTORE')"),2);
  await login(owner);
  const inserted = await one("insert into lease_transactions(company,submitter_id) values('新成交',$1) returning family_id,version_no",[owner]);
  assert.ok(inserted.family_id && inserted.version_no===1);
  log('void/restore, conflict protection, admin override diff, normal inserts, live/history and both AI RPCs');
}

await root.connect();
try {
  const version = (await root.query("show server_version_num")).rows[0].server_version_num;
  assert.equal(Math.floor(Number(version)/10000),17);
  console.log('PostgreSQL',version);
  for (const role of ['anon','authenticated','service_role']) {
    if (!(await root.query('select from pg_roles where rolname=$1',[role])).rowCount) await root.query('create role '+role);
  }
  await root.query('create database '+database);
  await db.connect(); await second.connect();
  for (const conn of [db,second]) await conn.query("set statement_timeout='12s'");
  await install();
  await writePermissions();
  await industries();
  await quarterly();
  await leases();
  await offboarding({ query, value, login, actor, viewer, owner, other, second });
  await adminOverride({ query, value, login, actor, owner: other, viewer, live });
  await buildingSort({ query, value, login, actor, viewer, second });
  await publishReview({ query, value, login, actor, viewer, owner: other });
  await mediaLedger({ query, value, login, actor, viewer, owner: other });
  await query(await read('20261207042500'))
  await query(await read('20261215173000'))
  await query('set role service_role')
  const traceId = randomUUID()
  const reasons = [{event:'failed',page_id:'p2',reason:'timeout'}, {event:'not_executed',page_id:'p3',reason:'batch_stopped'}]
  await query('select record_ai_trace_v1($1)', [{id:traceId,actor_id:actor,request_kind:'ppt_refine',latency_ms:22,
    status:'failed',slide_count:3,failed_slide_count:1,retry_count:0,retry_reasons:reasons}])
  const vote = note => value("select save_ai_turn_feedback($1,$1,'m','needs_fix','other',$2,$3,'问题','回答')",[actor,note,traceId])
  assert.equal(await vote('第一次'),true)
  await query('reset role')
  assert.deepEqual(await one('select failed_slide_count,retry_reasons from ai_trace_runs where id=$1',[traceId]),
    {failed_slide_count:1,retry_reasons:reasons})
  const feedback = await value("select id from private.ai_turn_feedback where message_id='m'")
  for (const note of ['第一次','补充内容',null]) {
    await login(actor)
    await query("select admin_update_ai_feedback_v1($1,'closed',array['知识库缺漏'],'已处理',null,false)",[feedback])
    await query('reset role')
    assert.equal(await value('select review_status from private.ai_turn_feedback where id=$1',[feedback]),'closed')
    await query('set role service_role')
    if (note) assert.equal(await vote(note),true)
    else assert.equal(await value("select save_ai_turn_feedback($1,$1,'m','needs_fix','wrong_scope','旧接口')",[actor]),true)
    await query('reset role')
    assert.deepEqual(await one('select review_status,error_tags,review_notes,reviewed_at,reviewed_by,reviewed_by_name from private.ai_turn_feedback where id=$1',[feedback]),
      {review_status:'pending',error_tags:[],review_notes:null,reviewed_at:null,reviewed_by:null,reviewed_by_name:null})
  }
  assert.equal(await value("select count(*)::int from audit_logs where action_type='AI_FEEDBACK_REVIEW_UPDATE' and target_id=$1",[feedback]),3)
  log('4C failed vs unexecuted page traces and both feedback RPCs requeue repeated and edited votes without losing review audits')
  await leaseSearchAndInbox({query, value, login, actor, viewer, owner: other});
  const { verifyLeaseStart } = await import('./leaseStart.mjs');
  await verifyLeaseStart({ query, login, owner:other, second, value, live });
} finally {
  await Promise.all([db.end(),second.end()]);
  await root.query('drop database if exists '+database+' with (force)');
  await root.end();
}
