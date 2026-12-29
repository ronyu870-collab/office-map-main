import { randomUUID as uuid } from 'node:crypto';
import assert from 'node:assert/strict';

// Used only by the local disposable DB runner. Recreate the installed trigger
// definitions, including their WHEN filters, rather than approximating columns.
async function installBusinessFixture({read,sql}) {
  for (const table of ['buildings','lease_transactions','quarterly_submissions','future_supply_submissions']) {
    await sql('alter table public.'+table+' disable trigger capture_event');
  }
  await sql(`
    alter table public.buildings add column submarket text;
    create table public.building_current_data (building_id uuid,asking_rent numeric);
    create table public.building_display_overrides (building_id uuid,field_name text,display_value text);
    create table public.changelog(id uuid,title text);
    create table public.notices(id uuid);
    create table public.app_settings(key text primary key,value jsonb);
    insert into public.changelog values(gen_random_uuid(),null);
    insert into public.notices values(gen_random_uuid());
    alter table public.quarterly_submission_provenance add column record_year integer, add column record_quarter integer,
      add column source text, add column submitted_payload jsonb, add column submitted_at timestamptz;
    create table private.quarterly_submission_requests(user_id uuid, request_id uuid, payload jsonb,
      regular_count int, future_count int, submitted_at timestamptz, primary key (user_id,request_id));
    create function private.can_write_business_data() returns boolean language sql stable as $$
      select private.has_unified_permission('business_write')
    $$;`);
  const migrations = file=>read('../../migrations/'+file+'.sql');
  const earlier = await migrations('20261121105118_audit_2_query_and_session_governance');
  const lease = await migrations('20261215063000_quarterly_publish_and_lease_family_active_view');
  const triggerPattern = /create trigger \w+ [^;]*execute function private\.audit_critical_business_change\([^;]+;/gi;
  const named = new Map();
  for (const source of [earlier,lease]) {
    for (const [statement] of source.matchAll(triggerPattern)) {
      named.set(statement.split(' ')[2],statement);
    }
  }
  assert.equal(named.size,16);
  for (const statement of named.values()) await sql(statement);
  const update = await migrations('20261026095401_fix_lease_transaction_audit_change_count');
  await sql(update.slice(update.indexOf('create or replace function'), update.lastIndexOf('commit;')));
  await sql(lease.match(/create trigger lease_transactions_audit_update[^;]+;/i)[0]);
  const master = await migrations('20261228001000_quarterly_master_area_guard');
  await sql(master.slice(master.indexOf('create or replace function public.submit_quarterly_batch_v2('),
    master.indexOf('create or replace function public.submit_quarterly_admin_override_v1(')));
  await sql(`
    alter table public.buildings add column former_names jsonb default '[]';
    alter table public.future_supplies add column former_names text[], add column building_id uuid;
    create table public.lease_building_name_map (
      market_code text,alias_name text,building_id uuid,match_method text,verification_status text,
      primary key(market_code,alias_name)
    );
    create table public.map_submarket_profiles(submarket text primary key,cover_storage_path text);
    grant select,update on public.map_submarket_profiles to service_role;
    create table private.ai_management_events(id uuid default gen_random_uuid(),actor_id uuid,session_id uuid,
      action text,after_state jsonb);
    create table public.pitch_exports (id uuid,project_id uuid,format text,slide_versions jsonb);
    create table private.quarterly_backfill_receipts(actor uuid,request_id uuid,body jsonb,receipt jsonb,
      saved_at timestamptz default now(),primary key(actor,request_id));
    create sequence private.test_metric_ids start with 1000000;
    alter table public.building_metrics alter column id set default nextval('private.test_metric_ids'),
      add column building_id uuid, add column is_draft boolean, add column total_area numeric,
      add column vacant_area numeric, add column vacancy_rate numeric, add column asking_rent numeric,
      add column management_fee numeric, add column face_rent numeric, add column rent_free_period numeric,
      add column net_effective_rent numeric, add column data_source text, add column rent_qoq_change numeric,
      add column rent_yoy_change numeric, add column vacant_area_qoq_change numeric,
      add unique(building_id,record_year,record_quarter);
    create or replace function private.backfill_rows_v1(int,int,boolean,uuid) returns jsonb language sql stable as $$
      select jsonb_build_array(jsonb_build_object('id',current_setting('test.backfill_building'),'values',
        jsonb_build_object('qQuote',null,'qVacArea',0),'total',200,'submission',null))
    $$;`);
  const rename = await migrations('20261027100738_protect_building_identity_renames');
  await sql(rename.match(/create or replace function private\.finish_building_identity_update\(\)[\s\S]+?\$\$;/i)[0]);
  await sql(rename.match(/create trigger buildings_finish_identity_update[^;]+;/i)[0]);
  const cover = await migrations('20261203170100_update_submarket_cover_audit');
  await sql(cover.slice(cover.indexOf('create function'),cover.indexOf('notify pgrst')));
  const projection = await migrations('20261211031859_core_module_audit_projection');
  await sql(projection.slice(0,projection.indexOf('-- Keep existing grants')));
  const old = await migrations('20261224095500_backfill_comparison_area');
  await sql(old.slice(old.indexOf('create or replace function'),old.indexOf('revoke all on function')));
  const sync = await migrations('20261225100000_backfill_cloud_sync');
  await sql(sync.slice(sync.indexOf('alter function public.read_quarterly_backfill'),sync.indexOf('create function public.save_quarterly_backfill')));
  await sql(sync.slice(sync.indexOf('create function public.submit_quarterly_backfill_v2'),sync.indexOf('revoke all on function public.read_quarterly_backfill')));
  // These writers were installed after the initial migration replay, so apply
  // the exact same reviewed boundaries once more and verify a no-op repeat.
  const audit = await migrations('20261229011000_audit_outbox_and_identity');
  const guard = audit.match(/do \$ordinary_audit\$[\s\S]*?end \$ordinary_audit\$;/i)[0];
  const compat = audit.match(/do \$backfill_compat\$[\s\S]*?end \$backfill_compat\$;/i)[0];
  for (let pass=0;pass<2;pass++) { await sql(compat); await sql(guard); }
  // SQL-language INSERT functions retain their parse-time RowExclusiveLock.
  // Load this one after the separate-session AccessExclusiveLock probes.
  return async () => {
    const media = await migrations('20261215123000_phase2_buildings_media_and_kb_ledger');
    await sql(media.match(/create or replace function private\.media_audit_v1\([\s\S]+?\$\$;/i)[0]);
    await sql(guard);
  };
}

const allWrites = [
  "insert into public.buildings(id,name) values(gen_random_uuid(),null)",
  "insert into public.user_roles(user_id,role) values(gen_random_uuid(),'viewer')",
  "insert into public.lease_transactions(company) values('单行故障隔离')",
  "insert into public.quarterly_submissions(building_id,asking_rent) values(gen_random_uuid(),null)",
  "insert into public.future_supply_submissions(future_supply_id,asking_rent) values(gen_random_uuid(),null)",
  "insert into public.building_current_data values(gen_random_uuid(),null)",
  "insert into public.building_display_overrides values(gen_random_uuid(),null,null)",
  "insert into public.building_assignments(building_id,user_id) values(gen_random_uuid(),'legacy-name')",
  "insert into public.future_supply_assignments(future_supply_id,user_id) values(gen_random_uuid(),null)",
  "insert into public.future_supplies(id,name) values(gen_random_uuid(),null)",
  "delete from public.notices",
  "delete from public.changelog",
  "insert into public.building_metrics(id,record_year,record_quarter) values(-1234,2026,null)",
  "insert into public.app_settings values('current_submission_year','null')",
  "update public.app_settings set value='{\"unusual\":[true,1,null]}' where key='current_submission_year'",
  "delete from public.app_settings where key='current_submission_year'",
];

async function inject({sql}) {
  await sql(`
    create function private.simulate_auxiliary_fault() returns trigger language plpgsql as $$
    declare fault text:=current_setting('test.fault',true);
    begin
      if fault='skip-main' and tg_table_name='audit_logs' then return null; end if;
      if fault='both' or (tg_table_name='audit_logs' and fault='main') then
        raise exception 'test_destination_unavailable';
      end if;
      if tg_table_name='audit_outbox' then
        if fault='skip' and tg_op='INSERT' then return null; end if;
        if (tg_op='INSERT' and fault in ('outbox',new.payload->>'action_type'))
           or (tg_op='UPDATE' and fault='freeze' and new.actor_snapshot is not null)
           or (tg_op='UPDATE' and fault='link' and new.actor_snapshot is null) then
          raise exception 'test_outbox_unavailable';
        end if;
      end if;
      return new;
    end $$;
    create trigger test_outbox_fault before insert or update on private.audit_outbox
      for each row execute function private.simulate_auxiliary_fault();
    create trigger test_main_fault before insert on public.audit_logs
      for each row execute function private.simulate_auxiliary_fault();`);
}

async function checkedError(sql,call,code) {
  await sql('savepoint expect_rejection');
  try { await assert.rejects(call,{code}); }
  finally { await sql('rollback to expect_rejection; release expect_rejection'); }
}

async function exerciseTriggers({sql,one,as,owner},fault,actor=owner,mode='normal') {
  // Exercise the projection in isolation. This trusted fixture writer can
  // represent each actor without adding write permissions to real viewers.
  await as(actor,'postgres');
  if (mode==='simulated') await sql("select set_config('request.headers',$1,true)",[JSON.stringify({'x-colliers-impersonate-user':owner})]);
  if (mode==='system') await sql("set local app.audit_actor_kind='system'");
  await sql("select set_config('test.fault',$1,true)",[fault]);
  const checkMain=!['lock-main','lock-both'].includes(fault);
  const checkQueue=!['lock-queue','lock-both'].includes(fault);
  const logCount=async()=> (await one('select count(*)::int n from public.audit_logs')).n;
  const before=checkMain?await logCount():0;
  for (const stmt of allWrites) {
    const changed=await sql(stmt+' returning 1');
    assert.equal(changed.length,1,fault+': '+stmt);
  }
  await sql('set constraints all immediate');
  if (checkQueue) {
    const expected=mode==='malformed'?0:['outbox','skip','both'].includes(fault)?0:16;
    const queued=await one(`select count(*)::int n, count(*) filter (where actor_snapshot is null)::int missing
      from private.audit_outbox where tx_id=txid_current()`);
    assert.equal(queued.n,expected,fault);
    assert.equal(queued.missing,fault==='freeze'?16:0,fault);
  }
  if (checkMain) assert.equal(await logCount()-before,mode!=='malformed' && ['outbox','skip','lock-queue'].includes(fault)?16:0);
}

async function exerciseQuarter({sql,one,as,admin,owner,viewer,other},fault,kind) {
  const stock=uuid(),future=uuid(),id=uuid();
  await as(null,'postgres');
  await sql(`insert into public.buildings(id,name,owner,leasable_area) values($1,'隔离甲楼','原业主',1000)`,[stock]);
  await sql(`insert into public.future_supplies(id,name) values($1,'隔离乙楼')`,[future]);
  await sql("insert into public.building_assignments(building_id,user_id) values($1,$2)",[stock,owner]);
  await sql('insert into public.future_supply_assignments(future_supply_id,user_id,record_year,record_quarter) values($1,$2,2026,4)',[future,owner]);
  const self=kind==='self';
  const snapshot = await one(`select jsonb_build_object('owner',owner,'property_management',property_management,
    'master_version',master_version,'latest_brochure',null) as current from public.buildings where id=$1`,[stock]);
  const regular={building_id:stock,total_area:1000,asking_rent:155,owner:'已核实',
    ...(self?{owner_edited:true}:{expected_id:null,master_expected:snapshot.current,master:{before:{owner:'原业主',notes:''},notes:'确认过的主档备注'}})};
  const upcoming={future_supply_id:future,asking_rent:222,...(self?{}:{expected_id:null})};
  const body={p_year:2026,p_quarter:4,p_tab:'GradeA',p_reason:'核对',p_regular_rows:[regular],p_future_rows:[upcoming]};
  let binding=null;
  if (kind==='bound') {
    await as(admin);
    const doc={owner_id:admin,organization_id:'colliers-china',module:'admin',draft_id:'override:2026:Q4:'+uuid(),
      operation_id:uuid(),expected_version:0,patch:{form:{request:{id,tab:'GradeA',final:true,body:JSON.stringify(body)}}}};
    const saved=(await one('select public.draft_save($1) item',[doc])).item;
    assert.equal(saved.version,1);
    binding={draft_pk:saved.id,operation_id:id,version:1,final:true};
  }
  const submit=async (r=regular,actor=owner)=>{
    const rows=JSON.stringify([r]),futures=JSON.stringify([upcoming]);
    return self
      ? one("select * from public.submit_quarterly_batch_v2($1,$2,'编辑甲',2026,4,'GradeA',$3,$4)",[id,actor,rows,futures])
      : (await one("select public.submit_quarterly_admin_override_draft_v1($1,2026,4,'GradeA',$2,$3,$4,'核对') item",
          [id,rows,futures,binding])).item;
  };
  await sql("select set_config('test.fault',$1,true)",[fault]);
  await as(viewer);
  await checkedError(sql,()=>submit(regular,viewer),'42501');
  if (self) {
    await as(other);
    await checkedError(sql,()=>submit(regular,other),'42501');
  }
  await as(self?owner:admin);
  if (kind==='unbound') {
    await checkedError(sql,()=>submit({...regular,master:{...regular.master,before:{owner:'过期业主',notes:''}}}),'40001');
  }
  if (kind==='bound') await sql("set local lock_timeout='5s'");
  const result=await submit();
  if (kind==='bound') assert.equal((await one("select current_setting('lock_timeout') v")).v,'5s');
  assert.equal(result.regular_count,1);
  assert.equal(result.future_count,1);
  assert(result.submitted_at);
  assert.deepEqual(await submit(),result);
  await checkedError(sql,()=>submit({...regular,asking_rent:200}),'22023');
  await sql('set constraints all immediate');
  await as(null,'postgres');
  const summary=await one(`select
    (select count(*)::int from public.quarterly_submissions where building_id=$1) q,
    (select count(*)::int from public.future_supply_submissions where future_supply_id=$2) f,
    (select owner from public.buildings where id=$1) recorded_owner`,[stock,future]);
  assert.deepEqual(summary,{q:1,f:1,recorded_owner:'已核实'});
  if (fault!=='lock-drafts') assert.equal((await one('select count(*)::int n from private.workspace_submission_receipts where submission_id=$1',[id])).n,binding?1:0);
  if (self) {
    assert.equal((await one('select count(*)::int n from public.quarterly_submission_provenance where request_id=$1',[id])).n,2);
    assert.equal((await one('select count(*)::int n from private.quarterly_submission_requests where request_id=$1',[id])).n,1);
  } else {
    assert.equal((await one('select count(*)::int n from private.quarterly_override_requests where request_id=$1',[id])).n,1);
    assert.equal((await one('select notes from public.buildings where id=$1',[stock])).notes,'确认过的主档备注');
  }
}

async function exerciseLease({sql,one,as,owner,viewer,admin},fault) {
  const scope={owner_id:owner,organization_id:'colliers-china',module:'lease-submission',draft_id:'new:'+uuid()};
  const tx={company:'隔离新增',new_building:'测试楼宇',area_sqm:77,transaction_year:2026,transaction_quarter:'Q4',
    submitter_id:owner,submitter_name:'编辑甲',original_submitter_id:owner,original_submitter_name:'编辑甲',
    is_manual_building:false,is_manual_old_building:true};
  await sql("select set_config('test.fault',$1,true)",[fault]);
  await as(owner);
  const saved=(await one('select public.draft_save($1) item',[{...scope,operation_id:uuid(),expected_version:0,patch:{form:{values:tx}}}])).item;
  assert.equal(saved.version,1);
  const intent={draft_pk:saved.id,draft_id:scope.draft_id,operation_id:saved.id,version:1};
  const submit=async (input=tx,binding=intent)=>
    (await one('select public.submit_lease_transaction_draft_v1($1,$2) item',[input,binding])).item;
  await checkedError(sql,()=>submit(tx,{...intent,version:8}),'40001');
  await checkedError(sql,()=>submit({...tx,submitter_id:viewer}),'42501');
  // The old direct INSERT must not interpret stale or malformed caller state.
  for (const residue of ['{','{}',JSON.stringify(intent),JSON.stringify({...intent,version:99})]) {
    await sql("select set_config('app.workspace_lease_intent',$1,true)",[residue]);
    await sql("insert into public.lease_transactions(company,submitter_id) values('无草稿旧页面',$1)",[owner]);
  }
  const created=await submit();
  assert(created.id);
  assert.deepEqual(await submit(),created);
  await checkedError(sql,()=>submit({...tx,company:'不同的请求'}),'22023');
  await as(null,'postgres');
  await sql(`update public.lease_transactions set company='修改已生效' where id=$1`,[created.id]);
  assert.equal((await one('select company from public.lease_transactions where id=$1',[created.id])).company,'修改已生效');
  assert.deepEqual(await sql('select submission_id from private.workspace_submission_receipts where draft_pk=$1',[saved.id]),
    [{submission_id:created.id}]);
  await sql('insert into public.building_metrics(id,record_year,record_quarter,is_locked) values(-99,2026,4,false)');
  await as(viewer);
  await checkedError(sql,()=>sql("select * from public.lock_quarter_with_reason(2026,4,'试验')"),'42501');
  await as(admin);
  await checkedError(sql,()=>sql("select * from public.lock_quarter_with_reason(2026,4,'')"),'22023');
  await sql("select * from public.lock_quarter_with_reason(2026,4,'核实后锁定')");
  await sql('set constraints all immediate');
  await as(null,'postgres');
  assert.equal((await one('select is_locked from public.building_metrics where id=-99')).is_locked,true);
}

async function exerciseBackfill({sql,one,as,owner,admin},fault,legacy) {
  const stock=uuid(), request=uuid();
  await as(null,'postgres');
  await sql("select set_config('test.fault',$1,true),set_config('test.backfill_building',$2,true)",[fault,stock]);
  await sql("insert into public.buildings(id,name,leasable_area) values($1,'回填测试',200)",[stock]);
  await sql("insert into public.building_assignments(building_id,user_id) values($1,$2)",[stock,owner]);
  const row={id:stock,submission:null,before:{qQuote:null,qVacArea:0},total:200,patch:{qQuote:378}};
  const savedDraft={version:'[null,200,null,null,null,null,0]',patch:{qQuote:'378'}};
  await sql(`insert into private.quarterly_backfill_drafts(actor,y,q,manager,revision,drafts,modified)
    values($1,2025,4,false,4,$2,$3),($4,2025,4,true,1,'4','[]')`,
    [owner,legacy?'false':{[stock]:{...savedDraft,patch:{qQuote:378,unknown:[1]}}},
      legacy?'false':{[stock]:'旧版不合法时间'},admin]);
  await sql(`insert into private.quarterly_backfill_receipts(actor,request_id,body,receipt)
    values($1,gen_random_uuid(),'[2025,4,false,false]','{"saved":false}'),
          ($1,gen_random_uuid(),'[2025,4,false,[{"id":"not-a-uuid"}]]','{"saved":[null]}')`,[admin]);
  const load=async manager=>(await one("select public.read_quarterly_backfill_v1(2025,4,$1) v",[manager])).v;
  await as(admin);
  const manager=await load(true);
  assert.deepEqual(manager.drafts,{});
  assert.equal(manager.rows[0].id,stock);
  if (!legacy) assert(manager.progress[stock].draftBy);
  await as(owner);
  const mine=await load(false);
  assert.equal(mine.revision,4);
  assert.deepEqual(mine.drafts,legacy?{}:{[stock]:savedDraft});
  const submit=async (version,change=row)=>(await one(
    version===null?"select public.submit_quarterly_backfill_v1(2025,4,false,$1,$2,$3,'') v":
      "select public.submit_quarterly_backfill_v2(2025,4,false,$1,$2,$3,'',$4) v",
    [owner,request,JSON.stringify([change]),...(version===null?[]:[version])])).v;
  await checkedError(sql,()=>submit(3),'P0001');
  if (!legacy) await checkedError(sql,()=>submit(null),'P0001');
  const revision=legacy?null:4;
  const receipt=await submit(revision);
  assert.equal(receipt.count,1);
  assert.equal(receipt.synced,1);
  assert.deepEqual(await submit(revision),receipt);
  await checkedError(sql,()=>submit(revision,{...row,patch:{qQuote:390}}),'P0001');
  await as(null,'postgres');
  assert.equal((await one('select asking_rent::int n from public.building_metrics where building_id=$1',[stock])).n,378);
  assert.equal((await one('select count(*)::int n from public.quarterly_submissions where building_id=$1',[stock])).n,1);
  assert.equal((await one("select revision from private.quarterly_backfill_drafts where actor=$1 and y=2025 and q=4",[owner])).revision,5);
  await sql('set constraints all immediate');
}

async function exerciseLegacyWriters({sql,one,as,owner,admin},fault) {
  const b=uuid(), f=uuid();
  await as('invalid-actor','postgres');
  await sql("select set_config('test.fault',$1,true)",[fault]);
  await sql("insert into public.buildings(id,name,former_names) values($1,'旧名','[]')",[b]);
  await sql("insert into public.future_supplies(id,name,building_id) values($1,'旧名',$2)",[f,b]);
  await sql("update public.buildings set name='新名',former_names='[\"旧名\"]' where id=$1",[b]);
  assert.equal((await one('select name from public.future_supplies where id=$1',[f])).name,'新名');
  assert.equal((await one('select count(*)::int n from public.lease_building_name_map where building_id=$1',[b])).n,2);
  await sql("insert into public.lease_building_name_map(market_code,alias_name,building_id) values('BJ','已占用',gen_random_uuid())");
  await checkedError(sql,()=>sql("update public.buildings set name='已占用' where id=$1",[b]),'23505');
  assert.equal((await one('select name from public.buildings where id=$1',[b])).name,'新名');
  await as(owner,'postgres');
  if (fault!=='lock-main') await sql("select private.media_audit_v1('building_photos',$1,'set_cover','{}')",[b]);
  await sql("insert into public.map_submarket_profiles values('测试商圈','原图')");
  const cover=(old,path)=>one("select public.update_submarket_cover('测试商圈',$1,$2,'fixture',32,123,456) changed",[old,path]);
  await as(owner);
  await checkedError(sql,()=>cover('原图','新图'),'42501');
  await as(null,'service_role');
  assert((await cover('原图','新图')).changed);
  assert.equal((await cover('原图','新图')).changed,false);
  await checkedError(sql,()=>cover('原图','其他'),'40001');
  await as(null,'postgres');
  assert.equal((await one("select cover_storage_path p from public.map_submarket_profiles where submarket='测试商圈'")).p,'新图');
  const pitch=action=>sql("insert into private.pitch_events(actor_id,session_id,action,target_id) values($1,gen_random_uuid(),$2,$3)",[admin,action,b]);
  const ai=action=>sql("insert into private.ai_management_events(actor_id,session_id,action,after_state) values($1,gen_random_uuid(),$2,$3)",
    [admin,action,{user_id:owner,enabled:true}]);
  // Missing optional asset catalog, ordinary Pitch and AI operations.
  await pitch('asset_save');
  await pitch('workspace_save');
  await ai('global');
  if (fault==='both' || fault==='lock-main' || fault==='skip-main') {
    const code=fault==='lock-main'?'55P03':'P0001';
    await checkedError(sql,()=>pitch('export_complete'),code);
    await checkedError(sql,()=>ai('grant'),code);
  } else {
    await pitch('export_complete');
    await ai('grant');
  }
  await sql('set constraints all immediate');
}

async function exerciseUnboundLease({sql,one,as,owner}) {
  const task=uuid();
  const data={submitter_id:owner,transaction_year:2026,transaction_quarter:'Q4',company:'无草稿正式提交'};
  const submit=async ()=>(await one('select public.submit_lease_transaction_draft_v1($1,$2) receipt',
    [data,{owner_id:owner,operation_id:task,draft_id:'new:'+task}])).receipt;
  await as(owner);
  const receipt=await submit();
  assert(receipt.id);
  assert.deepEqual(await submit(),receipt);
  await sql("set local app.workspace_lease_intent='malformed'");
  await sql("insert into public.lease_transactions(company,submitter_id) values('旧入口兼容',$1)",[owner]);
  await sql('set constraints all immediate');
}

async function installReceiptWriter({sql,read}) {
  await sql(`
    alter table public.audit_operation_receipts add column module text, add column completed_at timestamptz,
      alter column state set default 'pending';
    grant select,insert,update on public.audit_operation_receipts to service_role;
    grant select,update on public.user_roles to service_role;`);
  const old = await read('../../migrations/20261121140949_fix_audit_export_role_check.sql');
  await sql(old.slice(old.indexOf('create or replace function'),old.lastIndexOf('commit;')));
  const latest = await read('../../migrations/20261229011000_audit_outbox_and_identity.sql');
  const guard = latest.match(/do \$required_audit\$[\s\S]*?end \$required_audit\$;/i)[0];
  await sql(guard);
  await sql(guard);
}

async function installAccountWriters(ctx) {
  const {sql,read}=ctx;
  await sql(`
    alter table public.user_roles add column session_id uuid, add column offboarded_at timestamptz, add column offboarded_by uuid;
    create function private.active_submission_period_v1() returns table(submission_year int,submission_quarter int)
      language sql as $$ select 2026,4 $$;
    create or replace function private.pitch_query_authority(uuid,uuid,uuid) returns jsonb language sql stable security definer as $$
      select jsonb_build_object('allowed', exists(select from public.user_roles r join auth.users u on u.id=r.user_id
        where r.user_id=$1 and r.role in ('editor','admin') and not r.is_offboarded and u.deleted_at is null
          and (u.banned_until is null or u.banned_until<=clock_timestamp())))
    $$;`);
  const status=await read('../../migrations/20261215100000_phase1_user_offboarding_and_assignments.sql');
  const release=await read('../../migrations/20261216020000_offboarding_active_submission_period.sql');
  await sql(status.slice(status.indexOf('create or replace function private.require_assignment_admin_v1'),
    status.indexOf('create or replace function public.offboard_user_and_release_assignments_v1')));
  await sql(release.slice(release.indexOf('create or replace function public.offboard_user_and_release_assignments_v1'),
    release.indexOf('create or replace function public.assign_projects_v1')));
  await sql(`revoke all on function public.offboard_user_and_release_assignments_v1(uuid,text,text) from public,anon,service_role;
    grant execute on function public.offboard_user_and_release_assignments_v1(uuid,text,text) to authenticated;`);
  await installReceiptWriter(ctx);
}

async function exerciseProtectedOperations({sql,one,as,admin,viewer},fault) {
  await as(null,'postgres');
  await sql("select set_config('test.fault',$1,true)",[fault]);
  const target=uuid(), draft=uuid(), op=uuid();
  if (fault==='lock-main') await sql("set local lock_timeout='0'; set local statement_timeout='1s'");
  const blocked=['both','main','skip-main','lock-main'].includes(fault);
  const code=fault==='lock-main'?'55P03':'P0001';
  await sql("insert into auth.users(id) values($1)",[target]);
  await sql("insert into public.user_roles(user_id,role) values($1,'editor')",[target]);
  await sql('insert into public.building_assignments(building_id,user_id) values(gen_random_uuid(),$1)',[target]);
  await sql('insert into public.future_supply_assignments(future_supply_id,user_id,record_year,record_quarter) values(gen_random_uuid(),$1,2026,4)',[target]);
  const document={id:draft,title:'保留的业主草稿'};
  const save=()=>one("select public.pitch_v2_draft_save($1,$1,'colliers-china',$2,$3,0,$4) item",[target,draft,op,document]);
  const status=disabled=>one('select public.set_user_status_v1($1,$2) v',[target,disabled]);
  const depart=()=>one("select public.offboard_user_and_release_assignments_v1($1,'离职测试',$2) v",[target,uuid()]);
  await as(null,'service_role');
  assert.equal((await save()).item.revision,1);
  await as(viewer);
  await checkedError(sql,()=>status(true),'42501');
  await checkedError(sql,depart,'42501');
  await checkedError(sql,()=>sql("select public.audit_complete_operation($1,'success','{}')",[uuid()]),'42501');
  await as(admin);
  if (blocked) {
    await checkedError(sql,()=>status(true),code);
    await checkedError(sql,depart,code);
  } else {
    assert.equal((await status(true)).v.disabled,true);
    await as(null,'service_role');
    await checkedError(sql,save,'42501');
    await as(admin);
    assert.equal((await status(false)).v.disabled,false);
    assert.deepEqual((await depart()).v,{stockCount:1,futureCount:1});
    assert.deepEqual((await depart()).v,{stockCount:1,futureCount:1,alreadyOffboarded:true});
    await as(null,'service_role');
    await checkedError(sql,save,'42501');
  }
  await as(null,'postgres');
  const state=await one(`select
    (select banned_until>now() from auth.users where id=$1) banned,
    (select is_offboarded from public.user_roles where user_id=$1) departed,
    (select count(*)::int from public.building_assignments where user_id=$1::text) stock,
    (select count(*)::int from public.future_supply_assignments where user_id=$1) future,
    (select payload from public.pitch_v2_drafts where owner_id=$1 and draft_id=$2) draft`,[target,draft]);
  assert.deepEqual(state,{banned:blocked?null:true,departed:!blocked,stock:blocked?1:0,future:blocked?1:0,draft:document});
  assert.equal((await sql('delete from auth.users where id=$1 returning id',[target])).length,1);
  assert.equal((await one('select count(*)::int n from private.pitch_v2_draft_operations where owner_id=$1',[target])).n,1);
  assert.deepEqual((await one('select payload from public.pitch_v2_drafts where owner_id=$1 and draft_id=$2',[target,draft])).payload,document);
  await as(null,'service_role');
  await checkedError(sql,save,'42501');
  for (const [action,actor] of [['EXPORT_BACKUP',admin],['EXPORT_BACKUP',viewer],['CREATE_USER',admin],
    ['SALES_MATERIAL_DOWNLOAD',admin],['impersonate_start','admin@example.test'],['impersonate_end','admin@example.test']]) {
    const id=uuid();
    const account=action.startsWith('impersonate_')||action==='CREATE_USER';
    if (account) {
      // A minimal service account can insert into the journal but cannot read
      // it. Obtain the intent from the existing operation table instead.
      const rows=await sql(`insert into public.audit_operation_receipts
        (id,actor_id,action_type,target_table,target_id,module) values ($1,$2,$3,'user_roles',$4,'admin')
        returning id,actor_id,action_type,target_table,target_id,state`,[id,actor,action,target]);
      assert.deepEqual(rows,[{id,actor_id:actor,action_type:action,target_table:'user_roles',target_id:target,state:'pending'}]);
    } else {
      await sql("insert into public.audit_operation_receipts(id,actor_id,action_type,state) values ($1,$2,$3,'pending')",[id,actor,action]);
    }
    const complete=()=>one("select public.audit_complete_operation($1,'success','{}') ok",[id]);
    if (actor===viewer) await checkedError(sql,complete,'42501');
    else if (blocked) await checkedError(sql,complete,code);
    else {
      assert((await complete()).ok);
      assert((await complete()).ok);
      await checkedError(sql,()=>sql("select public.audit_complete_operation($1,'failed','{}')",[id]),'22023');
      if (account) {
        assert.equal((await one("select has_column_privilege(current_user,'public.audit_logs','event_id','select') allowed")).allowed,false);
        await as(null,'postgres');
        assert.deepEqual(await sql('select user_id,action_type,target_id from public.audit_logs where event_id=$1',[id]),
          [{user_id:actor,action_type:action,target_id:target}]);
        await as(null,'service_role');
      }
    }
    assert.equal((await one('select state from public.audit_operation_receipts where id=$1',[id])).state,
      actor===viewer||blocked?'pending':'success');
  }
  await sql('set constraints all immediate');
}

async function exerciseConcurrentAdmin(ctx,blocker) {
  const {sql,one,as,admin,connect,name}=ctx;
  await as(null,'postgres');
  const changingAdmin=uuid();
  await sql("insert into public.user_roles(user_id,role) values($1,'admin')",[changingAdmin]);
  await sql("begin;set local statement_timeout='5s'");
  await installReceiptWriter(ctx);
  const pid=(await one('select pg_backend_pid() pid')).pid;
  const observer=await connect(name);
  try {
    // A normal concurrent edit keeps its original row-ordering semantics.
    // Wait for the update, then observe either the surviving or revoked grant.
    for (const actor of [admin,changingAdmin]) {
      const id=uuid();
      await as(null,'service_role');
      await sql("insert into public.audit_operation_receipts(id,actor_id,action_type,state) values ($1,$2,'EXPORT_BACKUP','pending')",[id,actor]);
      await blocker.query("begin;set local lock_timeout='1s'");
      await blocker.query("update public.user_roles set role=$2 where user_id=$1",[actor,actor===admin?'admin':'viewer']);
      await sql('savepoint completion');
      const completed=one("select public.audit_complete_operation($1,'success','{}') ok",[id]).then(v=>v,error=>({error}));
      const until=Date.now()+2000;
      while (!(await observer.query('select $1::int=any(pg_blocking_pids($2)) waiting',[blocker.processID,pid])).rows[0].waiting) {
        assert(Date.now()<until,'expected the original authorization lock');
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      await blocker.query(actor===admin?'rollback':'commit');
      const result=await completed;
      if (actor===admin) {
        if (result.error) throw result.error;
        assert.equal(result.ok,true);
      } else {
        assert.equal(result.error?.code,'42501');
        await sql('rollback to completion');
      }
      assert.equal((await one('select state from public.audit_operation_receipts where id=$1',[id])).state,
        actor===admin?'success':'pending');
      await sql('release completion');
    }
  } finally {
    await blocker.query('rollback');
    await observer.end();
    await sql('rollback');
  }
}

async function exerciseOtherBuckets({sql,as,owner}) {
  await as(null,'postgres');
  // A legacy permissive policy can make this bucket visible independently of
  // workspace drafts. Its reads and writes must never evaluate a draft guard.
  await sql(`
    create or replace function private.workspace_file_allowed(p_path text,p_write boolean)
      returns boolean language plpgsql security definer as $$
      begin raise exception 'unavailable_draft_service'; end $$;`);
  await as(owner);
  await checkedError(sql,()=>sql("insert into storage.objects values('workspace-drafts','blocked',$1,'{}')",[owner]),'P0001');
  await checkedError(sql,()=>sql("insert into storage.objects values('admin-dev-plan-images','blocked',$1,'{}')",[owner]),'42501');
  for (const bucket of ['building-photos','legacy-files']) {
    await sql("insert into storage.objects values($1,'existing-object',$2,'{}')",[bucket,owner]);
    const filter=" where name='existing-object' and bucket_id is not distinct from $1";
    assert.equal((await sql('select name from storage.objects'+filter,[bucket])).length,1);
    assert.equal((await sql("update storage.objects set metadata='{}'"+filter+' returning name',[bucket])).length,1);
    assert.equal((await sql('delete from storage.objects'+filter+' returning name',[bucket])).length,1);
  }
}

async function exerciseBoundDraftLocks({sql,one,as,admin},blocker) {
  const id=uuid(),draft=uuid();
  await as(admin);
  await sql("set local lock_timeout='0';set local statement_timeout='1500ms'");
  // A bound request never bypasses a missing or stale observation. Probe all
  // its draft-side dependencies independently, before taking business locks.
  await blocker.query("insert into private.workspace_drafts(id,owner_id,organization_id,module,draft_id,version) values($1,$2,'colliers-china','admin',$3,1)",
    [draft,admin,'override:2026:Q4:'+id]);
  const call=()=>one("select public.submit_quarterly_admin_override_draft_v1($1,2026,4,'GradeA','[]','[]',$2,'核对')",
    [id,{draft_pk:draft,operation_id:id,version:1,final:true}]);
  for (const table of ['workspace_drafts','workspace_submission_receipts','workspace_draft_conflicts',null]) {
    await blocker.query("begin;set local lock_timeout='1s'");
    try {
      if (table) await blocker.query('lock table private.'+table+' in access exclusive mode');
      else await blocker.query('select from private.workspace_drafts where id=$1 for update',[draft]);
      await checkedError(sql,call,'55P03');
    } finally { await blocker.query('rollback'); }
  }
  // A version snapshot is only used after the business receipt. Its lock
  // cannot take precedence over a real request/version mismatch.
  await blocker.query('begin; lock table private.workspace_draft_versions in access exclusive mode');
  try { await checkedError(sql,call,'40001'); }
  finally { await blocker.query('rollback'); }
  // A normally completing autosave should proceed to the actual unchanged
  // stale-version check, not be mistaken for an unavailable draft table.
  await blocker.query('begin');
  try {
    await blocker.query('select from private.workspace_drafts where id=$1 for update',[draft]);
    await Promise.all([checkedError(sql,call,'40001'),blocker.query('select pg_sleep(0.03);rollback')]);
  } finally { await blocker.query('rollback'); }
  await checkedError(sql,call,'40001');
  await as(null,'postgres');
  assert.equal((await sql('select from private.quarterly_override_requests where request_id=$1',[id])).length,0);
}

async function exerciseStrong({sql,one,as,admin,owner}) {
  await as(null,'service_role');
  const post=(action,key=uuid(),target=owner,actor=admin)=>sql(
    `insert into public.audit_logs(user_id,action_type,request_source,target_table,target_id,event_id,details)
     values($1,$2,'server','report',$3,$4,'{"_delivery":"audit_outbox"}')`,
    [actor,action,target,key]);
  for (const action of ['CREATE_USER','IMPERSONATE_START','IMPERSONATE_END','SALES_MATERIAL_DOWNLOAD','PPT_STUDIO_EXPORT','EXPORT_BACKUP']) {
    for (const mode of ['outbox','skip']) {
      await sql("select set_config('test.fault',$1,true)",[mode]);
      await checkedError(sql,()=>post(action),'P0001');
    }
  }
  await sql("set local test.fault=''");
  const id=uuid();
  await post('EXPORT_BACKUP',id);
  await post('EXPORT_BACKUP',id);
  await checkedError(sql,()=>post('CREATE_USER',id),'P0001');
  await checkedError(sql,()=>post('EXPORT_BACKUP',id,uuid()),'P0001');
  await checkedError(sql,()=>post('EXPORT_BACKUP',id,owner,owner),'P0001');
  await as(null,'postgres');
  assert.equal((await one('select count(*)::int n from private.audit_outbox where event_id=$1',[id])).n,1);
  await as(owner);
  await checkedError(sql,()=>sql("select private.audit_business_event('bad','bad','{}')"),'42501');
}

async function exerciseLegacy({sql,one,as,owner}) {
  await as(owner,'postgres');
  await sql("insert into public.quarterly_submissions(building_id) values(gen_random_uuid())");
  const nested=Array.from({length:30}).reduce(a=>({child:a}),'old');
  for (const details of [{saved:false},{saved:[null,1,{}]},{saved:'corrupt'},[null],nested]) {
    await sql(`insert into public.audit_logs(user_id,action_type,request_source,target_table,target_id,details)
      values($1,'QUARTERLY_BACKFILL','server_rpc','quarterly_submissions','legacy-id',$2),
            ($1,'TRANSFER_SUBMISSION','server_rpc','lease_transactions','old-non-uuid',$2)`,[owner,JSON.stringify(details)]);
  }
  await checkedError(sql,()=>sql('select private.workspace_clean($1)',[nested]),'22023');
  const {id}=await one("insert into public.lease_transactions(company) values('兼容旧编辑') returning id");
  await as('malformed','postgres');
  assert.equal((await sql("update public.lease_transactions set company='编辑成功' where id=$1 returning id",[id])).length,1);
  await as(null,'postgres');
  await sql(`insert into private.audit_outbox(event_id,actor_id,payload)
    values('old-source', 'unknown', '{"action_type":"OLD_SOURCE"}')`);
  await sql('set constraints all immediate');
  assert.equal((await one("select actor_snapshot->>'kind' kind from private.audit_outbox where event_id='old-source'")).kind,'unknown');
}

async function exerciseCommittedLock(ctx,blocker) {
  const {one,sql,as,owner,drain}=ctx;
  await as(owner,'postgres');
  const ids=[];
  // A real COMMIT (not only SET CONSTRAINTS) must still complete when the
  // deferred actor lookup cannot acquire a read lock. Save the original ID,
  // then prove the worker can consume the unattributed row without relabeling.
  for (const table of ['auth.users','public.user_roles','public.buildings','public.future_supplies']) {
    await blocker.query('begin; lock table '+table+' in access exclusive mode');
    try {
      await sql("begin; set local lock_timeout='140ms'; set local statement_timeout='2s'");
      const {id}=await one("insert into public.lease_transactions(company,submitter_id) values('姓名目录暂时不可用',$1) returning id",[owner]);
      ids.push(id);
      await sql('commit');
    } finally {
      await blocker.query('rollback');
      await sql('rollback');
    }
  }
  await as(null,'postgres');
  assert.equal((await one(`select count(*)::int n from private.audit_outbox where actor_snapshot is null and
    processed_at is null and payload->>'target_id'=any($1::text[])`,[ids])).n,ids.length);
  await drain();
  assert.equal((await one(`select count(*)::int n from public.audit_logs where user_id=$1 and actor_kind='unknown'
    and actor_name is null and target_id=any($2::text[])`,[owner,ids])).n,ids.length);
}

// PostgreSQL permits BEFORE triggers to return NULL without an error. Exercise
// the actual public RPCs, including replays, with the destination silently absent.
async function exerciseDraftEvidence({sql,one,as,owner,admin}) {
  await as(null,'postgres');
  await sql(`
    create function private.test_workspace_write() returns trigger language plpgsql as $$
    declare mode text:=current_setting('test.workspace_write',true);
    begin
      if mode=tg_table_name||':'||tg_op then return null; end if;
      if mode='wrong_receipt' and tg_table_name='workspace_submission_receipts' then
        new.submission_id:=gen_random_uuid()::text;
      end if;
      if mode='ignore_update' and tg_table_name='workspace_drafts' and tg_op='UPDATE' then return old; end if;
      if mode='old:'||tg_table_name and tg_op='UPDATE' then return old; end if;
      if mode='wrong_copy' and tg_table_name='workspace_draft_versions' then new.data:='{}'; end if;
      if mode='wrong_conflict' and tg_table_name='workspace_draft_conflicts' then new.local_value:='null'; end if;
      if mode='wrong_operation' and tg_table_name='workspace_draft_operations' then new.receipt:='{}'; end if;
      return new;
    end $$;
  `);
  for (const table of ['workspace_drafts','workspace_draft_conflicts','workspace_draft_operations',
    'workspace_draft_versions','workspace_draft_files','workspace_submission_receipts']) {
    await sql('create trigger test_workspace_write before insert or update on private.'+table+
      ' for each row execute function private.test_workspace_write()');
  }
  const fault = async (target,call) => {
    await sql("select set_config('test.workspace_write',$1,true)",[target]);
    try { await checkedError(sql,call,'P0D01'); }
    finally { await sql("set local test.workspace_write=''"); }
  };
  const scope={owner_id:owner,organization_id:'colliers-china',module:'update',draft_id:'evidence:'+uuid()};
  const rpc=async (action,props={})=>(await one('select public.draft_'+action+'($1) result',[{...scope,...props}])).result;
  const initial={expected_version:0,operation_id:uuid(),patch:{input:'本次输入'}};
  await as(owner);
  for (const target of ['workspace_drafts:INSERT','workspace_drafts:UPDATE','workspace_draft_versions:INSERT',
    'workspace_draft_operations:INSERT','wrong_operation','ignore_update','wrong_copy']) {
    await fault(target,()=>rpc('save',initial));
    assert.equal((await rpc('get')).draft,null);
  }
  const first=await rpc('save',initial);
  assert.equal(first.version,1);
  assert.equal((await rpc('save',initial)).replayed,true);
  const stale={expected_version:0,operation_id:uuid(),patch:{input:'另一个版本'}};
  await fault('workspace_draft_conflicts:INSERT',()=>rpc('save',stale));
  await fault('wrong_conflict',()=>rpc('save',stale));
  assert.equal((await rpc('get')).draft.version,1);
  const conflicted=await rpc('save',stale);
  assert.equal(conflicted.draft.conflicts.length,1);
  const resolution={operation_id:uuid(),expected_version:2,conflict_id:conflicted.draft.conflicts[0].id,resolution:'cloud'};
  await fault('workspace_draft_conflicts:UPDATE',()=>rpc('resolve_conflict',resolution));
  await fault('old:workspace_draft_conflicts',()=>rpc('resolve_conflict',resolution));
  await fault('workspace_drafts:UPDATE',()=>rpc('resolve_conflict',resolution));
  assert.equal((await rpc('get')).draft.conflict_count,1);
  assert.equal((await rpc('resolve_conflict',resolution)).version,3);
  assert.equal((await rpc('get')).draft.data.input,'本次输入');
  const archive={operation_id:uuid(),expected_version:3};
  await fault('workspace_drafts:UPDATE',()=>rpc('archive',archive));
  await fault('ignore_update',()=>rpc('archive',archive));
  assert.equal((await rpc('get')).draft.status,'active');
  const file={operation_id:uuid(),name:'留存.pdf',size:128,media_type:'application/pdf'};
  await fault('workspace_draft_files:INSERT',()=>rpc('file_prepare',file));
  const prepared=await rpc('file_prepare',file);
  await as(null,'postgres');
  await sql("update private.workspace_draft_files set created_at=now()-interval '2 days' where id=$1",[prepared.file_id]);
  await as(owner);
  await fault('workspace_draft_files:UPDATE',()=>rpc('file_prepare',file));
  await fault('old:workspace_draft_files',()=>rpc('file_prepare',file));
  assert.equal((await rpc('file_prepare',file)).file_id,prepared.file_id);
  await sql("insert into storage.objects values('workspace-drafts',$1,$2,$3)",
    [prepared.object_path,owner,{size:file.size,mimetype:file.media_type}]);
  const completion={operation_id:uuid(),file_id:prepared.file_id};
  await fault('workspace_draft_files:UPDATE',()=>rpc('file_complete',completion));
  assert.equal((await rpc('get')).draft.files.length,0);
  assert.equal((await rpc('file_complete',completion)).file_id,prepared.file_id);
  assert.equal((await rpc('get')).draft.files.length,1);

  const op=uuid(),submission=uuid();
  const record=async (id=submission,operation=op,revision=3)=>
    (await one('select public.draft_record_submission($1,$2,$3,$4,$5) result',[owner,first.id,operation,revision,id])).result;
  await as(null,'service_role');
  for (const target of ['workspace_submission_receipts:INSERT','wrong_receipt','workspace_drafts:UPDATE','ignore_update']) {
    await fault(target,()=>record());
    await as(owner);
    assert.equal((await rpc('submission_status',{operation_id:op})).submitted,false);
    assert.equal((await rpc('get')).draft.status,'active');
    await as(null,'service_role');
  }
  const earlier=uuid();
  assert.equal((await record(uuid(),earlier,1)).version,1);
  await as(owner);
  assert.equal((await rpc('get')).draft.status,'active');
  await as(null,'service_role');
  const confirmed=await record();
  assert.equal(confirmed.submitted,true);
  assert.equal(confirmed.operation_id,op);
  assert(confirmed.submitted_at);
  assert.deepEqual(await record(),confirmed);
  await checkedError(sql,()=>record(uuid()),'P0001');
  await as(owner);
  assert.equal((await rpc('submission_status',{operation_id:op})).receipt.submission_id,submission);
  assert.equal((await rpc('get')).draft.status,'submitted');
  const restart={operation_id:uuid(),expected_version:4,patch:{input:'第二次打开'}};
  await fault('workspace_drafts:UPDATE',()=>rpc('restart',restart));
  await fault('ignore_update',()=>rpc('restart',restart));
  assert.equal((await rpc('get')).draft.status,'submitted');
  assert.equal((await rpc('restart',restart)).draft.data.input,'第二次打开');
  assert.equal((await rpc('restart',restart)).replayed,true);
  const grant=await rpc('authorize_restore',{operation_id:uuid(),version:1,expected_version:5,admin_id:admin});
  assert.ok(grant.grant_id);
  await as(admin);
  const restore={operation_id:uuid(),grant_id:grant.grant_id,expected_version:5,version:1};
  await fault('old:workspace_draft_operations',()=>rpc('restore',restore));
  const restored=await rpc('restore',restore);
  assert.equal(restored.version,6);
  assert.equal(restored.draft,undefined);
  assert.equal((await rpc('restore',{...restore,operation_id:uuid()})).error,'DRAFT_FORBIDDEN');
  await as(owner);
  assert.equal((await rpc('get')).draft.data.input,'本次输入');
}

async function exercisePitchEvidence({sql,one,as,owner}) {
  await as(null,'postgres');
  // Keep the original Pitch event stream and the old public RPC wrappers. The
  // two audit destinations fail while successful draft writes still persist.
  await sql(`
    set local test.fault='both';
    create function private.test_pitch_write() returns trigger language plpgsql as $$
    declare mode text:=current_setting('test.pitch_write',true);
    begin
      if mode=tg_table_name||':'||tg_op then return null; end if;
      if mode='old_row' and tg_table_name='pitch_v2_drafts' and tg_op='UPDATE' then return old; end if;
      if mode='incorrect_receipt' and tg_table_name='pitch_v2_draft_operations' then
        new.response_revision:=new.response_revision+1;
      end if;
      if mode='incorrect_snapshot' and tg_table_name='pitch_v2_draft_snapshots' then new.payload:='{}'; end if;
      return new;
    end $$;
    create trigger test_pitch_write before insert or update on public.pitch_v2_drafts
      for each row execute function private.test_pitch_write();
    create trigger test_pitch_write before insert on private.pitch_v2_draft_operations
      for each row execute function private.test_pitch_write();
    create trigger test_pitch_write before insert on private.pitch_v2_draft_snapshots
      for each row execute function private.test_pitch_write();
  `);
  const id=uuid(), org='colliers-china', createId=uuid(), editId=uuid(), removeId=uuid(), restoreId=uuid();
  const draft={id,title:'初稿',draftAccessRevision:'personal'};
  const revised={...draft,title:'刚刚修改'};
  const save=(operation,revision,doc)=>one('select public.pitch_v2_draft_save($1,$1,$2,$3,$4,$5,$6) doc',
    [owner,org,id,operation,revision,doc]);
  const archive=()=>one('select public.pitch_v2_draft_remove($1,$1,$2,$3,$4,2) doc',[owner,org,id,removeId]);
  const restore=()=>one('select public.pitch_v2_draft_restore($1,$2,$3,3) doc',[org,id,restoreId]);
  const fault=async (targets,call)=>{
    for (const target of targets) {
      await sql("select set_config('test.pitch_write',$1,true)",[target]);
      try { await checkedError(sql,call,'P0D01'); }
      finally { await sql("set local test.pitch_write=''"); }
    }
  };
  const immutable=['pitch_v2_draft_operations:INSERT','incorrect_receipt'];
  const changes=['pitch_v2_drafts:UPDATE','old_row',...immutable];
  const snapshots=['pitch_v2_draft_snapshots:INSERT','incorrect_snapshot',...changes];
  await as(null,'service_role');
  await fault(['pitch_v2_drafts:INSERT',...immutable],()=>save(createId,0,draft));
  assert.deepEqual((await save(createId,0,draft)).doc,{id,revision:1});
  await fault(changes,()=>save(editId,1,revised));
  assert.deepEqual((await save(editId,1,revised)).doc,{id,revision:2});
  assert.deepEqual((await save(editId,1,revised)).doc,{id,revision:2});
  await checkedError(sql,()=>save(editId,1,draft),'23505');
  await fault(snapshots,archive);
  assert.deepEqual((await archive()).doc,{id,revision:3});
  assert.deepEqual((await archive()).doc,{id,revision:3});
  await as(owner);
  await fault(snapshots,restore);
  assert.deepEqual((await restore()).doc,{id,revision:4});
  assert.deepEqual((await restore()).doc,{id,revision:4});
  const actual=await one('select title,payload,revision from public.pitch_v2_visible_drafts() where draft_id=$1',[id]);
  assert.deepEqual(actual,{title:revised.title,payload:revised,revision:4});
  await as(null,'postgres');
  assert.equal((await one('select count(*)::int n from private.pitch_v2_draft_operations where owner_id=$1 and draft_id=$2',[owner,id])).n,4);
  assert.equal((await one('select count(*)::int n from private.pitch_v2_draft_snapshots where draft_id=$1 and payload=$2',[id,revised])).n,2);
  assert.equal((await one('select count(*)::int n from private.pitch_events where actor_id=$1 and target_id=$2',[owner,id])).n,3);
}

async function exerciseDraftMetrics({sql,one,as,owner},blocker) {
  await blocker.query('begin; set local lock_timeout=\'1s\'; lock table private.workspace_sync_minutes,private.workspace_sync_issues in access exclusive mode');
  try {
    await as(owner);
    const scope={owner_id:owner,organization_id:'colliers-china',module:'update',draft_id:'metrics:'+uuid()};
    await sql("set local lock_timeout='1s'; set local statement_timeout='700ms'");
    const result=await one('select public.draft_save($1) doc',[{...scope,expected_version:0,operation_id:uuid(),patch:{a:1}}]);
    assert.equal(result.doc.draft.data.a,1);
    assert.equal((await one('show lock_timeout')).lock_timeout,'1s');
    const status=await one('select public.draft_submission_status($1) doc',[{...scope,operation_id:uuid()}]);
    assert.equal(status.doc.submitted,false);
    assert.equal((await one('show lock_timeout')).lock_timeout,'1s');
  } finally { await blocker.query('rollback'); }
}

export async function testBusinessFaults(ctx) {
  const {sql,one,as,owner,admin,viewer,absent,connect,name,drain}=ctx;
  const blocker=await connect(name);
  let stage='fixture';
  const isolated=async (label,fn)=>{
    stage=label;
    await sql('savepoint test_case');
    try { await fn(); }
    finally { await sql('rollback to test_case;release test_case'); }
  };
  try {
    await drain();
    await as(null,'postgres');
    await sql("begin;set local statement_timeout='3s';set local lock_timeout='200ms'");
    const installMedia=await installBusinessFixture(ctx);
    await installAccountWriters(ctx);
    assert.equal((await one(`select count(*)::int n from pg_catalog.pg_proc where proname in
      ('submit_quarterly_admin_override_v1','audit_lease_transaction_update','admin_dev_plan_action')
      and position('/* ordinary-audit-v1 */' in prosrc)>0`)).n,3);
    for (const [what,table] of [['lock-queue','private.audit_outbox'],['lock-main','public.audit_logs'],
        ['lock-both','private.audit_outbox,public.audit_logs']]) {
      stage=what+' blocking writer';
      await blocker.query("begin;set local lock_timeout='1s';lock table "+table+' in access exclusive mode');
      try {
        await isolated(what,()=>exerciseTriggers(ctx,what));
        if (what==='lock-main') {
          await isolated('locked legacy',()=>exerciseLegacyWriters(ctx,what));
          await isolated('locked protected',()=>exerciseProtectedOperations(ctx,what));
        }
        await isolated(what+' override',()=>exerciseQuarter(ctx,what,'unbound'));
      } finally { await blocker.query('rollback'); }
    }
    await blocker.query("begin;set local lock_timeout='1s';lock table private.workspace_drafts,private.workspace_submission_receipts in access exclusive mode");
    try {
      await isolated('draft table lock: lease',()=>exerciseUnboundLease(ctx));
      await isolated('draft table lock: override',()=>exerciseQuarter(ctx,'lock-drafts','unbound'));
    } finally { await blocker.query('rollback'); }
    await isolated('unrelated storage bucket',()=>exerciseOtherBuckets(ctx));
    await isolated('bound override locks',()=>exerciseBoundDraftLocks(ctx,blocker));
    await isolated('silent workspace writes',()=>exerciseDraftEvidence(ctx));
    await isolated('metrics lock',()=>exerciseDraftMetrics(ctx,blocker));
    console.log('PASS: rejected silent draft, attachment and submission writes, exact replay, late receipts and locked statistics');
    console.log('PASS: unrelated Storage reads and writes without a draft service, bounded explicit admin bindings and original conflict checks');
    stage='media writer';
    await installMedia();
    await inject(ctx);
    await isolated('confirmed Pitch writes',()=>exercisePitchEvidence(ctx));
    console.log('PASS: real Pitch save, old remove and restore refuse missing writes and altered receipts while both audit sinks fail');
    for (const [actor,mode] of [[owner,'editor'],[viewer,'viewer'],[admin,'admin'],[admin,'simulated'],
      [absent,'absent'],[null,'system'],[null,'anonymous'],['bad-identity','malformed']]) {
      for (const fault of ['healthy','outbox','both']) {
        await isolated(mode+' '+fault,()=>exerciseTriggers(ctx,fault,actor,mode));
      }
    }
    for (const fault of ['skip','freeze','main']) await isolated(fault,()=>exerciseTriggers(ctx,fault));
    console.log('PASS: 16 installed triggers with 8 actor contexts, rejected/suppressed inserts, both destinations offline, freeze and concurrent table locks');
    for (const fault of ['healthy','outbox','both','link','freeze','DRAFT_SUBMIT']) {
      for (const kind of ['self','unbound','bound']) {
        await isolated(fault+' '+kind,()=>exerciseQuarter(ctx,fault,kind));
      }
      await isolated(fault+' lease',()=>exerciseLease(ctx,fault));
    }
    console.log('PASS: actual quarterly batch, both override paths, master sync, lock reasons, lease create/edit, stale intents, permission denial, conflict and replay under failure');
    for (const fault of ['healthy','outbox','both','skip-main']) {
      await isolated(fault+' legacy',()=>exerciseLegacyWriters(ctx,fault));
      for (const legacy of [true,false]) {
        await isolated(fault+' backfill '+(legacy?'v1':'v2'),()=>exerciseBackfill(ctx,fault,legacy));
      }
    }
    console.log('PASS: old/new backfill and damaged history, building identity and alias conflicts, market covers, media, Pitch, AI, unbound writers with both draft tables locked');
    for (const fault of ['healthy','outbox','both','main','skip-main']) {
      await isolated(fault+' required',()=>exerciseProtectedOperations(ctx,fault));
    }
    await isolated('protected',()=>exerciseStrong(ctx));
    await isolated('legacy',()=>exerciseLegacy(ctx));
    await sql('rollback');
    stage='authorization lock';
    await exerciseConcurrentAdmin(ctx,blocker);
    console.log('PASS: actual account disable, enable and departure with Pitch drafts, required account and backup receipts, audit lock and concurrent authorization');
    stage='commit-time enrichment';
    await exerciseCommittedLock(ctx,blocker);
    console.log('PASS: strict receipts for account, impersonation, download and backup, malformed historical data, commit-time directory lock and worker recovery');
  } catch (error) {
    console.error('business fault case:',stage,error.stack?.split('\n').filter(line=>line.includes('business-faults.mjs:')).join('\n'));
    throw error;
  } finally {
    await blocker.end();
    await sql('rollback');
    await as(null,'postgres');
  }
}

