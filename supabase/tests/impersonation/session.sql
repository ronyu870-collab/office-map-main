begin;
insert into auth.users(id,email) values
('00000000-0000-4000-8000-000000000001','operator@synthetic.invalid'),
('00000000-0000-4000-8000-000000000002','employee@synthetic.invalid'),
('00000000-0000-4000-8000-000000000003','viewer@synthetic.invalid');
insert into auth.sessions(id,user_id) values
('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001'),
('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000002');
insert into public.user_roles(user_id,role,session_id,chinese_name) values
('00000000-0000-4000-8000-000000000001','admin','00000000-0000-4000-8000-000000000021','测试管理员'),
('00000000-0000-4000-8000-000000000002','editor',null,'测试编辑'),
('00000000-0000-4000-8000-000000000003','viewer',null,'测试查看')
on conflict(user_id) do update set role=excluded.role,session_id=excluded.session_id,chinese_name=excluded.chinese_name;
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000011","role":"authenticated"}';
reset role;
update public.user_roles set phone='13000000000' where user_id='00000000-0000-4000-8000-000000000001';
set local role authenticated;
select public.bind_login_device_v1('13000000000');

do $$
declare
  employee uuid := '00000000-0000-4000-8000-000000000002';
  viewer uuid := '00000000-0000-4000-8000-000000000003';
  sid uuid;
  sid2 uuid;
  h jsonb;
begin
  if public.impersonation_readonly_v1() or not private.is_admin() then raise exception 'admin blocked before starting'; end if;
  sid := (public.impersonation_control_v1('start',employee,null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id')::uuid;
  if sid is null or not public.impersonation_readonly_v1() then raise exception 'missing session'; end if;
  begin
    perform public.impersonation_control_v1('start',viewer,null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid());
    raise exception 'double start succeeded';
  exception when serialization_failure then null; end;
  begin
    update public.user_roles set role='viewer' where user_id=employee;
    raise exception 'write with missing headers succeeded';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_target_v1();
    raise exception 'omitted headers accepted';
  exception when insufficient_privilege then null; end;
  h := jsonb_build_object('x-colliers-impersonate-user',employee,'x-colliers-impersonate-session',sid);
  perform set_config('request.headers',h::text,true);
  if public.impersonation_target_v1() is distinct from employee or private.is_admin()
    or public.unified_permission_context()->>'role' is distinct from 'editor'
    or private.has_unified_permission('business_write') or not private.has_unified_permission('business_read')
    then raise exception 'bad projection'; end if;
  begin
    update public.quarterly_research_drafts set title='blocked' where false;
    raise exception 'Draft writes were not rejected at statement level';
  exception when insufficient_privilege then
    if sqlerrm <> 'IMPERSONATION_READ_ONLY' then raise; end if;
  end;
  begin
    perform public.admin_user_assignment_impact_v1(employee);
    raise exception 'Simulated user saw assignment impact';
  exception when insufficient_privilege then null; end;
  if jsonb_array_length(public.impersonation_control_v1('directory',null,sid)->'users') < 1 then raise exception 'directory unavailable'; end if;
  begin
    insert into public.audit_logs(user_id,action_type) values(auth.uid()::text,'impersonate_start');
    raise exception 'forged audit succeeded';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_control_v1('switch',gen_random_uuid(),sid,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid());
    raise exception 'unknown target accepted';
  exception when insufficient_privilege then null; end;
  if public.impersonation_target_v1() is distinct from employee then raise exception 'failed switch changed session'; end if;
  sid2 := (public.impersonation_control_v1('switch',viewer,sid,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id')::uuid;
  if sid2 is null or sid2=sid then raise exception 'switch failed'; end if;
  begin
    perform public.impersonation_target_v1();
    raise exception 'stale headers accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_control_v1('end',employee,sid);
    raise exception 'stale exit accepted';
  exception when serialization_failure then null; end;
  perform set_config('request.headers',jsonb_build_object('x-colliers-impersonate-user',viewer,'x-colliers-impersonate-session',sid2)::text,true);
  if public.impersonation_target_v1() is distinct from viewer then raise exception 'switch read failed'; end if;
  perform public.impersonation_control_v1('end',viewer,sid2);
  perform public.impersonation_control_v1('end',viewer,sid2);
  if not public.impersonation_readonly_v1() then raise exception 'stale headers no longer protected'; end if;
  perform set_config('request.headers','{}',true);
  if public.impersonation_readonly_v1() or not private.is_admin() then raise exception 'admin did not recover'; end if;
end $$;
reset role;
do $$
begin
  if (select count(*) from public.audit_logs where auth_session_id='00000000-0000-4000-8000-000000000011'
    and action_type in ('impersonate_start','impersonate_end')) <> 4 then raise exception 'mispaired receipts'; end if;
  if (select count(*) from public.audit_logs where details->>'reason'='switch' and auth_session_id='00000000-0000-4000-8000-000000000011') <> 1 then raise exception 'missing switch receipt'; end if;
end $$;
do $$ begin
  if exists(select from private.impersonation_sessions where login_id='00000000-0000-4000-8000-000000000011'
      and abs(extract(epoch from (expires_at-started_at))-1800)>1) then
    raise exception 'Unexpected simulation lifetime';
  end if;
end $$;
-- A receipt failure after ending the old session must roll back both changes.
create function pg_temp.fail_impersonation_receipt() returns trigger language plpgsql as $$
begin
  if new.action_type='impersonate_start' and new.details ? 'previous_session_id' then
    raise exception 'synthetic receipt failure' using errcode='23514';
  end if;
  return new;
end $$;
create trigger t13_receipt_failure before insert on public.audit_logs
  for each row execute function pg_temp.fail_impersonation_receipt();

set local role authenticated;
do $$
declare
  employee uuid := '00000000-0000-4000-8000-000000000002';
  viewer uuid := '00000000-0000-4000-8000-000000000003';
  sid uuid := (public.impersonation_control_v1('start',employee,null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id')::uuid;
begin
  begin
    perform public.impersonation_control_v1('switch',viewer,sid,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid());
    raise exception 'partial switch committed';
  exception when check_violation then null; end;
  if public.impersonation_control_v1('current',employee,sid)->>'role' is distinct from 'editor'
    then raise exception 'receipt failure lost previous binding'; end if;
  perform set_config('request.headers',jsonb_build_object('x-colliers-impersonate-user',employee,
    'x-colliers-impersonate-session',sid)::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',employee,'session_id','00000000-0000-4000-8000-000000000012')::text,true);
  begin
    perform public.impersonation_target_v1();
    raise exception 'another login used the original binding';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_control_v1('end',employee,sid);
    raise exception 'another login closed the original binding';
  exception when serialization_failure then null; end;
  perform set_config('request.jwt.claims','{}',true);
  perform set_config('request.headers','{}',true);
  if not public.impersonation_readonly_v1() then raise exception 'missing identity allowed writes'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',employee,'session_id','00000000-0000-4000-8000-000000000011')::text,true);
  if not public.impersonation_readonly_v1() then raise exception 'mismatched login allowed writes'; end if;
  begin
    update public.user_roles set session_id=null where user_id=employee;
    raise exception 'unbound login was able to update its device';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims','{}',true);
end $$;
reset role;
-- Apply real account changes from an independent fixture context.
update auth.users set raw_app_meta_data='{"must_change_password":true}'::jsonb
  where id='00000000-0000-4000-8000-000000000002';
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000011","role":"authenticated"}';
do $$
begin
  begin
    perform public.impersonation_control_v1('current');
    raise exception 'password-only account projection remained active';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set local request.jwt.claims='{}';
update auth.users set raw_app_meta_data='{}'::jsonb where id='00000000-0000-4000-8000-000000000002';
update public.user_roles set role='viewer' where user_id='00000000-0000-4000-8000-000000000002';
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000011","role":"authenticated"}';
do $$
begin
  if public.impersonation_control_v1('current')->>'role' is distinct from 'viewer' then
    raise exception 'role change was cached';
  end if;
end $$;
reset role;
set local request.jwt.claims='{}';
update private.impersonation_sessions
   set started_at = clock_timestamp() - interval '31 minutes', expires_at = clock_timestamp() - interval '1 minute'
 where ended_at is null and login_id='00000000-0000-4000-8000-000000000011';
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000011","role":"authenticated"}';
do $$
declare pair jsonb := public.impersonation_control_v1('binding');
begin
  if pair->>'session_id' is null or pair ? 'email' or pair ? 'permissions' then raise exception 'invalid exit binding'; end if;
  begin
    perform public.impersonation_control_v1('current');
    raise exception 'expired session still readable';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
begin
  if private.close_expired_impersonations_v1() <> 1 then raise exception 'expired session was not closed'; end if;
  if private.close_expired_impersonations_v1() <> 0 then raise exception 'duplicate expiry'; end if;
  if (select count(*) from public.audit_logs where details->>'reason'='timeout'
      and auth_session_id='00000000-0000-4000-8000-000000000011') <> 1 then raise exception 'missing timeout receipt'; end if;
  if exists(
    select from private.impersonation_sessions s
    left join public.audit_logs a on a.details->>'session_id'=s.session_id::text
    where s.login_id='00000000-0000-4000-8000-000000000011' group by s.session_id
    having count(*) filter (where a.action_type='impersonate_start') <> 1
       or count(*) filter (where a.action_type='impersonate_end') <> 1
  ) then raise exception 'each simulation must have exactly one receipt pair'; end if;
end $$;

-- An unscheduled installation can close an expired binding before the
-- management preflight, but never end an unexpired session via this action.
set local role authenticated;
select public.impersonation_control_v1('start','00000000-0000-4000-8000-000000000002',null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid());
do $$ begin
  if public.impersonation_control_v1('expire')->>'expired' is distinct from 'false'
    or not public.impersonation_readonly_v1() then raise exception 'closed active session prematurely'; end if;
end $$;
reset role;
update private.impersonation_sessions
   set started_at=clock_timestamp()-interval '31 minutes', expires_at=clock_timestamp()-interval '1 minute'
 where ended_at is null and login_id='00000000-0000-4000-8000-000000000011';
set local role authenticated;
do $$ begin
  if public.impersonation_control_v1('expire')->>'expired' is distinct from 'true' then raise exception 'expiry preflight failed'; end if;
  if public.impersonation_control_v1('expire')->>'expired' is distinct from 'false' or not private.is_admin()
    then raise exception 'repeated expiry or permission restoration failed'; end if;
end $$;
reset role;

-- An operator who is demoted while viewing an employee can recover the
-- binding and end precisely that simulation, but can no longer see data.
set local role authenticated;
select public.impersonation_control_v1('start','00000000-0000-4000-8000-000000000002',null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid());
reset role;
set local request.jwt.claims='{}';
update public.user_roles set role='viewer' where user_id='00000000-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000011","role":"authenticated"}';
do $$
declare pair jsonb := public.impersonation_control_v1('binding');
begin
  if pair->>'session_id' is null or (pair-'session_id'-'user_id'-'operation_seq') <> '{}' then raise exception 'unexpected recovery metadata'; end if;
  begin
    perform public.impersonation_control_v1('current');
    raise exception 'demoted operator retained access';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_control_v1('end',auth.uid(),(pair->>'session_id')::uuid);
    raise exception 'foreign target closed';
  exception when serialization_failure then null; end;
  perform public.impersonation_control_v1('end',(pair->>'user_id')::uuid,(pair->>'session_id')::uuid);
  if public.impersonation_control_v1('binding')->>'session_id' is not null then raise exception 'demoted operator trapped'; end if;
end $$;
rollback;
