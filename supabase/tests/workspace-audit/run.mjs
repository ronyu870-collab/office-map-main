/**
 * Requires a fresh disposable PostgreSQL instance on a local-only Unix socket.
 * Does not read dotenv or use Supabase, a URL, an existing project database or a password.
 * PGHOST=/private/tmp/... PGPORT=... WORKSPACE_TEST_DISPOSABLE=yes node supabase/tests/workspace-audit/run.mjs
 */
import { readFile, readdir } from 'node:fs/promises';
import { mainMigrationCount, mainMigrationTip, workspaceMigrations } from './migrations.mjs';
import { randomUUID as uuid } from 'node:crypto';
import assert from 'node:assert/strict';
import pg from 'pg';
import { testBusinessFaults } from './business-faults.mjs';
import { testOssUpload } from './oss-upload.mjs';

const { PGHOST: host, PGPORT: port, WORKSPACE_TEST_DISPOSABLE: disposable } = process.env;
assert(disposable === 'yes' && /^\/(?:private\/)?tmp\/[a-z0-9._-]+$/i.test(host) && /^\d{4,5}$/.test(port),
  'Expected an explicit disposable local PostgreSQL socket');
const connect = async database => {
  const client = new pg.Client({ host, port: Number(port), user: 'postgres', database, ssl: false });
  await client.connect();
  return client;
};
const system = await connect('postgres');
const name = 'phase1_' + uuid().replaceAll('-', '');
try {
  const { rows: [settings] } = await system.query("select current_setting('listen_addresses') addresses,inet_server_addr() server");
  assert.equal(settings.addresses, '');
  assert.equal(settings.server, null);
  await system.query('create database ' + name + " encoding 'UTF8' template template0");
} finally { await system.end(); }
const db = await connect(name);
const sql = async (stmt, values) => (await db.query(stmt, values)).rows;
const one = async (stmt, values) => (await sql(stmt, values))[0];
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const owner = uuid(), other = uuid(), admin = uuid(), viewer = uuid(), absent = uuid();
async function as(id, role = 'authenticated') {
  assert(['authenticated','service_role','postgres'].includes(role));
  await sql('reset role');
  await sql("select set_config('test.actor',$1,false)", [id ?? '']);
  await sql('set role ' + role);
}
// Hold an older writer open until the index builder waits for it. A new
// connection must still be able to insert into the same table at that point.
async function indexWithWriter(statement, historical) {
  const pitch = statement.includes(' on public.pitch_v2_drafts(');
  const table = pitch ? 'public.pitch_v2_drafts' : 'public.audit_logs';
  const blocker = await connect(name);
  let building;
  try {
    await blocker.query('begin');
    await blocker.query('lock table ' + table + ' in row exclusive mode');
    building = sql(statement).then(() => null, error => error);
    const writer = await connect(name);
    try {
      const until = Date.now() + 5_000;
      while (!(await writer.query('select $1::int = any(pg_blocking_pids($2)) waiting',
        [blocker.processID, db.processID])).rows[0].waiting) {
        assert(Date.now() < until, 'Expected index builder to wait for the earlier writer');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      await writer.query("begin; set local lock_timeout = '1s'");
      const inserted = pitch
        ? await writer.query(`insert into public.pitch_v2_drafts(owner_id,organization_id,draft_id,title,revision,payload)
            values($1,'old','probe','写入验证',1,'{"id":"probe","title":"写入验证"}') returning audit_draft_id`,[historical])
        : await writer.query("insert into public.audit_logs(user_id,action_type) values('test','INDEX_WRITE_PROBE')");
      assert.equal(inserted.rowCount,1);
      if (pitch) assert(inserted.rows[0].audit_draft_id);
    } finally {
      await writer.query('rollback');
      await writer.end();
    }
  } finally {
    await blocker.query('rollback');
    await blocker.end();
    const error = await building;
    if (error) throw error;
  }
}

// Use a second connection to test the committed window before the first batch.
async function assertBackfillProtection(historical) {
  const writer = await connect(name);
  try {
    await writer.query("set lock_timeout='5s'");
    const pending = await writer.query('select count(*)::int n from public.pitch_v2_drafts where audit_draft_id is null');
    assert.equal(pending.rows[0].n, 1001);
    await writer.query("insert into public.user_roles(user_id,role,chinese_name) values ($1,'editor','旧稿用户')",[historical]);
    await writer.query('begin');
    try {
      const op=uuid();
      const remove=()=>writer.query("select public.pitch_v2_draft_remove($1,$2,'colliers-china','old-1',$3,1) item",
        [historical,historical,op]);
      for (let i=0;i<2;i++) assert.deepEqual((await remove()).rows[0].item,{id:'old-1',revision:2});
      assert.equal((await writer.query('delete from auth.users where id=$1',[historical])).rowCount,1);
      assert.equal((await writer.query('select count(*)::int n from public.pitch_v2_drafts where owner_id=$1',[historical])).rows[0].n,1001);
      assert.equal((await writer.query(`select 1 from public.pitch_v2_drafts d join private.pitch_v2_draft_snapshots s
          on s.draft_pk=d.audit_draft_id and s.owner_id=d.owner_id join private.pitch_v2_draft_operations o
          on o.operation_id=s.operation_id and o.owner_id=s.owner_id
          where d.archived_at is not null and d.owner_id=$1 and d.draft_id='old-1' and s.payload=d.payload`,[historical])).rowCount,1);
    } finally { await writer.query('rollback'); }
    const empty = uuid();
    await writer.query('insert into auth.users(id) values($1)',[empty]);
    assert.equal((await writer.query('delete from auth.users where id=$1',[empty])).rowCount,1);
    console.log('PASS: before backfill, old remove RPC archives once, account deletion preserves drafts, snapshots and replay receipts');
  } finally { await writer.end(); }
}

async function testMigrations() {
  await sql(await read('./fixture.sql'));
  // Use the immutable mainline column DDL before installing the P0 writer.
  // The native replay exercises the full mainline projections and both AI readers.
  const leaseStart = await read('../../migrations/'+mainMigrationTip);
  const endOfColumns=leaseStart.indexOf('-- Both new columns');
  assert(endOfColumns>0);
  await sql(leaseStart.slice(0,endOfColumns)+'commit;');
  await sql(await read('./p1-fixture.sql'));
  await sql('create table public.building_metrics(id bigint primary key, record_year int, record_quarter int, is_locked boolean, locked_at timestamptz, locked_by uuid)');
  const locking = await read('../../migrations/20260801110130_restore_quarterly_oss_admin.sql');
  const rowUnlock = locking.indexOf('create or replace function public.unlock_row(');
  await sql(locking.slice(locking.indexOf('create or replace function public.lock_quarter('),
    locking.indexOf('$$;',rowUnlock)+3));
  // dev-plan conversion is outside this suite. The real writer declares its
  // source row type, so supply just the columns used by that branch.
  await sql('create table public.admin_issues(id uuid primary key,title text,description text)');
  await sql(await read('../../migrations/20261211025430_admin_dev_plans.sql'));
  const pitch = await read('../../migrations/20261210234651_pitch_v2_cloud_drafts_and_references.sql');
  await sql(pitch.slice(pitch.indexOf('create table if not exists public.pitch_v2_drafts'),
    pitch.indexOf('create or replace function private.pitch_v2_draft_write')));
  await sql(await read('../../migrations/20261213055000_pitch_private_draft_sources.sql'));
  const unified = await read('../../migrations/20261215060000_unified_system_config_and_role_permissions.sql');
  const legacy = unified.indexOf('create or replace function private.pitch_v2_draft_write(');
  await sql(unified.slice(legacy, unified.indexOf('grant execute on function public.pitch_v2_admin_draft_remove',legacy)));
  await sql(pitch.slice(pitch.indexOf('create or replace function public.pitch_v2_draft_save'),
    pitch.indexOf('grant usage on schema private to service_role')));
  await sql('grant execute on function private.pitch_v2_draft_write(uuid,uuid,text,text,uuid,integer,jsonb) to service_role');
  // A large pre-existing table must keep its physical file throughout the
  // metadata change. Track xmin to verify actual commits between batches.
  const historical=uuid();
  await sql('insert into auth.users(id) values ($1)',[historical]);
  await sql(`insert into public.pitch_v2_drafts(owner_id,organization_id,draft_id,title,revision,payload)
    select $1,'colliers-china','old-'||i,'旧稿',1,jsonb_build_object('id','old-'||i,'title','旧稿')
    from generate_series(1,1001) i`,[historical]);
  const relfile=async()=>one("select pg_relation_filenode('public.pitch_v2_drafts') oid");
  const original=await relfile();
  const all = (await readdir(new URL('../../migrations/', import.meta.url))).filter(f => /^\d{14}_.+\.sql$/.test(f)).sort();
  assert.equal(all[mainMigrationCount - 1], mainMigrationTip);
  assert.deepEqual(all.slice(mainMigrationCount), workspaceMigrations);
  assert.equal(new Set(all.map(file => file.slice(0,14))).size, all.length);
  // This minimal schema lacks revision, AI and building directory readers.
  // Both later fixes are exercised twice by the full native replay.
  const migrations = workspaceMigrations.filter(file => ![
    '20261229021000_lease_start_compatibility.sql',
    '20261230010000_building_area_status.sql',
  ].includes(file));
  let previousIds;
  for (let i=0;i<2;i++) {
    let concurrent=0;
    for (const file of migrations) {
      const migration=await read('../../migrations/'+file);
      try {
        if (file.endsWith('_concurrent.sql')) {
          if (i===0 && file === workspaceMigrations[1]) {
            // Valid historical text can exceed PostgreSQL's B-tree tuple limit.
            await sql(`with wide as (select string_agg(md5(i::text),'') v from generate_series(1,200) i)
              insert into public.audit_logs(user_id,action_type,module,object_id,object_type,batch_id,operation_id)
              select 'legacy',v,v,v,v,v,v from wide`);
          }
          // Sending multiple commands in one simple query implies a transaction.
          const statements=migration.replace(/^--.*$/gm,'').split(';').map(x=>x.trim()).filter(Boolean);
          for (const statement of statements) {
            assert.match(statement,/^create (unique )?index concurrently if not exists /i);
            if (i === 0) await indexWithWriter(statement, historical);
            else await sql(statement);
            concurrent++;
          }
        } else {
          assert.doesNotMatch(migration,/create (unique )?index [^;]*on public\.(audit_logs|pitch_v2_drafts)\b/i);
          for (const [index, part] of migration.split('-- statement-breakpoint').entries()) {
            await sql(part);
            if (i === 0 && file === workspaceMigrations[5] && index === 0) {
              await assertBackfillProtection(historical);
            }
          }
        }
      } catch (error) {
        console.error(file, 'line', migration.slice(0, Number(error.position)).split('\n').length);
        throw error;
      }
    }
    assert.equal(concurrent,7);
    assert.deepEqual(await relfile(),original);
    const rows=await sql('select audit_draft_id,xmin::text tx from public.pitch_v2_drafts where owner_id=$1 order by draft_id',[historical]);
    assert.equal(rows.length,1001);
    const ids=rows.map(row=>row.audit_draft_id);
    assert(!ids.includes(null));
    assert.equal(new Set(ids).size,1001);
    assert.deepEqual(Object.values(Object.groupBy(rows,row=>row.tx)).map(batch=>batch.length).sort((a,b)=>a-b),[1,500,500]);
    if (previousIds) assert.deepEqual(ids,previousIds);
    previousIds=ids;
    assert.equal((await one(`select convalidated from pg_constraint where conrelid='public.pitch_v2_drafts'::regclass
      and conname='pitch_v2_drafts_audit_id_present'`)).convalidated,true);
    assert.equal((await one(`select convalidated from pg_constraint where conrelid='private.pitch_v2_draft_operations'::regclass
      and conname='pitch_v2_draft_operations_action_check' `)).convalidated,true);
    assert.equal((await one(`select count(*)::int n from pg_index where indisvalid and indisready and indexrelid::regclass::text=any($1)`,
      [['audit_logs_module_time','audit_logs_action_time','audit_logs_object_time','audit_logs_batch_time','audit_logs_operation_time',
        'pitch_v2_drafts_audit_id','pitch_v2_drafts_archived']])).n,7);
  }
  await assert.rejects(sql("update public.pitch_v2_drafts set audit_draft_id=null where draft_id='old-1'"),{code:'23514'});
  assert.deepEqual(await one("select actor_kind,actor_name,batch_id from public.audit_logs where action_type='OLD_RECORD'"),
    { actor_kind: 'unknown', actor_name: null, batch_id: null });
  for (const [user, role, label] of [[owner, 'editor','编辑甲'],[other,'editor','编辑乙'],[admin,'admin','管理甲'],[viewer,'viewer','访客甲']]) {
    await sql('insert into public.user_roles(user_id,role,chinese_name) values ($1,$2,$3)', [user,role,label]);
    await sql('insert into auth.users(id) values($1)', [user]);
  }
  await sql('insert into auth.users(id,raw_user_meta_data) values ($1,$2)',[absent,{full_name:'目录外用户'}]);
  for (const table of ['quarterly_submissions','future_supply_submissions','lease_transactions','buildings']) {
    await sql('create trigger capture_event after insert or update or delete on public.'+table+
      " for each row execute function private.audit_critical_business_change('{name,asking_rent,company,new_building}')");
  }
  console.log('PASS: all eight migrations applied twice, 7 concurrent indexes valid with unblocked inserts, 1001 rows in 500/500/1 commits without table rewrite, historical attribution preserved');
}

try {
  await testMigrations();
  if (process.argv.includes('--burst')) {
    const { verifyAuditBurst } = await import('./burst.mjs');
    await verifyAuditBurst({ one, sql, connect, name, owner, other, admin, absent });
  } else if (process.argv.includes('--hour-outage')) {
    const { verifyHourOutage } = await import('./outage.mjs');
    await verifyHourOutage({ as, one, sql, connect, name, owner, other, admin, absent });
  } else {
    await verifyBusiness();
  }
} catch (error) {
  console.error(error.code ?? error.name, error.message, error.where ?? '', error.stack?.split('\n').filter(s => s.includes('run.mjs:')).join('\n'));
  process.exitCode=1;
} finally { await db.end(); }

async function verifyBusiness() {
  const { verifyLegacyContracts } = await import('./legacy-contracts.mjs');
  await verifyLegacyContracts({ sql, read });
  await testOssUpload({sql,one,as,owner,other,admin,viewer});
  await testAudit();
  await testDrafts();
  await testParallelSaves();
  await testDeferredDelivery();
  await testP0Submission();
  await testBoundOverride();
  await testLeaseDraft();
  const { verifyLeaseRollout } = await import('./lease-rollout.mjs');
  await verifyLeaseRollout({ read, sql, one, as, owner, other, viewer, connect, name, drain });
  await testPitchArchive();
  await testFeedbackReplay();
  await testPlanVersion();
  await testAuthTimeline();
  await testReviewEntry();
  await testP2CenterAndHealth();
  await testBusinessFaults({sql,one,as,owner,other,admin,viewer,absent,connect,name,read,drain});
  await testOutboxCapacity();
  if (process.env.WORKSPACE_TEST_CHROME) {
    const { verifyBrowserDrafts }=await import('./browser.mjs');
    await verifyBrowserDrafts({ executablePath:process.env.WORKSPACE_TEST_CHROME, open:()=>connect(name), owner, other });
    const { verifyResearchEditor }=await import('./p0-browser.mjs');
    await verifyResearchEditor({ executablePath:process.env.WORKSPACE_TEST_CHROME, open:()=>connect(name), owner });
    const { verifyLongEditors }=await import('./p1-browser.mjs');
    await verifyLongEditors({ executablePath:process.env.WORKSPACE_TEST_CHROME, open:()=>connect(name), owner:admin });
    const { verifyP2Browser }=await import('./p2-browser.mjs');
    await verifyP2Browser({ executablePath:process.env.WORKSPACE_TEST_CHROME, owner:admin });
  }
}

async function drain() {
  await as(null,'service_role');
  const { count } = await one('select public.audit_drain_outbox(250) count');
  await as(null,'postgres');
  const retries = await sql('select last_error from private.audit_outbox where last_error is not null');
  assert.deepEqual(retries, []);
  return count;
}

async function testAuthTimeline() {
  await as(null, 'postgres');
  const at = '2026-12-24T12:30:00Z';
  for (const [actor, minutes, action] of [[owner, -31, 'older'], [owner, -30, 'login'], [owner, 0, 'login_failed'],
    [owner, 30, 'logout'], [owner, 31, 'later'], [other, 0, 'login']]) {
    await sql("insert into auth.audit_log_entries values($1,$2::timestamptz+$3::int*interval '1 minute','127.0.0.1',$4)",
      [uuid(),at,minutes,{ user_id:actor, action, session_id:uuid(), provider:'should-not-leave', reason:'should-not-leave',
        user_agent:'password:should-not-leave', metadata:{ freeform:'should-not-leave' } }]);
  }
  const timeline=(limit,offset)=>sql('select * from public.admin_auth_timeline($1,$2,$3,$4)',[owner,at,limit,offset]);
  await as(owner);
  await assert.rejects(timeline(10,0), { code:'42501' });
  await as(admin);
  const rows = await timeline(10,0);
  assert.deepEqual(rows.map(row=>row.action), ['logout','login_failed','login']);
  assert(!JSON.stringify(rows).includes('should-not-leave'));
  assert(rows.every(row=>row.auth_session_id===null && row.user_id===owner));
  assert.equal((await timeline(1,1))[0].action, 'login_failed');
  const login = await sql("select * from public.admin_get_auth_audit_logs(50,0,null,$1,'audit_failed_login',false)", [owner]);
  assert(!JSON.stringify(login).includes('should-not-leave'));
  assert(login.some(row=>row.action==='login_failed'));
  await sql("select set_config('request.headers',$1,false)", [JSON.stringify({'x-colliers-impersonate-user':other})]);
  await assert.rejects(timeline(10,0), { code:'42501' });
  await assert.rejects(sql('select public.admin_audit_health()'),{ code:'42501' });
  await sql("select set_config('request.headers','{}',false)");
  console.log('PASS: actor/time correlation before pagination, admin-only access and Auth metadata minimization');
}

async function testReviewEntry() {
  const target=uuid();
  await as(admin,'postgres');
  await sql("insert into private.ai_turn_feedback values($1,$2,now()-interval '1 hour','needs_fix')",[target,owner]);
  for(let i=0;i<7;i++) await sql("insert into private.ai_turn_feedback values($1,$2,now(),'needs_fix')",[uuid(),i ? owner : other]);
  const review=async actor=>(await one('select public.admin_ai_trace_draft_v1($1,$2,7,0,0) as doc',[target,actor])).doc;
  await as(owner);
  await assert.rejects(review(null),{code:'42501'});
  await as(admin);
  await assert.rejects(review(other),{code:'P0002'});
  const result=await review(owner);
  assert.equal(result.feedback_page,1);
  assert(result.feedback.includes(target));
  assert.equal(result.feedback.length,2);
  console.log('PASS: targeted feedback review resolves later pages with actor isolation');
}

async function testP2CenterAndHealth() {
  const key={owner_id:admin,organization_id:'colliers-china',module:'settings',draft_id:'roles:p2'};
  const rpc=async (action,fields={})=>(await one('select public.draft_'+action+'($1) as value',
    [{...key,...fields}])).value;
  const center=async (filter={})=>(await one('select public.draft_center($1) as value',
    [{owner_id:admin,status:'active',...filter}])).value;
  const health=async ()=>(await one('select public.admin_audit_health() as value')).value.drafts;
  await as(admin);
  const before=await health();
  assert(Number.isInteger(before.save_attempts) && before.save_attempts>0);
  assert(before.restore_attempts>0 && before.restore_successes>0);
  const op=uuid();
  const first=await rpc('save',{operation_id:op,expected_version:0,patch:{form:{reason:'测试私有内容',
    confirmed:true, approved:true, cleanupConfirmed:true, unlockConfirm:true, finalPublish:true,
    api_key:'discard', newPassword:'discard', approval:true, codeVerifier:'discard', authorization:'discard',
    token:'discard', smsCode:'discard', otp:'discard', executeChecked:true, sessionId:'discard',
    execution:true, isApproved:true, confirmExecution:true, currentPwd:'discard', new_pwd:'discard',
    databaseUrl:'discard', otpPin:'discard', final_acknowledgement:true, refreshTokenId:'discard',
    fields:[{secret:'discard',clientApproved:true, value:'保留'}]}}});
  assert.deepEqual(first.draft.data,{form:{reason:'测试私有内容',fields:[{value:'保留'}]}});
  const second=await rpc('save',{draft_id:'flags:p2',operation_id:uuid(),expected_version:0,patch:{form:{mode:'只读'}}});
  const listing=await center({module:'settings',limit:1});
  assert.equal(listing.drafts.length,1);
  assert.equal(listing.drafts[0].id,second.id);
  const next=await center({module:'settings',before:listing.drafts[0].updated_at,before_id:listing.drafts[0].id});
  assert.equal(next.drafts[0].id,first.id);
  assert(!('data' in next.drafts[0]) && !('files' in next.drafts[0]) && !('conflicts' in next.drafts[0]));
  assert(!JSON.stringify(next).includes('测试私有内容'));
  const clash=await rpc('save',{operation_id:uuid(),expected_version:0,patch:{form:{reason:'测试另一份'}}});
  assert.equal(clash.draft.conflicts.length,1);
  assert.equal((await center({module:'settings',conflicts:true})).drafts[0].id,first.id);
  assert.equal((await center({owner_id:other})).error,'DRAFT_FORBIDDEN');
  await sql("select set_config('request.headers',$1,false)",[JSON.stringify({'x-colliers-impersonate-user':other})]);
  assert.equal((await center()).error,'DRAFT_FORBIDDEN');
  await sql("select set_config('request.headers','{}',false)");
  await as(owner);
  assert.equal((await center()).error,'DRAFT_FORBIDDEN');
  assert.deepEqual(await center({owner_id:owner,module:'settings'}),{drafts:[]});
  await assert.rejects(sql('select private.workspace_safety()'),{code:'42501'});
  await assert.rejects(sql('select * from private.workspace_sync_minutes'),{code:'42501'});
  await assert.rejects(sql("select * from public.lock_quarter_with_reason(2026,4,'测试')"),{code:'42501'});
  await as(admin);
  assert.equal((await rpc('save',{operation_id:op,expected_version:0,patch:{form:{reason:'修改'}}})).error,'DRAFT_OPERATION_MISMATCH');
  const file=await rpc('file_prepare',{operation_id:uuid(),name:'p2.png',size:170,media_type:'image/png'});
  assert.equal((await rpc('file_complete',{operation_id:uuid(),file_id:file.file_id})).error,'DRAFT_UPLOAD_INCOMPLETE');
  assert.equal((await rpc('submission_status',{operation_id:uuid()})).submitted,false);
  const pendingFile=await rpc('file_prepare',{draft_id:'flags:p2',operation_id:uuid(),name:'pending.png',size:270,media_type:'image/png'});
  await as(null,'postgres');
  await sql("update private.workspace_draft_files set created_at=now()-interval '2 hours' where id in ($1,$2)",[file.file_id,pendingFile.file_id]);
  const privateFields={form:{clientPhone:'private',customerEmail:'private',手机号:'private',email:'private',
    nested:[{ visitorEmail:'private',姓名编号:15,confirmExecution:true }]}};
  assert.deepEqual((await one('select private.workspace_clean($1::jsonb,0,true) as value',[privateFields])).value,
    {form:{nested:[{姓名编号:15}]}});
  await sql("update private.workspace_sync_issues set first_seen=now()-interval '2 hours' where draft_pk=$1 and kind='sync'",[first.id]);
  await as(admin);
  const metrics=await health();
  assert.equal(metrics.save_attempts,before.save_attempts+4);
  assert.equal(metrics.save_successes,before.save_successes+3);
  assert.equal(metrics.stale_sync,before.stale_sync+1);
  assert.equal(metrics.failed_files,before.failed_files+1);
  assert.equal(metrics.pending_files,before.pending_files+1);
  assert.equal(metrics.open_conflicts,before.open_conflicts+1);
  assert.equal(metrics.pending_submissions,before.pending_submissions+1);
  assert(metrics.save_mean_ms>=0);
  assert(Object.values(metrics).every(n=>n===null || typeof n==='number'));
  const single={draft_id:'flags:p2'};
  let version=second.version;
  await as(null,'postgres');
  const countAudit=async ()=>await one(`select (select count(*)::int from private.audit_outbox) outbox,
    (select count(*)::int from public.audit_logs) main`);
  const initialCount=await countAudit();
  await as(admin);
  for(let i=0;i<100;i++) {
    const saved=await rpc('save',{...single,expected_version:version,operation_id:uuid(),patch:{form:{index:i}}});
    assert.equal(saved.version,version+1); version=saved.version;
  }
  await as(null,'postgres');
  assert.deepEqual(await countAudit(),initialCount);
  await as(admin);
  // Deliberately choose a non-periodic version. Restoring a stale initial snapshot would lose 100 edits.
  const cleared=await rpc('save',{...single,operation_id:uuid(),expected_version:version,patch:{form:{mode:''}}});
  assert.equal(cleared.draft.data.form.mode,'');
  const recovered=await rpc('restore',{...single,operation_id:uuid(),expected_version:cleared.version,version});
  assert.deepEqual(recovered.draft.data.form,{mode:'只读',index:99});
  const slot=await rpc('save',{...single,operation_id:uuid(),expected_version:recovered.version,patch:{form:{slots:['甲','乙']}}});
  const blank=await rpc('save',{...single,operation_id:uuid(),expected_version:slot.version,patch:{form:{slots:['','乙']}}});
  const snapshot=await rpc('versions',{...single,version:slot.version});
  assert.equal(snapshot.versions[0].reason,'before_clear');
  assert.deepEqual(snapshot.versions[0].data.form.slots,['甲','乙']);
  assert.equal((await rpc('submission_status',{...single,operation_id:uuid()})).submitted,false);
  assert.equal((await health()).pending_submissions,metrics.pending_submissions+1);
  const archived=await rpc('archive',{...single,operation_id:uuid(),expected_version:blank.version,discard:true});
  assert.equal((await health()).pending_files,before.pending_files);
  assert.equal((await health()).pending_submissions,metrics.pending_submissions);
  assert.equal((await center({module:'settings',status:'discarded'})).drafts[0].id,second.id);
  const restored=await rpc('restore',{...single,operation_id:uuid(),expected_version:archived.version,version:blank.version});
  assert.deepEqual(restored.draft.data.form,blank.draft.data.form);
  assert.equal((await health()).restore_successes,metrics.restore_successes+2);
  assert.equal((await health()).pending_files,before.pending_files);
  assert.equal((await health()).pending_submissions,metrics.pending_submissions);
  assert.equal((await rpc('submission_status',{...single,operation_id:uuid()})).submitted,false);
  const closed=await rpc('archive',{...single,operation_id:uuid(),expected_version:restored.version});
  const nextCycle={...single,operation_id:uuid(),expected_version:closed.version,patch:{form:{mode:'第二次'}}};
  assert.equal((await rpc('restart',nextCycle)).draft.data.form.mode,'第二次');
  assert.equal((await health()).pending_submissions,metrics.pending_submissions);
  assert.equal((await health()).pending_files,before.pending_files);
  assert.equal((await rpc('submission_status',{...single,operation_id:uuid()})).submitted,false);
  assert.equal((await rpc('restart',nextCycle)).replayed,true);
  assert.equal((await health()).pending_submissions,metrics.pending_submissions+1);
  await as(null,'postgres');
  await sql('insert into public.building_metrics(id,record_year,record_quarter) values(4567,2026,4)');
  await as(admin);
  assert.equal((await one("select * from public.lock_quarter_with_reason(2026,4,'季度核验')")).locked_count,'1');
  await assert.rejects(sql("select public.unlock_row_with_reason(4567,'密码:示例')"),{code:'22023'});
  await as(null,'postgres');
  assert.equal((await one('select is_locked from public.building_metrics where id=4567')).is_locked,true);
  await as(admin);
  await sql("select public.unlock_row_with_reason(4567,'单行核验')");
  assert.equal((await one("select * from public.unlock_quarter_with_reason(2026,4,'季度订正')")).unlocked_count,'1');
  await as(null,'postgres');
  assert.equal((await one("select count(*)::int n from private.audit_outbox where payload->'details'->>'reason' in ('季度核验','单行核验','季度订正')")).n,3);
  console.log('PASS: P2 role isolation, metadata-only paging, conflicts, private health counts, 100 quiet saves, clear/discard/restore, atomic lock reasons');
}

async function testAudit() {
  const request = uuid(), building = uuid(), future = uuid(), family = uuid();
  await sql('alter table public.buildings disable trigger capture_event');
  await sql("insert into public.buildings values($1,'示例楼宇')",[building]);
  await sql('alter table public.buildings enable trigger capture_event');
  await sql("insert into public.future_supplies values($1,'未来项目')",[future]);
  await as(owner);
  await assert.rejects(sql('select public.audit_drain_outbox(1)'), { code: '42501' });
  await sql('begin');
  await sql("select set_config('app.audit_actor_name','伪造显示名',true),set_config('app.audit_suppress_row_trigger','on',true)");
  await sql('insert into public.quarterly_submissions select gen_random_uuid(),$1,2026,4,i from generate_series(1,6) i',[building]);
  await sql('insert into public.future_supply_submissions values(gen_random_uuid(),$1,2026,4,7)',[future]);
  await sql("insert into public.quarterly_submission_provenance select auth.uid(),$1,'regular',building_id,id from public.quarterly_submissions",[request]);
  await sql("insert into public.quarterly_submission_provenance select auth.uid(),$1,'future',future_supply_id,id from public.future_supply_submissions",[request]);
  await sql('commit');
  await as(null,'postgres');
  assert.equal((await one("select count(*)::int n from public.audit_logs where action_type='QUARTERLY_RECORD_INSERT'")).n,0);
  assert.equal((await one("select count(*)::int n from private.audit_outbox where actor_snapshot->>'name'='编辑甲'")).n,7);
  await sql("update public.user_roles set chinese_name='编辑改名' where user_id=$1",[owner]);
  await sql("update public.future_supplies set name='新名称'");
  assert.equal(await drain(),7);
  assert.equal(await drain(),0);
  const rows = await sql("select * from public.audit_logs where batch_id=$1",[request]);
  assert.equal(rows.length,7);
  for (const row of rows) {
    assert.equal(row.actor_name,'编辑甲');
    assert.equal(row.user_id,owner);
    assert.equal(row.actor_kind,'user');
    assert.equal(row.audit_tier,'A');
    assert.equal(row.audit_source,'web_submission');
    assert.equal(row.operation_id,request);
    assert.equal(row.evidence,'server_authoritative');
    assert.equal(row.module,'update');
    assert.equal(row.quarter,'2026 Q4');
    assert.equal(row.target_id,row.details.record_id);
    assert.equal(row.object_name,row.object_id===building ? '示例楼宇' : '未来项目');
  }
  assert.equal(rows.filter(row => row.object_id===future && row.object_type==='future_supply').length,1);
  const record = uuid();
  await as(admin,'postgres');
  await sql('begin');
  await sql('insert into public.quarterly_submissions values($1,$2,2026,4,900)',[record,building]);
  await sql("insert into public.audit_logs(user_id,action_type,request_source,target_table,target_id,target_name,details,new_values) values($1,'ADMIN_QUARTERLY_OVERRIDE','server_rpc','quarterly_submissions',$2,'示例楼宇',$3,$4)",
    [admin,building,{year:2026,quarter:4,submitter_id:owner,actual_operator_id:admin,actual_operator_name:'管理甲'}, {id:record,asking_rent:900}]);
  await sql('commit');
  assert.equal(await drain(),0);
  const overrides = await sql("select * from public.audit_logs where details->>'record_id'=$1",[record]);
  assert.equal(overrides.length,1);
  assert.equal(overrides[0].on_behalf_of,owner);
  assert.equal(overrides[0].object_id,building);
  assert.equal(overrides[0].audit_source,'admin_override');
  assert.equal(overrides[0].quarter,'2026 Q4');
  await as(absent);
  await sql("insert into public.lease_transactions values(gen_random_uuid(),$1,2026,2,'租户','测试大厦')",[family]);
  assert.equal(await drain(),1);
  const lease = await one("select * from public.audit_logs where object_id=$1",[family]);
  assert.equal(lease.actor_name,'目录外用户');
  assert.equal(lease.quarter,'2026 Q2');
  assert.equal(lease.object_name,'租户 · 测试大厦');
  const transfer=uuid();
  await as(admin,'postgres');
  await sql('begin');
  await sql("insert into public.audit_logs(user_id,action_type,request_source,target_table,target_id,details,new_values) select $1,'LEASE_TRANSACTION_UPDATE','database_trigger','lease_transactions',id::text,'{}',to_jsonb(t) from public.lease_transactions t where family_id=$2",[admin,family]);
  await sql("insert into public.audit_logs(user_id,action_type,request_source,target_table,target_id,details) values($1,'TRANSFER_SUBMISSION','server_rpc','lease_transactions',$2,$3)",
    [admin,lease.target_id,{request_id:transfer,record_id:lease.target_id}]);
  await sql('commit');
  const transferRows=await sql("select * from public.audit_logs where object_id=$1 and user_id=$2",[family,admin]);
  assert.equal(transferRows.length,2);
  assert.equal(new Set(transferRows.map(row=>row.batch_id)).size,1);
  assert(transferRows.every(row=>row.quarter==='2026 Q2' && row.details.record_id===lease.target_id));
  assert.equal(transferRows.find(row=>row.action_type==='TRANSFER_SUBMISSION').operation_id,transfer);
  const restricted='sk-'+'x'.repeat(18);
  const sanitized=await one("insert into public.audit_logs(user_id,action_type,request_source,target_name,error_message,details) values($1,'DATA_UPDATE','server_rpc',$2,$2,$3) returning *",
    [admin,restricted,{meta:{[restricted]:1,draftContent:'no copy',label:'ok'}}]);
  assert.equal(sanitized.target_name,'[REDACTED]');
  assert.equal(sanitized.error_message,'[REDACTED]');
  assert.deepEqual(sanitized.details.meta,{label:'ok'});
  const snapshot=uuid();
  const report=await one(`insert into public.audit_logs(user_id,action_type,request_source,target_table,details)
      values($1,'QUARTERLY_RESEARCH_DRAFT_CHANGE','server','quarterly_research_drafts',$2) returning details`,
    [admin,{operation:'UPDATE',quarter_key:'2026Q4',source_snapshot_before:'discard',source_snapshot_after:snapshot,
      updated_at:'2026-11-02T03:04:05Z',editorial_changed:true,cover_changed:false,data_changed:'discard',
      commentary_markdown:'discard',cover_storage_path:'discard',snapshot_payload:{copy:'discard'}}]);
  assert.equal(report.details.operation,'UPDATE');
  assert.equal(report.details.quarter_key,'2026Q4');
  assert.equal(report.details.source_snapshot_after,snapshot);
  assert.equal(report.details.editorial_changed,true);
  assert.equal(report.details.cover_changed,false);
  assert.equal(Date.parse(report.details.updated_at),Date.parse('2026-11-02T03:04:05Z'));
  assert(!JSON.stringify(report).includes('discard'));
  await as(null,'postgres');
  await sql("begin;set local app.audit_actor_id='tool:local';set local app.audit_actor_name='导入助手';set local app.audit_actor_kind='tool';set local app.audit_source='bulk_import';set local app.audit_batch_id='import:01';update public.buildings set name='导入名称';commit");
  await sql("begin;set local app.audit_suppress_row_trigger='on';update public.buildings set name='授权业务处理';commit");
  assert.equal(await drain(),1);
  const tool = await one("select * from public.audit_logs where batch_id='import:01'");
  assert.equal(tool.object_name,'导入名称');
  assert.equal(tool.actor_kind,'tool');
  assert.equal(tool.actor_name,'导入助手');
  assert.equal(tool.audit_source,'bulk_import');
  await as(owner);
  const input = { b: { version: '[null,null,null,null,null,null,null]',patch: {qQuote:'100'} } };
  await sql('select public.save_quarterly_backfill_drafts_v1(2026,1,false,$1,0,$2)',[owner,input]);
  assert.equal(await drain(),0);
  assert.equal((await one("select count(*)::int n from public.audit_logs where action_type='QUARTERLY_BACKFILL_DRAFT'")).n,0);
  await as(null,'service_role');
  const event=uuid();
  for (let i=0;i<2;i++) await sql("insert into public.audit_logs(user_id,action_type,event_id,request_source,details) values ($1,'PPT_STUDIO_EXPORT',$2,'server',$3)",[owner,event,{_delivery:'audit_outbox',outcome:'success'}]);
  assert.equal(await drain(),1);
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id=$1",[event])).n,1);
  console.log('PASS: seven-event batch, immutable names, trusted context, admin deduplication, object keys, exports and quiet backfill');
}

async function testDrafts() {
  const scope = { owner_id:owner, organization_id:'colliers-china', module:'update', draft_id:'quarter:demo' };
  const rpc = async (action, input={}) => (await one('select public.draft_'+action+'($1) result',[{...scope,...input}])).result;
  const save = (patch,expected_version,operation_id=uuid()) => rpc('save',{operation_id,expected_version,patch});
  await as(owner);
  await assert.rejects(sql('select * from private.workspace_drafts'), {code:'42501'});
  await assert.rejects(sql('select public.draft_record_submission($1,$2,$3,1,$4)',[owner,uuid(),uuid(),uuid()]), {code:'42501'});
  await assert.rejects(sql('select public.admin_audit_health()'),{code:'42501'});
  assert.deepEqual(await rpc('get'), {draft:null});
  assert.equal((await rpc('get',{module:'admin'})).error,'DRAFT_FORBIDDEN');
  assert.equal((await rpc('get',{organization_id:'g'})).error,'DRAFT_FORBIDDEN');
  assert.equal((await rpc('get',{owner_id:admin})).error,'DRAFT_FORBIDDEN');
  const createOp=uuid();
  const first={ rooms:{a:1,b:2},display:'独立草稿内容',consents:[{password:'example',sharePassword:'example',
    apiKey:'example',smsCode:'example',token:'example',finalConsent:true,visible:true}] };
  const init=await save(first,0,createOp);
  assert.equal(init.version,1);
  assert.equal(init.operation_id,createOp);
  assert.deepEqual(init.draft.data.consents,[{visible:true}]);
  const duplicate=await save(first,0,createOp);
  assert.equal(duplicate.replayed,true);
  assert.equal(duplicate.version,1);
  assert.equal((await save({x:1},0,createOp)).error,'DRAFT_OPERATION_MISMATCH');
  const changed=await save({rooms:{a:11}},1);
  assert.equal(changed.version,2);
  assert.equal(changed.previous_version,1);
  const sameTitle=await save({rooms:{a:11}},1);
  assert.equal(sameTitle.previous_version,2);
  assert.equal(sameTitle.version,2);
  const disjoint=await save({rooms:{b:22}},1);
  assert.deepEqual(disjoint.draft.data.rooms,{a:11,b:22});
  assert.deepEqual(disjoint.draft.conflicts,[]);
  const conflictOp=uuid();
  const clash=await save({rooms:{a:91,c:33}},1,conflictOp);
  assert.equal(clash.version,4);
  assert.deepEqual(clash.draft.data.rooms,{a:11,b:22,c:33});
  assert.equal(clash.draft.conflicts.length,1);
  const conflict=clash.draft.conflicts[0];
  assert.deepEqual(conflict.path,['rooms','a']);
  assert.equal(conflict.cloud_value,11);
  assert.equal(conflict.local_value,91);
  const replay=await save({rooms:{a:91,c:33}},1,conflictOp);
  assert.equal(replay.draft.conflicts.length,1);
  assert.equal(replay.version,4);
  const resolved=await rpc('resolve_conflict',{expected_version:4,operation_id:uuid(),conflict_id:conflict.id,resolution:'local'});
  assert.equal(resolved.version,5);
  assert.equal(resolved.draft.data.rooms.a,91);
  assert.equal(resolved.draft.conflicts.length,0);
  assert.equal((await rpc('versions',{version:1})).versions[0].data.rooms.a,1);
  const list=await rpc('list');
  assert.equal(list.drafts.length,1);
  assert.equal(list.drafts[0].data,undefined);
  const archived=await rpc('archive',{expected_version:5,operation_id:uuid(),discard:true});
  assert.equal(archived.status,'discarded');
  assert.equal((await rpc('versions',{version:5})).versions[0].data.rooms.a,91);
  assert.equal((await save({x:9},6)).error,'DRAFT_ARCHIVED');
  const restored=await rpc('restore',{version:1,expected_version:6,operation_id:uuid()});
  assert.equal(restored.status,'active');
  assert.equal(restored.version,7);
  assert.equal(restored.draft.data.rooms.a,1);
  const stale=await save({extra:42},5);
  assert.equal(stale.draft.conflicts.length,1);
  assert.equal(stale.draft.conflicts[0].cloud_present,false);
  await rpc('resolve_conflict',{expected_version:8,operation_id:uuid(),conflict_id:stale.draft.conflicts[0].id,resolution:'cloud'});
  const grant=await rpc('authorize_restore',{expected_version:9,version:5,operation_id:uuid(),admin_id:admin});
  assert.equal(grant.admin_id,admin);
  await as(admin);
  assert.equal((await rpc('get')).error,'DRAFT_FORBIDDEN');
  assert.equal((await rpc('restore',{version:5,expected_version:9,operation_id:uuid()})).error,'DRAFT_FORBIDDEN');
  assert.equal((await rpc('restore',{version:1,expected_version:9,operation_id:uuid(),grant_id:grant.grant_id})).error,'DRAFT_FORBIDDEN');
  const adminOp=uuid();
  const asAdmin={version:5,expected_version:9,operation_id:adminOp,grant_id:grant.grant_id};
  const adminRestore=await rpc('restore',asAdmin);
  assert.equal(adminRestore.version,10);
  assert.equal(adminRestore.draft,undefined);
  assert.equal((await rpc('restore',asAdmin)).replayed,true);
  assert.equal((await rpc('restore',{...asAdmin,operation_id:uuid()})).error,'DRAFT_FORBIDDEN');
  await as(viewer);
  for(const feature of ['feedback','pitch-trial']) {
    const reader={module:feature,owner_id:viewer,draft_id:'reader:demo',expected_version:0,operation_id:uuid(),
      patch:{form:{value:'personal',confirmDelete:true,publishChecked:true,finalApproval:true}}};
    const own=await rpc('save', reader);
    assert.deepEqual(own.draft.data.form,{value:'personal'});
    assert.equal((await rpc('get',{module:feature,owner_id:owner})).error,'DRAFT_FORBIDDEN');
    await sql("select set_config('request.headers',$1,false)",[JSON.stringify({'x-colliers-impersonate-user':owner})]);
    assert.equal((await rpc('get',{module:feature,owner_id:viewer})).error,'DRAFT_FORBIDDEN');
    await sql("select set_config('request.headers','{}',false)");
  }
  assert.equal((await rpc('get',{module:'pitch',owner_id:viewer})).error,'DRAFT_FORBIDDEN');
  assert.equal((await rpc('save',{owner_id:viewer,patch:{a:1},operation_id:uuid(),expected_version:0})).error,'DRAFT_FORBIDDEN');
  await as(other);
  assert.equal((await rpc('get')).error,'DRAFT_FORBIDDEN');
  assert.deepEqual(await rpc('get',{owner_id:other}),{draft:null});
  await as(owner);
  const items=['draft-3','draft-2'].map((draft_id,i)=>({...scope,draft_id,operation_id:uuid(),expected_version:0,patch:{i}}));
  const batch=await rpc('save_batch',{items});
  assert.deepEqual(batch.results.map(row=>row.draft.data.i),[0,1]);
  assert((await rpc('save_batch',{items})).results.every(row=>row.replayed));
  assert.equal((await rpc('save_batch',{items:[{...items[0],draft_id:'new',operation_id:uuid()},{...items[1],owner_id:other}]})).error,'DRAFT_FORBIDDEN');
  assert.equal((await rpc('get',{draft_id:'new'})).draft,null);
  const prepare={operation_id:uuid(),name:'示例.pdf',size:128,media_type:'application/pdf'};
  const file=await rpc('file_prepare',prepare);
  await as(null,'postgres');
  await sql("update private.workspace_draft_files set created_at=now()-interval '2 days' where id=$1",[file.file_id]);
  await as(owner);
  const allowed=async()=> (await one('select private.workspace_file_allowed($1,true) ok',[file.object_path])).ok;
  assert.equal(await allowed(),false);
  assert.equal((await rpc('file_prepare',{...prepare,size:127})).error,'DRAFT_OPERATION_MISMATCH');
  assert.equal(await allowed(),false);
  assert.equal((await rpc('file_prepare',prepare)).file_id,file.file_id);
  assert.equal(await allowed(),true);
  assert.equal(file.bucket,'workspace-drafts');
  const complete={file_id:file.file_id,operation_id:uuid()};
  assert.equal((await rpc('file_complete',complete)).error,'DRAFT_UPLOAD_INCOMPLETE');
  const upload="insert into storage.objects values('workspace-drafts',$1,$2,$3)";
  await as(other);
  await assert.rejects(sql(upload,[file.object_path,other,{size:128,mimetype:'application/pdf'}]),{code:'42501'});
  await as(owner);
  await assert.rejects(sql(upload,[file.object_path,other,{size:128,mimetype:'application/pdf'}]),{code:'42501'});
  await sql(upload,[file.object_path,owner,{size:128,mimetype:'application/pdf'}]);
  assert.equal((await sql('select * from storage.objects')).length,0);
  assert.equal((await rpc('file_complete',complete)).file_id,file.file_id);
  assert.equal((await rpc('file_prepare',prepare)).file_id,file.file_id);
  assert.equal(await allowed(),false);
  console.log('PASS: expired upload renewal preserves the slot and never reopens completed files');
  assert.equal((await sql('select * from storage.objects')).length,1);
  assert.equal((await rpc('get')).draft.files.length,1);
  assert.equal((await db.query("update storage.objects set name='changed' where bucket_id='workspace-drafts'")).rowCount,0);
  assert.equal((await db.query("delete from storage.objects where bucket_id='workspace-drafts'")).rowCount,0);
  await as(other);
  assert.equal((await sql('select * from storage.objects')).length,0);
  const sent=uuid(), receipt=uuid();
  await as(owner);
  assert.equal((await rpc('submission_status',{operation_id:sent})).submitted,false);
  await as(null,'service_role');
  await sql('select public.draft_record_submission($1,$2,$3,10,$4)',[owner,init.id,sent,receipt]);
  await as(owner);
  assert.equal((await rpc('submission_status',{operation_id:sent})).receipt.submission_id,receipt);
  assert.equal((await rpc('get')).draft.status,'submitted');
  await as(null,'postgres');
  await sql('delete from private.workspace_drafts where false');
  await assert.rejects(sql('delete from private.workspace_drafts where id=$1',[init.id]), {code:'42501'});
  await assert.rejects(sql('truncate private.workspace_drafts cascade'), {code:'42501'});
  assert.equal((await one('select status from private.workspace_drafts where id=$1',[init.id])).status,'submitted');
  const auditCount=await drain();
  assert(auditCount>=10);
  const events=await sql("select * from public.audit_logs where left(action_type,6)='DRAFT_'");
  assert.equal(events.filter(row=>row.action_type==='DRAFT_ADMIN_RESTORE'&&row.audit_tier==='A'&&row.on_behalf_of===owner).length,1);
  assert(!JSON.stringify(events).includes('独立草稿内容'));
  assert(!JSON.stringify(events).includes('示例.pdf'));
  assert(!events.some(e=>e.action_type==='DRAFT_AUTOSAVE'));
  await as(admin);
  const { result }=await one('select public.admin_audit_health() result');
  assert.equal(result.drafts.admin_restores_24h,1);
  assert(result.drafts.denied_24h>=3);
  assert(result.drafts.failures_24h>=1);
  assert.equal(result.outbox.pending,0);
  console.log('PASS: owner and module RLS, receipts, versions, nested conflicts, one-use authorized restore, uploads and health');
}

async function testParallelSaves() {
  await as(owner);
  const otherConnection = await connect(name);
  const scope = { owner_id:owner, organization_id:'colliers-china', module:'update', draft_id:'concurrent' };
  const save = async (client,patch,expected,op=uuid()) => (await client.query('select public.draft_save($1) result',
    [{...scope,operation_id:op,expected_version:expected,patch}])).rows[0].result;
  try {
    await otherConnection.query("select set_config('test.actor',$1,false)",[owner]);
    await otherConnection.query('set role authenticated');
    const op=uuid();
    const duplicate = await Promise.all([db,otherConnection].map(conn=>save(conn,{title:'测试'},0,op)));
    assert.equal(duplicate.filter(row=>row.replayed).length,1);
    assert(duplicate.every(row=>row.version===1));
    const concurrent = await Promise.all([save(db,{rent:110},1),save(otherConnection,{area:30},1)]);
    assert.deepEqual(concurrent.map(row=>row.version).sort(),[2,3]);
    const merged=concurrent.find(row=>row.version===3).draft;
    assert.deepEqual(merged.data,{title:'测试',rent:110,area:30});
    assert.equal(merged.conflict_count,0);
    const same = await Promise.all([save(db,{rent:120},3),save(otherConnection,{rent:140},3)]);
    const current=same.find(row=>row.version===5).draft;
    assert.equal(current.conflict_count,1);
    assert.deepEqual([current.data.rent,current.conflicts[0].local_value].sort(),[120,140]);
    assert.equal(current.conflicts[0].cloud_value,current.data.rent);
    const last=await save(db,{other:1},5);
    assert.equal(last.draft.data.other,1);
    assert.equal(last.draft.conflict_count,1);
    assert.equal((await drain()),2);
    console.log('PASS: concurrent same-operation replay, disjoint merge and same-field conflict on independent connections');
  } finally { await otherConnection.end(); }
}

async function testDeferredDelivery() {
  await as(null,'postgres');
  // A transient constraint failure on one record must not starve adjacent or later records.
  await sql("create function private.fixture_hiccup() returns trigger language plpgsql as $$ begin if new.event_id='retry-a' and current_setting('test.hiccup',true)='on' then raise exception 'test unavailable'; end if; if new.event_id='skip-once' and current_setting('test.suppress',true)='on' then return null; end if; return new; end $$");
  await sql('create trigger test_hiccup before insert on public.audit_logs for each row execute function private.fixture_hiccup()');
  await sql("set test.hiccup='on'");
  const push=async id=>sql("insert into private.audit_outbox(event_id,actor_id,payload) values($1,$2,$3)",
    [id,owner,{action_type:'DATA_UPDATE',request_source:'database_trigger',details:{outcome:'success'}}]);
  const step=async()=> (await one('select public.audit_drain_outbox(250) count')).count;
  await push('retry-a');
  await push('retry-b');
  assert.equal(await step(),1);
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id='retry-b'")).n,1);
  assert.equal((await one("select attempts from private.audit_outbox where event_id='retry-a'")).attempts,1);
  await sql("update private.audit_outbox set available_at=now() where event_id='retry-a'");
  await push('later');
  assert.equal(await step(),1);
  assert.equal((await one("select attempts from private.audit_outbox where event_id='retry-a'")).attempts,2);
  assert.equal(await step(),0);
  await sql("set test.hiccup='off'");
  await sql("update private.audit_outbox set available_at=now() where event_id='retry-a'");
  assert.equal(await step(),1);
  assert.equal(await drain(),0);
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id in ('retry-a','retry-b','later')")).n,3);
  // No exception does not prove delivery. Withhold just one audit row,
  // then replay an already committed neighbour alongside the original.
  await sql("set test.suppress='on'");
  await push('skip-once');
  await push('keep-once');
  assert.equal(await step(),1);
  assert.deepEqual(await one("select processed_at is null pending,attempts from private.audit_outbox where event_id='skip-once'"),
    {pending:true,attempts:1});
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id='keep-once'")).n,1);
  await sql("set test.suppress='off'");
  await sql("update private.audit_outbox set available_at=now(),processed_at=null where event_id in ('skip-once','keep-once')");
  assert.equal(await step(),2);
  assert.equal(await step(),0);
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id in ('skip-once','keep-once')")).n,2);
  await sql(`create function private.fixture_skip_marker() returns trigger language plpgsql as $$
    begin
      if new.event_id='skip-marker' and new.processed_at is not null and current_setting('test.skip_marker',true)='on'
        then return old; end if;
      return new;
    end $$;
    create trigger test_skip_marker before update on private.audit_outbox
      for each row execute function private.fixture_skip_marker();
    set test.skip_marker='on'`);
  await push('skip-marker');
  await push('keep-marker');
  assert.equal(await step(),1);
  assert.deepEqual(await one("select processed_at is null pending, attempts from private.audit_outbox where event_id='skip-marker'"),
    {pending:true,attempts:1});
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id='skip-marker'")).n,0);
  await sql("set test.skip_marker='off';update private.audit_outbox set available_at=now() where event_id='skip-marker'");
  assert.equal(await step(),1);
  assert.equal(await step(),0);
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id in ('skip-marker','keep-marker')")).n,2);
  console.log('PASS: ignored delivery status updates cannot report success or starve the next row');
  console.log('PASS: failed group isolated, due retry and later traffic handled together, each delivered once');
  console.log('PASS: missing audit delivery receipt stays pending, successful neighbours and replay are idempotent');
}

async function testOutboxCapacity() {
  await drain();
  await as(admin);
  await assert.rejects(sql('select public.audit_compact_outbox()'),{code:'42501'});
  await assert.rejects(sql('select private.compact_processed_audit_outbox()'),{code:'42501'});
  await as(null,'postgres');
  await assert.rejects(sql("select private.compact_processed_audit_outbox(interval '-1 day',5)"),{code:'22023'});
  const step=async limit=>(await one('select public.audit_drain_outbox($1) n',[limit])).n;
  const payload={action_type:'DATA_UPDATE',request_source:'database_trigger',details:{outcome:'success'},old_values:{a:1},new_values:{a:2}};
  const push=async id=>sql('insert into private.audit_outbox(event_id,actor_id,payload) values($1,$2,$3) on conflict do nothing',[id,owner,payload]);
  // All retry rows fail the UUID cast. They predate the new event by a day.
  await sql(`insert into private.audit_outbox(event_id,actor_id,payload,occurred_at,available_at,attempts)
    select 'bad-'||i,$1,$2,now()-interval '20 days',now()-interval '1 day',9 from generate_series(1,300) i`,
    [owner,{...payload,auth_session_id:'not-a-uuid'}]);
  await push('new-during-backlog');
  assert.equal(await step(10),1);
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id='new-during-backlog'")).n,1);
  const counts=async()=>one(`select count(*) filter(where dead_lettered_at is not null and attempts=10 and last_error='22P02')::int dead,
    count(*) filter(where dead_lettered_at is null and attempts=9)::int retry
    from private.audit_outbox where event_id like 'bad-%'`);
  assert.deepEqual(await counts(),{dead:2,retry:298});
  await push('single-fresh');
  assert.equal(await step(1),1);
  assert.equal(await step(1),-1);
  assert.deepEqual(await counts(),{dead:3,retry:297});
  await as(admin);
  const health=async()=>(await one('select public.admin_audit_health() h')).h;
  const h=await health();
  assert.equal(h.outbox.dead_letter_count,3);
  assert.equal(h.outbox.pending,297);
  assert.equal(h.outbox.retrying,297);
  assert(h.outbox.oldest_pending_age_seconds>=20*86400);
  await as(null,'postgres');
  const sizes=await one("select pg_total_relation_size('public.audit_logs') main,pg_total_relation_size('private.audit_outbox') outbox");
  assert.equal(h.storage_bytes,Number(sizes.main));
  assert.equal(h.outbox_storage_bytes,Number(sizes.outbox));
  await sql("update private.audit_outbox set processed_at=now()-interval '15 days' where event_id in ('new-during-backlog','single-fresh')");
  await push('untouched-pending');
  await sql("update private.audit_outbox set occurred_at=now()-interval '30 days' where event_id='untouched-pending'");
  const active=()=>sql("select * from private.audit_outbox where processed_at is null order by event_id");
  const before=await active();
  assert.equal((await one("select private.compact_processed_audit_outbox(interval '14 days',1) n")).n,1);
  await as(null,'service_role');
  const compact=async()=>(await one('select public.audit_compact_outbox() n')).n;
  assert.equal(await compact(),1);
  assert.equal(await compact(),0);
  await as(null,'postgres');
  assert.deepEqual(await active(),before);
  assert.equal((await one(`select count(*)::int n from private.audit_outbox
    where compacted_at is not null and actor_snapshot is null and payload='{}' and processed_at is not null`)).n,2);
  assert((await one("select payload from private.audit_outbox where event_id='retry-a'")).payload.action_type);
  await push('new-during-backlog');
  assert.equal((await one("select count(*)::int n from private.audit_outbox where event_id='new-during-backlog' and payload='{}'")).n,1);
  assert.equal(await step(500),1);
  for (let round=0;round<11;round++) assert.equal(await step(500),-1);
  assert.equal(await step(500),0);
  assert.deepEqual(await counts(),{dead:300,retry:0});
  assert.equal((await one("select count(*)::int n from public.audit_logs where event_id='new-during-backlog'")).n,1);
  await as(admin);
  const empty=(await health()).outbox;
  assert.equal(empty.dead_letter_count,300);
  assert.equal(empty.pending,0);
  assert.equal(empty.oldest_pending_age_seconds,null);
  await as(null,'postgres');
  await sql('begin');
  try {
    await push('future-clock');
    await sql("update private.audit_outbox set occurred_at=now()+interval '1 second' where event_id='future-clock'");
    assert.equal((await one('select private.audit_outbox_health() h')).h.oldest_pending_age_seconds,0);
  } finally { await sql('rollback'); }
  console.log('PASS: 300 failing retries, fresh delivery in same call, 10-attempt dead letters, pending age and indexed relation sizes');
  console.log('PASS: 14-day compaction, fixed worker privileges, batch bound, idempotency and 301 active/dead rows unchanged');
}

async function testP0Submission() {
  await as(null, 'postgres');
  // Force a count failure after an insert. testBoundOverride then installs the
  // actual business writer for a full transaction on the same local fixture.
  await sql(`create table private.fixture_overrides(id text primary key);
    alter table public.buildings add column owner text, add column property_management text, add column notes text;
    alter table public.future_supplies add column owner text, add column property_management text, add column notes text;
    create table private.quarterly_override_requests(actor_id uuid,request_id text primary key, body jsonb, receipt jsonb);
    create function private.require_assignment_admin_v1() returns void language plpgsql as $$
    begin if private.is_admin() is not true then raise insufficient_privilege; end if; end $$;
    create sequence private.fixture_reply;
    create function public.submit_quarterly_admin_override_v1(p_request_id text,p_year int,p_quarter int,
      p_tab text,p_regular_rows jsonb,p_future_rows jsonb,p_reason text default null)
    returns jsonb language plpgsql as $$
    declare result jsonb; payload jsonb:=jsonb_build_array($2,$3,$4,$5,$6,$7);
    begin
      insert into private.fixture_overrides values($1) on conflict do nothing;
      if exists(select from private.quarterly_override_requests where request_id=$1 and body<>payload)
        then raise invalid_parameter_value; end if;
      select receipt into result from private.quarterly_override_requests where actor_id=auth.uid() and request_id=$1;
      if found then return result; end if;
      result:=jsonb_build_object('submitted_at',now(),'regular_count',case when nextval('private.fixture_reply')=1 then 0 else jsonb_array_length($5) end,'future_count',jsonb_array_length($6));
      insert into private.quarterly_override_requests values(auth.uid(),$1,payload,result);
      return result;
    end $$`);
  const scope={owner_id:admin, organization_id:'colliers-china',module:'admin',draft_id:'override:2026:Q4:all:scope'};
  const rpc=async (name,input={})=>(await one('select public.draft_'+name+'($1) result',[{...scope,...input}])).result;
  await as(admin);
  const id=uuid();
  const body=JSON.stringify({p_year:2026,p_quarter:4,p_tab:'GradeA',p_regular_rows:[{}],p_future_rows:[],p_reason:'ok'});
  const created=await rpc('save',{operation_id:uuid(),expected_version:0,patch:{form:{request:{id,tab:'GradeA',body},reason:'测试'}}});
  const intent={draft_pk:created.id,operation_id:id,version:1};
  const send=(reason,version=1)=>one("select public.submit_quarterly_admin_override_draft_v1($1,2026,4,'GradeA','[{}]','[]',$2,$3) receipt",
    [id,{...intent,version},reason]);
  await assert.rejects(send('changed-reason'),{code:'40001'});
  await assert.rejects(one("select public.submit_quarterly_admin_override_draft_v1($1,2026,4,'GradeA',$2,'[]',$3,'ok')",
    [id,JSON.stringify([{building_id:uuid()}]),intent]),{code:'40001'});
  await assert.rejects(send('ok'),{code:'40001'});
  await as(null,'postgres');
  assert.equal((await one('select count(*)::int n from private.fixture_overrides')).n,0);
  await as(owner);
  await assert.rejects(send('forbidden'),{code:'42501'});
  await as(admin);
  await assert.rejects(send('stale',2),{code:'40001'});
  assert.equal((await rpc('get')).draft.status,'active');
  await send('ok');
  await send('ok');
  assert.equal((await rpc('get')).draft.status,'submitted');
  assert.equal((await rpc('submission_status',{operation_id:id})).receipt.submission_id,id);
  const restart={operation_id:uuid(),expected_version:2,patch:{form:{reason:'第二次'}}};
  assert.equal((await rpc('restart',{...restart,expected_version:1})).error,'DRAFT_VERSION_CHANGED');
  assert.equal((await rpc('restart',{...restart,patch:{form:{reason:'x'.repeat(2*1024*1024)}}})).error,'DRAFT_SIZE_LIMIT');
  assert.equal((await rpc('get')).draft.status,'submitted');
  assert.deepEqual((await rpc('restart',restart)).draft.data,restart.patch);
  assert.equal((await rpc('restart',restart)).replayed,true);
  await send('ok');
  assert.equal((await rpc('get')).draft.status,'active');
  assert.equal((await rpc('get')).draft.version,3);
  assert.equal((await rpc('versions',{version:1})).versions[0].data.form.reason,'测试');
  await drain();
  assert.equal((await one("select count(*)::int n from private.workspace_submission_receipts where operation_id=$1",[id])).n,1);
  assert.equal((await one("select count(*)::int n from public.audit_logs where target_id=$1 and action_type='DRAFT_CREATE' and details->>'operation_id'=$2",
    [created.id,restart.operation_id])).n,1);
  const stock = uuid(), future = uuid();
  await as(null,'postgres');
  await sql("insert into public.buildings(id,name,owner,notes) values($1,'现有楼宇','现业主','历史主档备注')",[stock]);
  await sql("insert into public.future_supplies(id,name,notes) values($1,'未来楼宇','未来主档备注')",[future]);
  await as(admin);
  const prepareMaster=async (before,final,revision) => {
    const op=uuid();
    const input={p_year:2026,p_quarter:4,p_tab:'GradeA',p_reason:'已核对',
      p_regular_rows:[{building_id:stock,owner:'新业主',notes:'独立的季度备注',
        master:{before:{owner:before,notes:'历史主档备注'},notes:'更新后的主档备注'}}],
      p_future_rows:[{future_supply_id:future,master:{before:{notes:'未来主档备注'},notes:'未来已核对'}}]};
    const reply=await rpc('save',{operation_id:uuid(),expected_version:revision,
      patch:{form:{request:{id:op,tab:'GradeA',final,body:JSON.stringify(input)}}}});
    const intent={draft_pk:reply.id,operation_id:op,version:reply.version,final};
    return () => one("select public.submit_quarterly_admin_override_draft_v1($1,2026,4,'GradeA',$2,$3,$4,'已核对')",
      [op,JSON.stringify(input.p_regular_rows),JSON.stringify(input.p_future_rows),intent]);
  };
  const stale=await prepareMaster('过时业主',true,3);
  await assert.rejects(stale(),{code:'40001'});
  await as(null,'postgres');
  assert.equal((await one('select notes from public.buildings where id=$1',[stock])).notes,'历史主档备注');
  await as(admin);
  const intermediate=await prepareMaster('现业主',false,4);
  await intermediate();
  await intermediate();
  assert.equal((await rpc('get')).draft.status,'active');
  await as(null,'postgres');
  assert.equal((await one('select notes from public.buildings where id=$1',[stock])).notes,'更新后的主档备注');
  assert.equal((await one('select notes from public.future_supplies where id=$1',[future])).notes,'未来已核对');
  await drain();
  const metadata=await sql(`select object_id,operation_id,quarter,details from public.audit_logs
    where user_id=$1 and object_id in ($2,$3) and details->'notes_changed'='true'::jsonb`,[admin,stock,future]);
  assert.equal(metadata.length,2);
  assert.deepEqual(new Set(metadata.map(r=>r.object_id)),new Set([stock,future]));
  assert.equal(new Set(metadata.map(r=>r.operation_id)).size,1);
  assert(metadata.every(r=>r.operation_id && r.quarter==='2026 Q4'));
  assert(!JSON.stringify(metadata).includes('主档备注'));
  console.log('PASS: master field versions, separate quarterly and master notes, metadata-only receipts, partial category replay');
  console.log('PASS: P0 draft submission rollback, isolation, replay, snapshot and clean restart');
}

async function testBoundOverride() {
  await as(null,'postgres');
  await sql(await read('./p0-fixture.sql'));
  // The synthetic older column grant above resets the authenticated permissions.
  await sql("grant insert(lease_start_month,is_lease_start_unknown) on public.lease_transactions to authenticated");
  const masterGuard = await read('../../migrations/20261227010200_p0_quarterly_restore_and_enrichment_guards.sql');
  await sql(masterGuard.slice(masterGuard.indexOf('create or replace function private.stamp_quarterly_master_version_v1'),
    masterGuard.indexOf('-- Restores name their source')));
  // Use both live overloads and the same version trigger as the merged baseline.
  for (const [file, signature] of [
    ['20261217202000_sync_quarterly_owner_pm_to_master.sql', 'private.sync_quarterly_owner_pm_to_master_v1'],
    ['20261228002000_quarterly_area_and_restore_guards.sql', 'public.submit_quarterly_admin_override_v1'],
  ]) {
    const source = await read('../../migrations/' + file);
    const start = source.indexOf('create or replace function ' + signature + '(');
    const end = source.indexOf('revoke all on function', start);
    assert(start >= 0 && end > start);
    await sql(source.slice(start, end));
  }
  const stock = uuid(), future = uuid();
  await sql("insert into public.buildings(id,name,owner,notes,leasable_area) values($1,'甲楼','原业主','主档原注',1200)", [stock]);
  await sql("insert into public.future_supplies(id,name,property_management,notes) values($1,'未来甲楼','原物业','旧注')",[future]);
  await sql("insert into public.building_brochure_data(building_id) values($1)", [stock]);
  await sql("insert into public.building_assignments(building_id,user_id) values($1,$2)", [stock,owner]);
  await sql("insert into public.future_supply_assignments(future_supply_id,user_id,record_year,record_quarter) values($1,$2,2026,4)", [future,owner]);
  const masterSnapshot = async () => one(`select
    (select jsonb_build_object('owner',owner,'property_management',property_management,'master_version',master_version,
      'latest_brochure',(select jsonb_build_object('id',id,'property_management',property_management,'master_version',master_version)
        from public.building_brochure_data where building_id=$1)) from public.buildings where id=$1) stock,
    (select jsonb_build_object('owner',owner,'property_management',property_management,'master_version',master_version)
      from public.future_supplies where id=$2) future`, [stock,future]);
  const reviewed = await masterSnapshot();
  const target = {owner_id:admin,organization_id:'colliers-china',module:'admin',draft_id:'import:2026:Q4:'+uuid()};
  const rpc = async (name, values={}) => (await one('select public.draft_'+name+'($1) result',[{...target,...values}])).result;
  const prepare = async (version, area, expectedId) => {
    const id = uuid();
    const body = {p_year:2026,p_quarter:4,p_tab:'GradeA',p_reason:'核对',
      p_regular_rows:[{building_id:stock,expected_id:null,total_area:area,asking_rent:355,owner:'新业主',master_expected:reviewed.stock,
        property_management:'楼宇物业',notes:'季度填报备注',master:{before:{owner:'原业主',property_management:'',notes:'主档原注'},notes:'主档新注'}}],
      p_future_rows:[{future_supply_id:future,expected_id:expectedId,asking_rent:379,property_management:'新物业',master_expected:reviewed.future,
        notes:'未来季度备注',master:{before:{property_management:'原物业',notes:'旧注'},notes:'未来主档备注'}}]};
    const saved = await rpc('save',{operation_id:uuid(),expected_version:version,
      patch:{form:{request:{id,body:JSON.stringify(body),tab:'GradeA',final:true}}}});
    assert.equal(saved.version, version+1);
    const intent = {draft_pk:saved.id,operation_id:id,version:saved.version,final:true};
    return {id, body, run:async () => (await one(
      "select public.submit_quarterly_admin_override_draft_v1($1,2026,4,'GradeA',$2,$3,$4,'核对') receipt",
      [id, JSON.stringify(body.p_regular_rows), JSON.stringify(body.p_future_rows), intent])).receipt};
  };
  await as(admin);
  await assert.rejects((await prepare(0,1100,null)).run(),/quarterly_master_area_changed/);
  // Failure on the second target must also undo the first target and both notes.
  await assert.rejects((await prepare(1,1200,uuid())).run(),/quarterly_override_conflict/);
  assert.equal((await rpc('get')).draft.status,'active');
  await as(null,'postgres');
  assert.deepEqual(await one('select owner,notes from public.buildings where id=$1',[stock]), {owner:'原业主',notes:'主档原注'});
  assert.equal((await one('select count(*)::int n from public.quarterly_submissions where building_id=$1',[stock])).n,0);
  await as(admin);
  const final = await prepare(2,1200,null);
  const bound = (await rpc('get')).draft;
  const peer=await connect(name);
  let receipt;
  try {
    await peer.query(`
      create function private.fault_override_receipt() returns trigger language plpgsql as $$
      begin
        case current_setting('test.override_receipt',true)
          when 'suppress' then return null;
          when 'wrong-body' then new.body:='{}';
          when 'wrong-count' then new.receipt:=new.receipt||'{"regular_count":0}'::jsonb;
          else null;
        end case;
        return new;
      end $$;
      create trigger fault_override_receipt before insert on private.quarterly_override_requests
        for each row execute function private.fault_override_receipt();
    `);
    // An intervening no-op write still changes the authoritative version.
    await peer.query('begin');
    try {
      await peer.query('update public.buildings set notes=notes where id=$1',[stock]);
      const changed = (await peer.query('select master_version from public.buildings where id=$1',[stock])).rows[0];
      assert.notEqual(changed.master_version, reviewed.stock.master_version);
    } finally { await peer.query('rollback'); }
    await sql('begin');
    try {
      await as(null,'postgres');
      await sql('update public.buildings set notes=notes where id=$1',[stock]);
      await as(admin);
      await assert.rejects(final.run(), {code:'40001',message:'quarterly_master_conflict'});
    } finally { await sql('rollback'); }
    await as(admin);
    for (const fault of ['suppress','wrong-body','wrong-count']) {
      await sql("select set_config('test.override_receipt',$1,false)",[fault]);
      await assert.rejects(final.run(),{code:'55000',message:'override_receipt_not_confirmed'});
      assert.equal((await rpc('get')).draft.status,'active');
      assert.equal((await peer.query('select from public.quarterly_submissions where building_id=$1',[stock])).rowCount,0);
      assert.equal((await peer.query('select notes from public.buildings where id=$1',[stock])).rows[0].notes,'主档原注');
    }
    await sql('reset test.override_receipt');
    // An ordinary override on a new connection cannot rely on cached draft
    // type information. The blocked private tables must remain untouched.
    const fresh=await connect(name);
    try {
      await peer.query('begin; lock table private.workspace_drafts,private.workspace_submission_receipts,private.workspace_draft_conflicts in access exclusive mode');
      await fresh.query("begin;set local statement_timeout='1500ms';set local lock_timeout='180ms'");
      await fresh.query("select set_config('test.actor',$1,true)",[admin]);
      await fresh.query('set local role authenticated');
      const direct=async ()=>(await fresh.query(
        "select public.submit_quarterly_admin_override_draft_v1($1,2026,4,'GradeA',$2,$3,null,'核对') receipt",
        [final.id,JSON.stringify(final.body.p_regular_rows),JSON.stringify(final.body.p_future_rows)])).rows[0].receipt;
      const saved=await direct();
      assert.equal(saved.regular_count,1);
      assert.equal(saved.future_count,1);
      assert.deepEqual(await direct(),saved);
    } finally {
      await peer.query('rollback'); await fresh.query('rollback'); await fresh.end();
    }
    // Even when the snapshot table is unavailable, do not silently reuse
    // a different submission's operation key.
    await peer.query('begin; lock table private.workspace_draft_versions in access exclusive mode');
    try {
      await as(null,'postgres');
      await sql('begin');
      try {
        await sql(`insert into private.workspace_submission_receipts(owner_id,operation_id,draft_pk,version,submission_id)
          values($1,$2,$3,$4,$5)`,[admin,final.id,bound.id,bound.version,uuid()]);
        await as(admin);
        await assert.rejects(final.run(),{code:'40001',message:'DRAFT_OPERATION_MISMATCH'});
      } finally { await sql('rollback'); }
      await as(admin);
      await sql("set lock_timeout='790ms'; set statement_timeout='1500ms'");
      const start=performance.now();
      receipt=await final.run();
      assert.ok(performance.now()-start<550,'waiting on optional history');
      assert.equal((await one('show lock_timeout')).lock_timeout,'790ms');
      assert.equal((await rpc('get')).draft.status,'active');
      assert.equal((await rpc('submission_status',{operation_id:final.id})).submitted,false);
      const priorVersion = async () => (await peer.query('select master_version from public.buildings where id=$1',[stock])).rows[0];
      const committedVersion = await priorVersion();
      assert.deepEqual(await final.run(),receipt);
      assert.deepEqual(await priorVersion(),committedVersion);
      assert.equal((await peer.query('select from public.quarterly_submissions where building_id=$1',[stock])).rowCount,1);
      await sql('reset lock_timeout; reset statement_timeout');
    } finally { await peer.query('rollback'); }
  } finally { await peer.end(); }
  console.log('PASS: admin business receipts independently verified, archive failure preserves business data and retries do not resubmit');
  assert.equal(receipt.regular_count,1);
  assert.equal(receipt.future_count,1);
  assert.deepEqual(await final.run(),receipt);
  assert.equal((await rpc('get')).draft.status,'submitted');
  assert.equal((await rpc('submission_status',{operation_id:final.id})).receipt.submission_id,final.id);
  await drain();
  assert.deepEqual(await one('select owner,property_management,notes from public.buildings where id=$1',[stock]),
    {owner:'新业主',property_management:'楼宇物业',notes:'主档新注'});
  assert.equal((await one('select property_management from public.building_brochure_data where building_id=$1',[stock])).property_management,'楼宇物业');
  assert.deepEqual(await one('select property_management,notes from public.future_supplies where id=$1',[future]),
    {property_management:'新物业',notes:'未来主档备注'});
  for (const [table,key,id,notes] of [
    ['quarterly_submissions','building_id',stock,'季度填报备注'],
    ['future_supply_submissions','future_supply_id',future,'未来季度备注'],
  ]) {
    const rows = await sql('select owner_user_id,actual_operator_id,notes from public.'+table+' where '+key+'=$1',[id]);
    assert.deepEqual(rows,[{owner_user_id:owner,actual_operator_id:admin,notes}]);
  }
  const audits = await sql("select target_id,user_id from public.audit_logs where action_type='ADMIN_QUARTERLY_OVERRIDE' and details->>'request_id'=$1",[final.id]);
  assert.equal(audits.length,2);
  assert(audits.every(event=>event.user_id===admin));
  assert.deepEqual(audits.map(event=>event.target_id).sort(),[stock,future].sort());
  console.log('PASS: deployed override + master writer, area and prior-version rollback, brochure, consultant/operator attribution, receipt replay');
}

async function testLeaseDraft() {
  const scope={ owner_id:owner, organization_id:'colliers-china', module:'lease-submission', draft_id:'new:'+uuid() };
  const rpc=async (name, input={})=>(await one('select public.draft_'+name+'($1) result',[{...scope,...input}])).result;
  const transaction={company:'新成交',new_building:'甲楼',area_sqm:550,transaction_year:2026,transaction_quarter:'Q4',
    submitter_id:owner,submitter_name:'编辑甲',original_submitter_id:owner,original_submitter_name:'编辑甲',
    is_manual_building:false,is_manual_old_building:true};
  await as(owner);
  const saved=await rpc('save',{operation_id:uuid(),expected_version:0,patch:{form:{values:transaction}}});
  assert.equal(saved.version,1);
  const intent={draft_pk:saved.id,draft_id:scope.draft_id,operation_id:saved.id,version:1};
  const create=async (changes={},patch={})=>(await one(
    'select public.submit_lease_transaction_draft_v1($1,$2) result',
    [{...transaction,...changes},{...intent,...patch}])).result;
  await assert.rejects(sql('insert into public.lease_transactions(id,company,submitter_id) values($1,$2,$3)',
    [uuid(),transaction.company,owner]),{code:'42501'});
  await assert.rejects(create({id:uuid()}),{code:'22023'});
  await assert.rejects(create({submitter_id:other}),{code:'42501'});
  await assert.rejects(create({},{version:2}),{code:'40001'});
  await as(other);
  await assert.rejects(create({submitter_id:other}),{code:'42501'});
  await as(owner);
  assert.equal((await rpc('get')).draft.status,'active');
  assert.equal((await rpc('submission_status',{operation_id:saved.id})).submitted,false);
  const second=await connect(name);
  let result;
  try {
    await second.query("select set_config('test.actor',$1,false)",[owner]);
    await second.query('set role authenticated');
    const [first,parallel]=await Promise.all([create(),second.query(
      'select public.submit_lease_transaction_draft_v1($1,$2) result',[transaction,intent])]);
    result=first;
    assert.equal(parallel.rows[0].result.id,result.id);
  } finally { await second.end(); }
  assert(result.id && result.id!==saved.id && result.family_id);
  assert.equal(result.is_manual_old_building,true);
  assert.equal((await create()).id,result.id);
  await assert.rejects(create({company:'更改过的请求'}),{code:'22023'});
  await assert.rejects(create({},{version:2}),{code:'40001'});
  assert.equal((await rpc('submission_status',{operation_id:saved.id})).receipt.submission_id,result.id);
  assert.equal((await rpc('get')).draft.status,'submitted');
  await sql("insert into public.lease_transactions(company,submitter_id) values('兼容新增',$1)",[owner]);
  await as(null,'postgres');
  assert.equal((await sql('select id from public.lease_transactions where company=$1',[transaction.company])).length,1);
  assert.equal((await sql('select from private.workspace_submission_receipts where draft_pk=$1',[saved.id])).length,1);
  await drain();
  const journal=await sql('select user_id,action_type,audit_tier,object_id,operation_id,details from public.audit_logs where target_id in ($1,$2)',
    [saved.id,result.id]);
  assert.deepEqual(journal.map(row=>row.action_type).sort(),['DRAFT_CREATE','DRAFT_SUBMIT','LEASE_TRANSACTION_INSERT']);
  assert(journal.every(row=>row.user_id===owner));
  const write=journal.find(row=>row.action_type==='LEASE_TRANSACTION_INSERT');
  const submit=journal.find(row=>row.action_type==='DRAFT_SUBMIT');
  assert.equal(write.audit_tier,'A');
  assert.equal(write.object_id,result.family_id);
  assert.equal(submit.audit_tier,'A');
  assert.equal(submit.operation_id,saved.id);
  assert.equal(journal.find(row=>row.action_type==='DRAFT_CREATE').audit_tier,'B');
  assert(!JSON.stringify(submit.details).includes(transaction.company));
  console.log('PASS: lease creation respects column grants and RLS, rejects stale/foreign drafts and replays the server ID exactly once');
}

async function testPitchArchive() {
  await as(null, 'postgres');
  const org='colliers-china', id=uuid(), op=uuid(), restoreId=uuid();
  const payload={ id, title:'模拟原始标题', prompt:'仅出现在操作前快照中', draftAccessRevision:'personal' };
  const archive=async (actor=owner,operation=op,version=1) => {
    await as(null,'service_role');
    return (await one('select public.pitch_v2_draft_archive($1,$1,$2,$3,$4,$5,$6) result',
      [actor,org,id,operation,version,owner])).result;
  };
  const restore=async (actor=owner,operation=restoreId,version=2) => {
    await as(actor);
    return (await one('select public.pitch_v2_draft_restore($1,$2,$3,$4) result',[org,id,operation,version])).result;
  };
  const save=async (doc,version=0) => {
    await as(null,'service_role');
    return (await one('select public.pitch_v2_draft_save($1,$1,$2,$3,$4,$5,$6) result',[owner,org,id,uuid(),version,doc])).result;
  };
  await drain();
  assert.deepEqual(await save(payload),{id,revision:1});
  await as(null,'postgres');
  assert.equal((await one("select count(*)::int n from private.audit_outbox where payload->>'module'='pitch'")).n,0);
  await assert.rejects(archive(other),{code:'42501'});
  await assert.rejects(archive(owner,uuid(),3),{code:'23505'});
  assert.deepEqual(await archive(),{id,revision:2});
  assert.deepEqual(await archive(),{id,revision:2});
  await assert.rejects(save(payload,2),{code:'23505'});
  await as(owner);
  assert.deepEqual(await sql('select draft_id from public.pitch_v2_visible_drafts()'),[]);
  assert.deepEqual(await sql('select draft_id from public.pitch_v2_archived_drafts()'),[{draft_id:id}]);
  await assert.rejects(sql('select * from private.pitch_v2_draft_snapshots'),{code:'42501'});
  await as(other);
  assert.deepEqual(await sql('select * from public.pitch_v2_archived_drafts()'),[]);
  await assert.rejects(restore(other),{code:'42501'});
  await assert.rejects(restore(owner,op),{code:'23505'});
  await assert.rejects(restore(owner,uuid(),1),{code:'23505'});
  assert.deepEqual(await restore(),{id,revision:3});
  assert.deepEqual(await restore(),{id,revision:3});
  assert.deepEqual((await one('select payload from public.pitch_v2_visible_drafts()')).payload,payload);
  await as(null,'postgres');
  // Failed account creation and terminating an existing account must both work.
  // Neither operation may turn into physical deletion of retained business data.
  const failedCreation=uuid();
  await sql('insert into auth.users(id) values($1)',[failedCreation]);
  assert.equal((await db.query('delete from auth.users where id=$1',[failedCreation])).rowCount,1);
  assert.equal((await sql('select id from auth.users where id=$1',[failedCreation])).length,0);
  await sql('delete from public.pitch_v2_drafts where false');
  await sql('begin');
  try {
    const counts=()=>one(`select (select count(*) from public.pitch_v2_drafts where owner_id=$1) drafts,
      (select count(*) from private.pitch_v2_draft_operations where owner_id=$1) receipts,
      (select count(*) from private.workspace_drafts where owner_id=$1) workspaces`,[owner]);
    const retained=await counts();
    await sql('update public.user_roles set is_offboarded=true where user_id=$1',[owner]);
    await sql('savepoint offboarded');
    await assert.rejects(archive(owner,uuid(),3),{code:'42501'});
    await sql('rollback to savepoint offboarded');
    await as(null,'postgres');
    assert.equal((await db.query('delete from auth.users where id=$1',[owner])).rowCount,1);
    assert.deepEqual(await counts(),retained);
  } finally { await sql('rollback'); await as(null,'postgres'); }
  await assert.rejects(sql('delete from public.pitch_v2_drafts where owner_id=$1',[owner]),{code:'42501'});
  await assert.rejects(sql('delete from private.pitch_v2_draft_snapshots where owner_id=$1',[owner]),{code:'42501'});
  await assert.rejects(sql('truncate public.pitch_v2_drafts'),{code:'42501'});
  assert.equal((await one('select id from auth.users where id=$1',[owner])).id,owner);
  assert.deepEqual((await one('select payload from public.pitch_v2_drafts where owner_id=$1 and draft_id=$2',[owner,id])).payload,payload);
  console.log('PASS: Auth rollback with zero drafts, offboarding/deletion preserve active drafts and receipts, direct delete and truncate blocked');
  assert.deepEqual(await sql('select action,revision,payload from private.pitch_v2_draft_snapshots where draft_id=$1 order by revision',[id]),
    [{action:'archive',revision:1,payload},{action:'restore',revision:2,payload}]);
  const audit=await sql("select payload from private.audit_outbox where payload->>'operation_id'=any($1::text[])",[[op,restoreId]]);
  assert.deepEqual(audit.map(row=>row.payload.action_type).sort(),['DRAFT_ARCHIVE','DRAFT_RESTORE']);
  assert(!JSON.stringify(audit).includes(payload.title) && !JSON.stringify(audit).includes(payload.prompt));
  await drain();
  assert.equal((await one('select count(*)::int n from public.audit_logs where operation_id=any($1::text[])',[[op,restoreId]])).n,2);
  await save({...payload,draftAccessRevision:'revoked'},3);
  assert.deepEqual(await archive(admin,uuid(),4),{id,revision:5});
  await assert.rejects(restore(owner,uuid(),5),{code:'42501'});
  await as(owner);
  assert.deepEqual(await sql('select * from public.pitch_v2_archived_drafts()'),[]);
  await as(null,'postgres');
  console.log('PASS: Pitch archive/restore, pre-action snapshots, replay, source revocation and Tier A outbox');
}

async function testFeedbackReplay() {
  const issue = uuid();
  for (const [actor, reopen] of [[admin, false], [owner, true]]) {
    await as(actor);
    const input = { owner_id: actor, module: reopen ? 'feedback' : 'admin', organization_id: 'colliers-china',
      draft_id: 'reply:' + issue + (reopen ? ':reopen' : ''), expected_version: 0, operation_id: uuid(),
      patch: { form: { reply: '\t　已核对\r\n' } } };
    const draft = (await one('select public.draft_save($1) result',[input])).result;
    const submit = (status = reopen ? null : 'resolved', text = '已核对', version = 1) =>
      one('select public.feedback_submit_draft_once($1,$2,$3,$4,$5,$6,$7) ok',
        [draft.id, version, issue, text, [], status, reopen]);
    await assert.rejects(submit(undefined, '不匹配'), { code: '40001' });
    await assert.rejects(submit(undefined, '已核对', 9), { code: '40001' });
    if (!reopen) await assert.rejects(submit('invalid'), { code: '22023' });
    assert((await submit()).ok);
    assert((await submit()).ok);
    if (!reopen) await assert.rejects(submit('open'), { code: '40001' });
    const archived = (await one('select public.draft_archive($1) result', [{ owner_id:actor,
      organization_id:input.organization_id, module:input.module, draft_id:input.draft_id,
      expected_version:1, operation_id:uuid() }])).result;
    assert.equal(archived.status, 'archived');
    assert((await submit()).ok);
    await as(other);
    await assert.rejects(submit(), { code: '42501' });
    await as(null, 'postgres');
    assert.equal((await one('select count(*)::int n from private.feedback_actions where actor=$1',[actor])).n, 1);
    assert.equal((await one('select count(*)::int n from private.feedback_draft_receipts where owner_id=$1',[actor])).n, 1);
  }
  console.log('PASS: feedback transition rollback, private owner, stale, archive and exact retry');
}

async function testPlanVersion() {
  const id = uuid(), image = uuid();
  await as(null, 'postgres');
  // The local role has no BYPASSRLS. Simulate only the service permissions
  // used by the historical writer in this disposable database.
  await sql(`grant select,update on public.user_roles to service_role;
    create policy plan_fixture on public.admin_dev_plans to service_role using (true) with check (true);
    create policy image_fixture on public.admin_dev_plan_images to service_role using (true) with check (true);
    create policy cleanup_fixture on public.admin_dev_plan_image_cleanup to service_role using (true) with check (true)`);
  await sql("insert into public.admin_dev_plans(id,title,created_by,updated_by) values ($1,'测试计划',$2,$2)", [id,admin]);
  const read = () => one('select updated_at::text v, prompt_body from public.admin_dev_plans where id=$1', [id]);
  const version = (await read()).v;
  const action = (kind, expected, actor = admin) => one('select public.admin_dev_plan_versioned_action($1,$2,$3,$4,$5) result',
    [actor,kind,id,{ image_id:image },expected]);
  await as(admin);
  await assert.rejects(action('delete', version), { code:'42501' });
  await as(null,'service_role');
  await assert.rejects(action('delete', version, viewer), { code:'42501' });
  await one("select public.admin_dev_plan_action($1,'reserve',$2,$3)",
    [admin,id,{ id:image, file_name:'参考.png',mime_type:'image/png',size_bytes:2 }]);
  await one("select public.admin_dev_plan_action($1,'patch',$2,$3)",
    [admin,id,{ updated_at:version,prompt_body:'其他人保存的正文' }]);
  for (const kind of ['complete','delete_image','delete']) await assert.rejects(action(kind, version), { code:'40001' });
  const newest = await read();
  assert.equal(newest.prompt_body, '其他人保存的正文');
  assert.equal((await one('select uploaded_at from public.admin_dev_plan_images where id=$1',[image])).uploaded_at,null);
  await action('complete', newest.v);
  await assert.rejects(action('delete_image', newest.v), { code:'40001' });
  await action('delete_image', (await read()).v);
  assert.equal((await read()).prompt_body, newest.prompt_body);
  await action('delete', (await read()).v);
  assert.equal(await read(),undefined);
  await as(null,'postgres');
  const records = await sql("select details->>'operation' op from public.audit_logs where target_table='admin_dev_plans' and target_id=$1 order by id",[id]);
  assert.deepEqual(records.map(item => item.op),['patch','complete','delete_image','delete']);
  console.log('PASS: plan image confirmation and deletion require the original version, preserve concurrent work and audit only committed edits');
}
