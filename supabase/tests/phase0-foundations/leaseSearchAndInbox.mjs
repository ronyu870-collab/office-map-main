import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { read, section } from './fixture.mjs';

export async function leaseSearchAndInbox({query,value,login,actor,viewer,owner}) {
  await query('reset role');
  const base=await read('20260801110130');
  const share=await read('20261215133000');
  await query(`
    ${section(base,'create table public.app_settings','create table public.building_assignments')}
    ${section(base,'create table public.admin_issues','create table public.admin_issue_comments')}
    alter table public.admin_issues add column source text default 'admin';
    alter table auth.users add column email text default 'user@synthetic.invalid';
    alter table public.messages add column if not exists is_hidden boolean default false;
    grant select on public.buildings to authenticated;
    insert into app_settings(key,value) values('current_submission_year','2026'),('current_submission_quarter','4');
    ${section(share,'-- New links','-- Only the retired')}
  `);
  await query(await read('20261113195000'));
  const building=randomUUID();
  await query("insert into buildings(id,name,former_names,grade,project_type,is_active) values($1,'云帆大厦','[\"海星中心\"]','A','stock',true)",[building]);
  await query("insert into building_assignments(building_id,project_name,user_id,user_name) values($1,'云帆大厦',$2,'经办')",[building,owner]);
  await query("update user_roles set full_name='Test Owner' where user_id=$1",[owner]);
  // Seed before creating indexes, so both migration runs cover preservation of raw archives.
  await query(`insert into lease_transactions_history(id,source_uid,company,new_building,transaction_year,transaction_quarter)
      select gen_random_uuid(),'synthetic-'||i,case when i=1 then '历史（燕归）科技有限公司' else '档案'||md5(i::text) end,
        case when i=1 then '海星中心' else '西楼'||i end,2020,'Q1' from generate_series(1,10000) i`);
  await query(`insert into lease_transactions(company,new_building,transaction_year,transaction_quarter,area_sqm,submitter_id)
    select '租户'||md5(i::text),'东楼'||i,2026,'Q4',123,$1 from generate_series(1,10000) i`,[owner]);
  const special=(await query(`insert into lease_transactions(company,new_building,transaction_year,transaction_quarter,area_sqm,submitter_id,district,sub_market,remarks)
    select '北京市【Blue】星河科技发展股份有限公司',b,y,q,a,$1,'朝阳','望京','装修交付' from (values
    ('云帆大厦',2026,'Q4',100),('海星中心',2027,'Q1',220),('云帆大厦',2026,'Q3',45),
    ('海星中心',2027,'Q2',100),('云帆大厦',2026,'Q4',221)) x(b,y,q,a) returning id,family_id,updated_at::text`,[owner])).rows;
  const fingerprint=()=>value(`select md5(string_agg(md5(t::text),'' order by id)) from
    (select id,to_jsonb(h) as original from lease_transactions_history h union all
     select id,to_jsonb(l) from lease_transactions l) t`);
  const before=await fingerprint();
  const migration=await read('20261215143000');
  await query("set statement_timeout='60s'");
  await query(migration);
  await query(migration);
  await query('analyze lease_transactions; analyze lease_transactions_history; analyze buildings');
  await query("set statement_timeout='12s'");
  const times=[];
  const search=async (q,scope='live',expected=5)=>{
    const start=performance.now();
    const rows=(await query('select * from search_lease_transactions_fuzzy_v1($1,$2)',[q,scope])).rows;
    const ms=performance.now()-start;
    console.log('search',q,scope,rows.length,ms.toFixed(2)+'ms');
    times.push(ms);
    assert.equal(rows.length,expected);
    assert.ok(rows.every(r=>scope==='history'?r.company.includes('燕归'):special.some(s=>s.id===r.id)));
  };
  for (const member of [viewer,owner]) {
    await login(member);
    await assert.rejects(query("select * from search_lease_transactions_fuzzy_v1('历史','history')"),{code:'42501'});
    await assert.rejects(query("select * from search_lease_transactions_fuzzy_v1('历史','all')"),{code:'42501'});
    await search('bLUE（星河）有限责任公司');
  }
  await login(actor);
  const explain=async sql=>JSON.stringify((await query('explain (format json) '+sql)).rows);
  assert.match(await explain("select id from private.lease_live_keys where private.normalize_lease_search_text(company) like '%blue星河%'"),/lease_transactions_company_trgm/);
  assert.match(await explain("select id from private.lease_history_keys where private.normalize_lease_search_text(new_building) like '%海星中心%'"),/lease_transactions_history_building_trgm/);
  console.log('PASS planner uses live company and historical building GIN trigram indexes');
  for (const phrase of ['北京 [blue] 星河 有限公司','BLUE星河 Co. Ltd','Blue星何','海星中心','云帆大厦','星河 望京 朝阳 装修','云帆大厦 不存在']) {
    await search(phrase,'live',phrase.endsWith('不存在')?0:5);
  }
  await search('云帆大厦','history',1);
  await search('燕归','history',1);
  const start=performance.now();
  assert.equal((await query("select * from search_lease_transactions_fuzzy_v1('租户','all')")).rows.length,50);
  const broadMs=performance.now()-start;
  console.log('search 10000 matching rows with default limit',broadMs.toFixed(2)+'ms');
  times.push(broadMs);
  assert.ok(Math.max(...times)<300,'search must complete within 300ms');
  assert.equal(await value("select count(*)::int from search_lease_transactions_fuzzy_v1('云帆大厦','live',$1)",[viewer]),0);
  assert.equal(await value("select count(*)::int from search_lease_transactions_fuzzy_v1('云帆大厦','live',$1)",[owner]),5);
  assert.equal(await value("select count(*)::int from search_lease_transactions_fuzzy_v1('云帆大厦','all')"),6);
  const duplicates=async excluded=>(await query("select * from check_lease_fuzzy_duplicates_v1('blue星河','海星中心',2026,'Q4',100,$1)",[excluded])).rows;
  const duplicateStart=performance.now();
  const similar=await duplicates(null);
  console.log('duplicate candidates',similar.length,(performance.now()-duplicateStart).toFixed(2)+'ms');
  assert.equal(await value("select count(*)::int from check_lease_fuzzy_duplicates_v1('蓝湖资本','海星中心',2026,'Q4',100)"),0);
  assert.equal(await value("select count(*)::int from check_lease_fuzzy_duplicates_v1('blue星河','其他大厦',2026,'Q4',100)"),0);
  assert.deepEqual(similar.map(r=>r.id).sort(),special.slice(0,3).map(r=>r.id).sort());
  assert.deepEqual(similar[1].reasons,['同楼宇（含曾用名）','相邻季度','企业核心词重合','面积接近']);
  assert.equal((await duplicates(special[0].family_id)).length,2);
  await query('reset role');
  assert.equal(await fingerprint(),before);
  console.log('PASS 10000 historical + 10000 live, raw rows unchanged, bidirectional aliases and cross-year duplicate reasons');
  const inbox=(id=null,all=false)=>value('select user_inbox_v1($1,$2)',[id,all]);
  await login(owner);
  assert.equal(await value('select count(*)::int from private.lease_history_keys'),0);
  assert.equal(await value("select count(*)::int from private.lease_search_rows_v1 where record_source='history'"),0);
  const initial=await inbox();
  const quarter=initial.notifications.find(n=>n.category==='quarter_open');
  assert.ok(quarter);
  const initialPending=Number(quarter.summary.match(/[0-9]+/)[0]);
  assert.equal((await inbox(initial.notifications[0].id)).unreadCount,0);
  assert.equal((await inbox()).unreadCount,0);
  await assert.rejects(query("select enqueue_user_notification_v1($1,'admin_feedback','伪造',null,'/admin','forged')",[owner]),{code:'42501'});
  await login(actor);
  await query("select submit_quarterly_admin_override_v1($1,2026,4,'GradeA',$2,'[]','核实')",[randomUUID(),JSON.stringify([{building_id:building,asking_rent:87}])]);
  const revision=await value("select revise_lease_transaction_v1($1,$2,$3,'复核','phase3-revise')",[special[0].id,special[0].updated_at,{area_sqm:111}]);
  await query("select void_lease_transaction_v1($1,'已核对','phase3-void')",[revision.id]);
  await search('云帆大厦','live',4);
  await query('reset role');
  const fromAdmin=(await query("insert into lease_transactions(company,submitter_id) values('转交',$1) returning id,updated_at::text",[actor])).rows[0];
  await query("select transfer_lease_submission_v1($1,$2,$3,$4,$5,$6)",[randomUUID(),actor,fromAdmin.id,owner,actor,fromAdmin.updated_at]);
  await query('select post_market_message($1,$2)',[actor,JSON.stringify([{text:'@Test Owner',mentionUserId:owner}])]);
  await query("insert into admin_issues(title,source) values('测试反馈','user_feedback'),('内部','admin')");
  const shareId=await value("insert into pitch_v2_client_shares(expires_at,edition) values(now()+interval '1 day','client') returning id");
  await query('insert into pitch_v2_share_tour_requests(share_id,assigned_to) values($1,$2)',[shareId,owner]);
  assert.deepEqual(await value("select array_agg(user_id order by user_id) from user_notifications where category='admin_feedback'"),
    await value("select array_agg(user_id order by user_id) from user_roles where role='admin' and not is_offboarded"));
  await query("insert into user_notifications(user_id,category,title,target_href) values($1,'admin_feedback','已降级','/admin')",[owner]);
  await login(owner);
  const my=await inbox();
  const refreshed=my.notifications.find(n=>n.id===quarter.id);
  assert.equal(refreshed.is_read,true);
  assert.equal(Number(refreshed.summary.match(/[0-9]+/)?.[0]??0),initialPending-1);
  assert.equal(my.notifications.filter(n=>n.category==='admin_override').length,3);
  assert.equal(my.notifications.filter(n=>n.category==='lease_transfer_mention').length,2);
  assert.ok(my.notifications.some(n=>n.category==='tour_request'));
  assert.ok(!my.notifications.some(n=>n.category==='admin_feedback'));
  assert.equal(await value("select count(*)::int from user_notifications where category='admin_feedback' or user_id<>auth.uid()"),0);
  await login(viewer);
  await assert.rejects(inbox(my.notifications[0].id),{code:'P0002'});
  assert.equal((await inbox()).unreadCount,0);
  assert.equal((await query('update user_notifications set is_read=true,read_at=now()')).rowCount,0);
  await login(actor);
  assert.ok((await inbox()).notifications.some(n=>n.category==='admin_feedback'));
  assert.ok(my.notifications.some(n=>n.title==='有成交转交给你'));
  await login(owner);
  assert.equal((await inbox()).unreadCount,6);
  assert.equal((await inbox(null,true)).unreadCount,0);
  assert.equal((await inbox(null,true)).unreadCount,0);
  await query('reset role');
  assert.equal(await value("select count(*)::int from audit_logs where action_type='NOTIFICATIONS_READ' and user_id=$1",[owner]),2);
  await login(owner);
  assert.equal(await value('select count(*)::int from message_notifications where read_at is null'),0);
  console.log('PASS actual admin override, revise, void, transfer, @mention, feedback, tour, RLS and receipt synchronization');
}
