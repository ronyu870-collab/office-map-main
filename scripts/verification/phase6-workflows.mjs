import assert from 'node:assert/strict';

// Loaded into the same short-lived PG17 instance as the company and reporting checks.
// Only unrelated project eligibility, quarter reminders and historical provenance use fixtures.
export function verifyWorkflows({ sql, actor, as, migration }) {
  const config = '20261215060000_unified_system_config_and_role_permissions';
  const family = '20261215063000_quarterly_publish_and_lease_family_active_view';
  const notifications = '20261215143000_phase3_lease_fuzzy_search_and_notifications';
  sql(`
    alter table auth.users add column raw_app_meta_data jsonb;
    alter table user_roles add column chinese_name text, add column full_name text, add column email text;
    alter table audit_logs add column old_values jsonb,add column new_values jsonb,add column event_id text,add column occurred_at timestamptz;
    insert into auth.users(id) values ('${actor(4)}');
    insert into auth.sessions values ('${actor(4)}','${actor(4)}',null);
    insert into user_roles(user_id,role,session_id) values ('${actor(4)}','editor','${actor(4)}');
    update user_roles set chinese_name='顾问'||right(user_id::text,1);
    create function private.is_admin() returns boolean language sql security definer as $$select private.has_unified_permission('manage')$$;
    ${migration(config,'create or replace function private.can_write_business_data()', '-- Keep the existing transfer')}
    ${migration(family,'create or replace function private.foundation_actor_v1(', 'create table if not exists public.quarterly_publish_snapshots')}
    create table public.pitch_projects(id uuid primary key,created_by uuid, version integer,title text);
    create table private.pitch_events(actor_id uuid,session_id uuid,action text,target_id text,after_value jsonb);
    create function private.pitch_project_visible(uuid,uuid,uuid,text) returns boolean language sql as $$select true$$;
    create function private.pitch_studio_access(uuid,uuid,jsonb) returns jsonb language sql as $$
      select '{"projectVersion":1,"audienceAllowed":true,"pages":[{"id":"1","reasons":[]}]}'::jsonb
    $$;
    ${migration('20261207041106_pitch_v2_client_shares')}
    ${migration('20261208022000_pitch_v2_share_engagement')}
    ${migration('20261215133000_phase2_clear_legacy_ai_and_share_contracts', '-- New links','-- Only the retired')}
    ${migration(notifications,'create table if not exists public.user_notifications','create or replace trigger notify_lease')}
    ${migration(notifications,'create or replace trigger notify_tour','-- Materialize one')}
    create function private.refresh_quarter_notification_v1() returns void language plpgsql as $$begin end$$;
    create table public.message_notifications(recipient_user_id uuid,read_at timestamptz,message_id uuid);
    ${migration(notifications,'create or replace function public.user_inbox_v1','commit;')}
    ${migration('20261215201500_pitch_delivery_share_bridge', '-- Keep snapshots', 'commit;')}
    alter table lease_transactions_history add primary key (id),add column source_file text,
      add column source_sheet text,add column source_row integer,add column source_info_date date,
      add column period_source text,add column quality_status text,add column source_lease_term_raw text;
    ${migration(family,'alter table public.lease_transactions\n  add column if not exists family_id','-- Metadata backfill')}
    update lease_transactions set family_id=id;
    ${migration(family,'alter table public.lease_transactions alter column family_id','-- Enforce the same')}
    create or replace view lease_transactions_active_v1 as select * from lease_transactions where record_status='active';
    create view lease_transactions_read_v1 as select id source_record_id,'live'::text record_source,company,new_building,
      transaction_date transaction_period_start,transaction_date transaction_period_end,'exact'::text period_source,
      'date'::text transaction_time_precision,lease_term_months,'valid'::text quality_status,'exact'::text building_match_scope,
      area_sqm,industry,sub_industry,sub_market,face_rent,effective_rent,submitter_id from lease_transactions_active_v1;
    ${migration('20261111034942_lease_expiry_review_workspace')}
    ${migration('20261111055947_lease_expiry_live_sources')}
    ${migration('20261113054057_lease_expiry_context')}
    ${migration(config,'create or replace function private.lease_expiry_assert_admin','-- The management UI')}
    create table private.ai_lease_verified_duplicates(live_id uuid, live_fingerprint text);
    ${migration(family,'alter table public.lease_expiry_review_events drop constraint','-- A version change')}
    ${migration(family,'create or replace function private.change_lease_version_v1','create or replace function public.void_lease_transaction_v1')}
    revoke all on function public.revise_lease_transaction_v1(uuid,timestamptz,jsonb,text,text) from public;
    grant execute on function public.revise_lease_transaction_v1(uuid,timestamptz,jsonb,text,text) to authenticated;
    insert into public.pitch_projects values ('${actor(10)}','${actor(3)}',1,'中关村选址');
  `);
  const srv = query => sql('set role service_role; '+query);
  const share = srv(`select pitch_workspace_v2_share_create('${actor(3)}','${actor(3)}','${actor(11)}','${actor(10)}',1,7,
    '{"format":"pitch-v2-presentation/1","title":"中关村选址","tourBuildings":["慧谷中心"],"slides":[{"id":"1","interaction":{"kind":"closing-contact"}}]}',true)->>'id'`);
  const read = () => srv(`select pitch_workspace_v2_share_read('${share}')->>'status'`);
  assert.equal(read(),'ready');
  const saveBooking = () => srv(`select pitch_v2_tour_request('${share}','${actor(12)}',array['慧谷中心'],'flexible','张先生','01000000000','清风')`);
  const id = sql(`insert into lease_transactions(company,new_building,lease_term_months,transaction_date,transaction_year,transaction_quarter,area_sqm,face_rent)
    values('清风','慧谷中心',12,'2026-02-15',2026,'Q1',980,215) returning id`);
  const list = (name = 'lease_expiry_context_list') => JSON.parse(srv(`select ${name}('${actor(1)}','2026-12-15',1)`)).items[0];
  const fingerprint = list().source_fingerprint;
  assert.ok(fingerprint);
  sql(migration('20261118172000_stacking_plan_xiaoyun33_pilot','create table if not exists public.stacking_plan_sources','-- 权限校验'));
  const init = migration('20261215212500_phase6_stacking_plan_initialization');
  sql(init);
  sql(init);
  const building = sql('select id from buildings limit 1');
  const reference = `select stacking_plan_quarterly_reference_v1('${building}')->>'record_quarter'`;
  assert.throws(() => as(3, reference), /permission denied/);
  assert.equal(srv(reference), '2');
  sql(`insert into quarterly_publish_snapshots(record_year,record_quarter,snapshot_kind,published_at)
    values (2027,2,'rollback',now()), (2027,2,'single_patch',now()+interval '1 minute')`);
  assert.equal(srv(reference), '1');

  const initialize = (n,body) => JSON.parse(as(n,`select stacking_plan_initialize_v1('${building}','${JSON.stringify(body)}')`));
  const tower = {action:'create_tower',tower:'A',start:1,end:16,floorArea:1200,skip:[4,14]};
  for (const n of [2,3]) assert.throws(()=>initialize(n,tower),/ADMIN_REQUIRED/);
  assert.equal(initialize(1,tower).floors,14);
  assert.equal(sql('select count(*) from stacking_plan_floors where level_order in (4,14)'),'0');
  const unit = {tower:'B',level:6,floorArea:1200,unit:'601',area:530,status:'vacant'};
  const importUnits = rows => initialize(1,{action:'import_units',rows});
  assert.throws(()=>importUnits([unit,unit]),/UNIT_ALREADY_EXISTS/);
  assert.equal(sql('select count(*) from stacking_plan_towers'),'1');
  assert.equal(sql('select count(*) from stacking_plan_sources'),'1');
  assert.equal(importUnits([unit,{...unit,unit:'602',area:670,status:'occupied',tenant:'清风'}]).spaces,2);
  assert.equal(sql('select count(*) from stacking_plan_spaces'),'2');
  assert.equal(sql("select count(*) from audit_logs where module='stacking-plan'"),'2');
  const pitch = migration('20261215212000_phase6_pitch_share_management_and_notifications');
  const lease = migration('20261215213000_phase6_lease_expiry_assignment');
  sql('create publication supabase_realtime');
  for (const ddl of [pitch,lease,pitch,lease]) sql(ddl);
  assert.equal(sql("select count(*) from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='user_notifications'"),'1');
  const visit = () => srv(`select pitch_v2_share_telemetry('${share}','${actor(16)}','${actor(17)}',1,0)`);
  visit();
  visit();
  assert.equal(read(),'ready');
  saveBooking();
  saveBooking();
  const request = sql('select id from pitch_v2_share_tour_requests');
  assert.equal(sql('select assigned_to from pitch_v2_share_tour_requests'),actor(3));
  const inbox = n => JSON.parse(as(n,'select user_inbox_v1()'));
  for (const n of [1,3]) {
    const { unreadCount, notifications: [notice] } = inbox(n);
    assert.equal(unreadCount,1);
    assert.equal(notice.category,'tour_request');
    assert.equal(notice.target_href,'/intelligence/pitch/shares?requestId='+request);
    assert.equal(as(n,`select user_inbox_v1('${notice.id}')->>'unreadCount'`),'0');
  }
  const update = (n,status,assigned=null) => as(n,`select pitch_v2_tour_request_update_v1('${request}','${status}',${assigned ? "'"+actor(assigned)+"'" : 'null'},'已沟通')`);
  assert.throws(()=>update(2,'contacted'));
  assert.throws(()=>update(4,'contacted'));
  assert.throws(()=>update(3,'contacted',4));
  assert.throws(()=>update(1,'invalid'));
  const management = n => JSON.parse(as(n,'select pitch_v2_share_management_list_v1()'));
  assert.throws(()=>management(2));
  assert.equal(management(1).bookings.length,1);
  assert.equal(management(3).shares.length,1);
  assert.equal(management(3).shares[0].viewCount,1);
  assert.equal(management(3).shares[0].bookingCount,1);
  assert.throws(()=>as(1,`set request.headers='{"x-colliers-impersonate-user":"editor"}'; select pitch_v2_share_management_list_v1()`),/PITCH_SHARE_MANAGEMENT_DENIED/);
  assert.equal(management(4).shares.length,0);
  assert.equal(management(4).bookings.length,0);
  update(3,'contacted');
  update(1,'scheduled',4);
  assert.equal(inbox(4).notifications[0].category,'tour_request');
  assert.equal(inbox(4).unreadCount,1);
  assert.throws(()=>update(3,'closed'));
  assert.equal(management(3).bookings.length,0);
  assert.equal(management(4).bookings.length,1);
  update(4,'closed');
  assert.equal(sql('select follow_up_status,assigned_to,follow_up_note,updated_by from pitch_v2_share_tour_requests'),
    ['closed',actor(4),'已沟通',actor(4)].join('|'));
  const revoke = n => as(n,`select pitch_v2_share_revoke_v1('${share}','客户已确认')`);
  assert.throws(()=>revoke(4));
  assert.throws(()=>revoke(2));
  revoke(3);
  assert.equal(read(),'revoked');
  assert.equal(srv(`select pitch_workspace_v2_share_read('${share}')->>'message'`),'此分享已撤销');
  assert.throws(visit,/PITCH_SHARE_UNAVAILABLE/);
  revoke(1);
  assert.equal(sql("select count(*) from audit_logs where action_type='PITCH_SHARE_REVOKE'"),'1');
  assert.equal(sql("select count(*) from audit_logs where action_type='PITCH_TOUR_REQUEST_UPDATE'"),'3');
  assert.throws(saveBooking,/PITCH_DENIED/);
  assert.equal(sql('select revoked_at is not null,revoked_by,revoke_reason from pitch_v2_client_shares'),'t|'+actor(3)+'|客户已确认');
  assert.equal(list().source_fingerprint,fingerprint);
  sql(`update site_system_config set value=jsonb_set(value,'{lease_expiry}','"role_based"') where key='module_flags'`);
  const assign = n => srv(`select lease_expiry_review_save('${actor(n)}','${id}',0,'${fingerprint}','${actor(13)}','pending','已电话核实','','live','${actor(4)}')`);
  assert.throws(()=>assign(2));
  assert.throws(()=>srv(`select lease_expiry_context_list('${actor(2)}','2026-12-15',1)`),/F6_ACCESS_DENIED/);
  assign(1);
  assign(1);
  const filtered = who => JSON.parse(srv(`select lease_expiry_context_list('${actor(1)}','2026-12-15',1,'${who}',true)`));
  assert.equal(filtered(actor(4)).items[0].details.face_rent,215);
  assert.equal(filtered('unassigned').total,0);
  assert.equal(filtered(actor(3)).total,0);
  const before = sql('select assigned_to,assigned_by,assigned_at from lease_expiry_reviews');
  assert.ok(before.startsWith(actor(4)+'|'+actor(1)+'|2'));
  assert.equal(list().review.assigned_to,actor(4));
  assert.equal(list('lease_expiry_review_list').review.assigned_to,actor(4));
  const version = sql(`select updated_at from lease_transactions where id='${id}'`);
  const revised = JSON.parse(as(1,`select revise_lease_transaction_v1('${id}','${version}','{"area_sqm":1050}','核实面积','revision-1')`));
  assert.equal(revised.version_no,2);
  assert.equal(revised.supersedes_id,id);
  assert.equal(sql('select assigned_to,assigned_by,assigned_at from lease_expiry_reviews'),before);
  assert.equal(sql('select source_id,live_source_id from lease_expiry_reviews'),revised.id+'|'+revised.id);
  assert.equal(sql('select source_id from lease_expiry_review_events'),revised.id);
  assert.equal(list().review.assigned_to,actor(4));
  assert.equal(list().details.area_sqm,1050);
  assert.equal(inbox(4).notifications.filter(n=>n.category==='lease_expiry_assignment' && !n.is_read).length,1);

  const first=list();
  const change={source_kind:'live',source_id:revised.id,expected_revision:first.review.revision,
    source_fingerprint:first.source_fingerprint,request_id:actor(18)};
  const batch=items=>JSON.parse(srv(`select lease_expiry_review_save('${actor(1)}','${JSON.stringify(items)}'::jsonb,'${actor(3)}')`));
  const missing={...change,source_id:'ffffffff-ffff-4fff-bfff-ffffffffffff',request_id:actor(19)};
  assert.throws(()=>batch([change,missing]),/F6_SOURCE_NOT_FOUND/);
  assert.equal(list().review.assigned_to,actor(4));
  assert.equal(inbox(3).unreadCount,0);
  batch([change]);
  batch([change]);
  assert.equal(list().review.assigned_to,actor(3));
  assert.equal(list().review.notes,'已电话核实');
  assert.equal(inbox(3).unreadCount,1);
  assert.equal(filtered(actor(3)).total,1);
}
