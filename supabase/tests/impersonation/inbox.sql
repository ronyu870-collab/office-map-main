-- Isolated PostgreSQL fixture after 01 + 02. No external services, all rows roll back.
begin;

insert into auth.users(id,email) values
  ('13000000-0000-4000-8000-000000000001','t13-admin@example.invalid'),
  ('13000000-0000-4000-8000-000000000002','t13-editor@example.invalid'),
  ('13000000-0000-4000-8000-000000000003','t13-viewer@example.invalid');
insert into auth.sessions(id,user_id) select id,id from auth.users where id::text like '13000000-0000-4000-8000-%';
insert into public.user_roles(user_id,role,session_id) values
  ('13000000-0000-4000-8000-000000000001','admin','13000000-0000-4000-8000-000000000011'),
  ('13000000-0000-4000-8000-000000000002','editor','13000000-0000-4000-8000-000000000012'),
  ('13000000-0000-4000-8000-000000000003','viewer',null)
on conflict (user_id) do update set role=excluded.role,session_id=excluded.session_id;

insert into public.app_settings(key,value,updated_at) values
  ('current_submission_year','2026',now()),('current_submission_quarter','4',now())
on conflict (key) do update set value=excluded.value,updated_at=excluded.updated_at;
insert into public.buildings(id,name,is_active,project_type,tracking_scope,quarterly_reporting_enabled) values
  ('13000000-0000-4000-8000-000000000020','测试待交楼宇',true,'stock','tracked',true),
  ('13000000-0000-4000-8000-000000000021','已移出填报范围',true,'stock','tracked',false);
insert into public.building_assignments(building_id,project_name,user_id,user_name)
  select id,name,'13000000-0000-4000-8000-000000000002','编辑' from public.buildings
  where id::text like '13000000-0000-4000-8000-%';

insert into public.buildings(id,name,is_active,project_type,tracking_scope,quarterly_reporting_enabled) values
  ('13000000-0000-4000-8000-000000000022','管理员项目',true,'stock','tracked',true);
insert into public.building_assignments(building_id,project_name,user_id,user_name)
  values ('13000000-0000-4000-8000-000000000022','管理员项目','13000000-0000-4000-8000-000000000001','管理员');
insert into public.future_supplies(id,name,location_lat,location_lng)
  values ('13000000-0000-4000-8000-000000000023','员工未来供应',39.9,116.4);
insert into public.future_supply_assignments(future_supply_id,user_id,record_year,record_quarter)
  values ('13000000-0000-4000-8000-000000000023','13000000-0000-4000-8000-000000000002',2025,4);
insert into public.future_supply_submissions(future_supply_id,user_id,record_year,record_quarter)
  values ('13000000-0000-4000-8000-000000000023','13000000-0000-4000-8000-000000000002',2025,4);
insert into public.quarterly_submissions(building_id,user_id,user_name,record_year,record_quarter)
  select building_id,user_id::uuid,user_name,2025,4 from public.building_assignments
    where building_id in ('13000000-0000-4000-8000-000000000020','13000000-0000-4000-8000-000000000022');
insert into public.update_drafts(user_id,user_name,tab,record_year,record_quarter,draft_data)
  select id,email,'office',2026,4,'{}'::jsonb from auth.users
    where id in ('13000000-0000-4000-8000-000000000001','13000000-0000-4000-8000-000000000002');

insert into public.admin_issues(id,title,source,created_by,user_id,images) values
  ('13000000-0000-4000-8000-000000000031','员工反馈','user_feedback','t13-editor@example.invalid','13000000-0000-4000-8000-000000000002',array['issue.png']),
  ('13000000-0000-4000-8000-000000000032','同事反馈','user_feedback','t13-editor@example.invalid','13000000-0000-4000-8000-000000000003','{}'),
  ('13000000-0000-4000-8000-000000000033','内部事项','admin','t13-editor@example.invalid',null,'{}');
do $$ begin
  if (select count(*) from public.user_notifications where category='admin_feedback'
      and user_id='13000000-0000-4000-8000-000000000001'
      and target_href='/admin?section=operations&tab=feedback&issueId='||substring(dedupe_key from 10)) <> 2 then
    raise exception 'Feedback producer lost the issue link or notified on an internal issue';
  end if;
end $$;
update public.user_notifications set target_href='/admin?section=operations&tab=feedback'
  where dedupe_key='feedback:13000000-0000-4000-8000-000000000032';
insert into public.admin_issue_comments(issue_id,content,created_by,is_admin,images,created_at) values
  ('13000000-0000-4000-8000-000000000031','编辑补充','t13-editor@example.invalid',false,'{}',now()-interval '3 days'),
  ('13000000-0000-4000-8000-000000000031','已修复','t13-admin@example.invalid',true,array['reply.png'],now()-interval '2 days');
insert into public.admin_issue_reads(issue_id,user_id,last_read_at) values
  ('13000000-0000-4000-8000-000000000031','13000000-0000-4000-8000-000000000002',now()-interval '71 hours'),
  ('13000000-0000-4000-8000-000000000031','13000000-0000-4000-8000-000000000001',now()-interval '1 day');

insert into public.messages(id,user_email,user_name,content,created_at,is_hidden)
  select 13000000+i,'t13-viewer@example.invalid','同事','动态'||i,now()+i*interval '1 second',i=104
  from generate_series(1,104) i;
update public.messages set reply_to_id=13000001 where id=13000103;
update public.messages set reply_to_id=13000104 where id=13000102;
insert into public.message_notifications(message_id,recipient_user_id)
  select 13000000+i,'13000000-0000-4000-8000-000000000002' from generate_series(1,101) i;
insert into public.message_notifications(message_id,recipient_user_id)
  values (13000102,'13000000-0000-4000-8000-000000000001'),
         (13000104,'13000000-0000-4000-8000-000000000002');
update public.user_notifications set created_at=now()-interval '1 day' where user_id='13000000-0000-4000-8000-000000000002';
insert into public.user_notifications(user_id,category,title,target_href,source_scope) values
  ('13000000-0000-4000-8000-000000000002','admin_feedback','管理提醒','/admin','shared'),
  ('13000000-0000-4000-8000-000000000002','admin_override','管理员历史','/admin','admin_history');
grant select,insert,update,delete on storage.objects to authenticated;
insert into storage.objects(bucket_id,name) values ('issue-images','admin/private.png');

update public.user_roles set phone='13000000000' where user_id='13000000-0000-4000-8000-000000000002';
-- Only auth.uid() can stamp new tickets; a current email holder cannot
-- access an earlier owner's thread, receipt, reply or reopen operation.
set local role authenticated;
set local request.jwt.claims='{"sub":"13000000-0000-4000-8000-000000000002","session_id":"13000000-0000-4000-8000-000000000002","role":"authenticated","email":"t13-editor@example.invalid"}';
select public.bind_login_device_v1('13000000000');
do $$
declare issue uuid:='13000000-0000-4000-8000-000000000032'; statement text; author uuid;
begin
  if exists(select from public.admin_issues where id=issue) then raise exception 'Email reassignment leaked ticket'; end if;
  foreach statement in array array[
    'select public.feedback_mark_read('''||issue||''')',
    'select public.feedback_reopen('''||issue||''')',
    'insert into public.admin_issue_comments(issue_id,content,created_by) values('''||issue||''',''denied'',''t13-editor@example.invalid'')',
    'insert into public.admin_issue_reads(issue_id,user_id) values('''||issue||''',auth.uid())',
    'insert into public.admin_issues(source,title,description,user_id) values(''user_feedback'',''denied'',''no'',gen_random_uuid())'
  ] loop
    begin
      execute statement;
      raise exception 'Accepted a foreign feedback operation';
    exception when insufficient_privilege then null; end;
  end loop;
  begin
    insert into public.admin_issues(source,title,description,created_by)
      values('user_feedback','synthetic new','typed text','forged@example.invalid') returning user_id into author;
    if author is distinct from auth.uid() then raise exception 'Wrong new owner'; end if;
    raise sqlstate 'Z1234';
  exception when sqlstate 'Z1234' then null; end;
end $$;
reset role;
set local request.jwt.claims='{}';
do $$ begin
  begin
    update public.admin_issues set user_id=gen_random_uuid() where id='13000000-0000-4000-8000-000000000031';
    raise exception 'Changed owner';
  exception when insufficient_privilege then null; end;
  begin
    update public.admin_issues set source='admin' where id='13000000-0000-4000-8000-000000000031';
    raise exception 'Relabelled ticket';
  exception when insufficient_privilege then null; end;
end $$;

-- A real administrator replies and closes the issue before starting the
-- simulation. Capture the post-reply state, including both users' receipts.
set local role authenticated;
set local request.jwt.claims='{"sub":"13000000-0000-4000-8000-000000000001","session_id":"13000000-0000-4000-8000-000000000001","role":"authenticated","email":"t13-admin@example.invalid"}';
reset role;
update public.user_roles set phone='13000000000' where user_id='13000000-0000-4000-8000-000000000001';
set local role authenticated;
select public.bind_login_device_v1('13000000000');

do $$ begin
  if (select count(*) from jsonb_array_elements(public.user_inbox_v1()->'notifications') n
      where n->>'target_href' in (
        '/admin?section=operations&tab=feedback&issueId=13000000-0000-4000-8000-000000000031',
        '/admin?section=operations&tab=feedback&issueId=13000000-0000-4000-8000-000000000032')) <> 2 then
    raise exception 'New or legacy feedback notification did not open the exact issue';
  end if;
  perform public.feedback_admin_reply('13000000-0000-4000-8000-000000000031','地图坐标已核实，今天的修复已经生效。','{}','resolved');
end $$;
reset role;
set local request.jwt.claims='{}';

create temporary view inbox_rows as
  select (select jsonb_agg(to_jsonb(r) order by issue_id,user_id) from public.admin_issue_reads r) as receipts,
         (select jsonb_agg(to_jsonb(r) order by id) from public.admin_issues r) as issues,
         (select jsonb_agg(to_jsonb(r) order by id) from public.admin_issue_comments r) as comments,
         (select jsonb_agg(to_jsonb(r) order by id) from public.messages r) as messages,
         (select jsonb_agg(to_jsonb(r) order by id) from public.user_notifications r) as notifications,
         (select jsonb_agg(to_jsonb(r) order by message_id,recipient_user_id) from public.message_notifications r) as mentions;
create temporary table untouched as select * from inbox_rows;

set local role authenticated;
set local request.jwt.claims='{"sub":"13000000-0000-4000-8000-000000000002","session_id":"13000000-0000-4000-8000-000000000002","role":"authenticated","email":"t13-editor@example.invalid"}';
do $$
begin
  perform set_config('fixture.employee_inbox',public.user_inbox_v1()::text,true);
  begin
    perform public.impersonation_feedback_list_v1();
    raise exception 'ordinary user obtained simulated feedback';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claims='{"sub":"13000000-0000-4000-8000-000000000001","session_id":"13000000-0000-4000-8000-000000000001","role":"authenticated","email":"t13-admin@example.invalid"}';

do $$
declare
  actor uuid := '13000000-0000-4000-8000-000000000002';
  other_actor uuid := '13000000-0000-4000-8000-000000000003';
  issue uuid := '13000000-0000-4000-8000-000000000031';
  session_id uuid;
  saved_headers text;
  feedback jsonb;
  thread jsonb;
  inbox jsonb;
  board jsonb;
  attempt text;
begin
  session_id := (public.impersonation_control_v1('start',actor,null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id')::uuid;
  saved_headers := jsonb_build_object('x-colliers-impersonate-user',actor,'x-colliers-impersonate-session',session_id)::text;
  perform set_config('request.headers',saved_headers,true);
  if (select count(*) from public.building_assignments) <> 2
    or exists(select from public.building_assignments where user_id<>actor::text)
    or (select count(*) from public.update_drafts) <> 1
    or not exists(select from public.update_drafts where user_id=actor)
    or (select count(*) from public.quarterly_submissions) <> 1
    or not exists(select from public.quarterly_submissions where user_id=actor)
    or not exists(select from public.future_supply_assignments where user_id=actor)
    or not exists(select from public.future_supply_submissions where user_id=actor)
    or exists(select from public.user_roles where user_id=actor)
    then raise exception 'quarterly notification did not project employee-only data'; end if;
  for iteration in 1..3 loop
    feedback := public.impersonation_feedback_list_v1();
    thread := public.impersonation_feedback_thread_v1(issue);
    if jsonb_array_length(feedback)<>1 or feedback#>>'{0,title}'<>'员工反馈' or feedback#>>'{0,images,0}'<>'issue.png'
      or feedback#>>'{0,has_unread_admin_activity}' is distinct from 'true'
      or (feedback#>>'{0,last_read_at}')::timestamptz is distinct from now()-interval '71 hours'
      or feedback#>>'{0,status}' is distinct from 'resolved'
      or not (thread->'comments' @> '[{"content":"地图坐标已核实，今天的修复已经生效。","is_admin":true}]'::jsonb)
      or not (thread->'comments' @> '[{"kind":"status_change","metadata":{"to":"resolved"}}]'::jsonb)
      or thread->>'last_read_at' is distinct from feedback#>>'{0,last_read_at}'
      or thread#>>'{comments,1,content}' is distinct from '已修复' or thread#>>'{comments,1,images,0}' is distinct from 'reply.png'
      then raise exception 'wrong feedback snapshot'; end if;

    inbox := public.impersonation_user_inbox_v1();
    if inbox is distinct from current_setting('fixture.employee_inbox')::jsonb
      or inbox->>'unreadCount' is distinct from '102' or jsonb_array_length(inbox->'notifications')<>30
      or inbox#>>'{notifications,0,quarter_buildings,0,name}' is distinct from '测试待交楼宇'
      or inbox#>>'{notifications,0,target_href}' is distinct from '/update?buildingId=13000000-0000-4000-8000-000000000020&kind=stock'
      or inbox::text ~ '管理员历史|管理提醒|已移出填报范围'
      then raise exception 'wrong inbox count, scope or quarter link: %, %',inbox->>'unreadCount',inbox#>'{notifications,0}'; end if;

    board := public.impersonation_market_board_v1(13000002);
    if board->>'unreadMentions' is distinct from '101' or jsonb_array_length(board->'messages')<>50
      or board#>>'{linkedMessage,content}' is distinct from '动态2' or board#>>'{parents,0,content}' is distinct from '动态1'
      or board::text like '%动态104%' then raise exception 'wrong board snapshot'; end if;
  end loop;

  if exists(select from public.admin_issues) or exists(select from public.admin_issue_comments)
    or exists(select from public.admin_issue_reads) or exists(select from public.user_notifications)
    or exists(select from public.message_notifications) or exists(select from storage.objects where bucket_id='issue-images')
    then raise exception 'operator data visible through a permissive policy'; end if;

  foreach attempt in array array[
    'select public.impersonation_feedback_thread_v1(''13000000-0000-4000-8000-000000000032'')',
    'select public.impersonation_feedback_thread_v1(''13000000-0000-4000-8000-000000000033'')',
    'select public.feedback_mark_read('''||issue||''')',
    'select public.feedback_open_thread('''||issue||''')',
    'select public.feedback_admin_reply('''||issue||''',''unexpected'')',
    'select public.user_inbox_v1(null,true)',
    'update public.message_notifications set read_at=now()',
    'update public.user_notifications set is_read=true,read_at=now()',
    'update public.admin_issue_reads set last_read_at=now()',
    'insert into public.admin_issues(title) values (''unexpected'')',
    'insert into public.admin_issue_comments(issue_id) values ('''||issue||''')',
    'insert into storage.objects(bucket_id,name) values (''issue-images'',''feedback/13000000-0000-4000-8000-000000000001/attempt.png'')'
  ] loop
    begin
      execute attempt;
      raise exception 'unexpected write/read: %', attempt;
    exception when insufficient_privilege then null; end;
  end loop;

  perform set_config('request.headers','{}',true);
  begin
    perform public.user_inbox_v1(null,true);
    raise exception 'operator fallback with missing headers';
  exception when insufficient_privilege then null; end;

  session_id := (public.impersonation_control_v1('switch',other_actor,session_id,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id')::uuid;
  perform set_config('request.headers',saved_headers,true);
  begin
    perform public.impersonation_user_inbox_v1();
    raise exception 'stale session still works after switch';
  exception when insufficient_privilege then null; end;
  perform set_config('request.headers',jsonb_build_object(
    'x-colliers-impersonate-user',other_actor,'x-colliers-impersonate-session',session_id)::text,true);
  feedback := public.impersonation_feedback_list_v1();
  if jsonb_array_length(feedback)<>1 or feedback#>>'{0,title}' is distinct from '同事反馈' or feedback#>>'{0,last_read_at}' is not null
    or public.impersonation_user_inbox_v1()->>'unreadCount' is distinct from '0'
    or public.impersonation_market_board_v1()->>'unreadMentions' is distinct from '0'
    or exists(select from public.building_assignments)
    or exists(select from public.update_drafts)
    or exists(select from public.quarterly_submissions)
    or exists(select from public.future_supply_assignments)
    or exists(select from public.future_supply_submissions)
    then raise exception 'cross-user data leaked'; end if;
  perform public.impersonation_control_v1('end',other_actor,session_id);
end $$;

reset role;
set local request.headers='{}';
do $$
begin
  if exists(select * from inbox_rows except select * from untouched) then
    raise exception 'employee or administrator data or receipts changed while reading';
  end if;
end $$;

-- A normal owner can still explicitly acknowledge a virtual quarter, a thread and all mentions.
set local role authenticated;
set local request.jwt.claims='{"sub":"13000000-0000-4000-8000-000000000002","session_id":"13000000-0000-4000-8000-000000000002","role":"authenticated","email":"t13-editor@example.invalid"}';
do $$
declare mention_id uuid;
begin
  select id into strict mention_id from public.user_notifications where dedupe_key='mention:13000001';
  if public.user_inbox_v1(mention_id)->>'unreadCount' is distinct from '101' then
    raise exception 'single mention acknowledgement failed'; end if;
end $$;
reset role;
do $$
begin
  if exists(select from public.user_notifications where user_id='13000000-0000-4000-8000-000000000002'
    and category='quarter_open') then raise exception 'ordinary mention created a quarter row'; end if;
end $$;
set local role authenticated;
do $$
declare quarter_id uuid := (current_setting('fixture.employee_inbox')::jsonb#>>'{notifications,0,id}')::uuid;
begin
  if public.user_inbox_v1(quarter_id)->>'unreadCount' is distinct from '100' then
    raise exception 'quarter acknowledgement did not persist'; end if;
  if public.user_inbox_v1(null,true)->>'unreadCount' is distinct from '0' then
    raise exception 'all-read action did not clear the ordinary inbox'; end if;
  if exists(select from public.message_notifications where read_at is null) then
    raise exception 'normal mention acknowledgement failed'; end if;
  if not exists(select from public.user_notifications where dedupe_key='mention:13000104' and not is_read)
    then raise exception 'all-read acknowledged a hidden message'; end if;
  if not exists(select from public.feedback_open_thread('13000000-0000-4000-8000-000000000031') where read_at is not null)
    then raise exception 'normal thread acknowledgement failed'; end if;
end $$;

-- The service-role send received before start must also fail if its RPC
-- executes after the same login has begun a simulation.
set local request.jwt.claims='{"sub":"13000000-0000-4000-8000-000000000001","session_id":"13000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$ begin perform public.impersonation_control_v1('start','13000000-0000-4000-8000-000000000002',null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid()); end $$;
reset role;
set local request.jwt.claims='{"role":"service_role"}';
set local role service_role;
do $$
declare
  admin_id uuid:='13000000-0000-4000-8000-000000000001';
  employee uuid:='13000000-0000-4000-8000-000000000002';
  parts jsonb:='[{"text":"消息发送测试"}]';
begin
  begin
    perform public.post_market_message(admin_id,parts,null,admin_id);
    raise exception 'in-flight message persisted in a simulation';
  exception when insufficient_privilege then null; end;
  begin
    perform public.post_market_message(admin_id,parts,null,employee);
    raise exception 'foreign login accepted';
  exception when insufficient_privilege then null; end;
  if public.post_market_message(employee,parts,null,employee) is null then raise exception 'independent login blocked'; end if;
end $$;
rollback;
