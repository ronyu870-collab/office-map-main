-- The fixtures deliberately retain old Auth rows, as Auth token refresh and
-- device rotation must not undo an administrative logout.
begin;
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); t uuid:=gen_random_uuid();
  login uuid:=gen_random_uuid(); replacement uuid:=gen_random_uuid(); op uuid:=gen_random_uuid();
  sid uuid; device uuid; revision uuid; claim uuid; args jsonb;
begin
  if has_column_privilege('authenticated','public.user_roles','session_id','UPDATE')
    or has_column_privilege('anon','public.user_roles','session_id','UPDATE')
    or not has_column_privilege('authenticated','public.user_roles','phone','UPDATE')
    or has_table_privilege('authenticated','private.login_device_bindings','UPDATE')
    or has_table_privilege('service_role','private.login_device_bindings','INSERT')
    or to_regprocedure('public.impersonation_control_v1(text,uuid,uuid)') is not null
    then raise exception 'Unsafe binding grants or legacy control'; end if;
  insert into auth.users(id,email) values(a,'account-a@example.invalid'),(b,'account-b@example.invalid'),
    (t,'employee-t@example.invalid');
  insert into auth.sessions(id,user_id) values(login,a),(b,b);
  insert into public.user_roles(user_id,role,phone) values
    (a,'admin','13000000000'),(b,'admin','13000000000'),(t,'editor','13000000000')
    on conflict(user_id) do update set role=excluded.role,phone=excluded.phone;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',login,'role','authenticated')::text,true);
  set local role authenticated;
  begin
    perform public.impersonation_control_v1('start',t,null,1,op);
    raise exception 'Unbound start was accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.bind_login_device_v1('13999999999');
    raise exception 'Phone mismatch issued a device';
  exception when insufficient_privilege then null; end;
  device:=public.bind_login_device_v1('13000000000');
  if device is distinct from public.bind_login_device_v1('13000000000') then raise exception 'Retry changed device'; end if;
  begin
    update public.user_roles set session_id=gen_random_uuid() where user_id=a;
    raise exception 'Device editable by user';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_control_v1('start',t);
    raise exception 'Legacy start accepted';
  exception when serialization_failure then null; end;
  -- Exit arrives before the start. Retrying either request is harmless.
  perform public.impersonation_control_v1('cancel',null,null,1,op);
  perform public.impersonation_control_v1('cancel',null,null,1,op);
  begin
    perform public.impersonation_control_v1('start',t,null,1,op);
    raise exception 'Late start revived a cancelled operation';
  exception when serialization_failure then null; end;
  op:=gen_random_uuid();
  sid:=(public.impersonation_control_v1('start',t,null,2,op)->>'session_id')::uuid;
  begin
    perform public.impersonation_control_v1('cancel',null,null,2,gen_random_uuid());
    raise exception 'Competing tab cancelled this start';
  exception when serialization_failure then null; end;
  perform public.impersonation_control_v1('cancel',null,null,2,op);
  sid:=(public.impersonation_control_v1('start',t,null,3,gen_random_uuid())->>'session_id')::uuid;
  begin
    perform public.impersonation_control_v1('cancel',null,null,2,op);
    raise exception 'Stale cancel closed a new start';
  exception when serialization_failure then null; end;
  begin
    perform public.impersonation_target_v1();
    raise exception 'Missing projection markers accepted';
  exception when insufficient_privilege then
    if sqlerrm <> 'IMPERSONATION_MISSING' then raise; end if;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'session_id',b,'role','authenticated')::text,true);
  perform public.bind_login_device_v1('13000000000');
  perform public.admin_revoke_login_v1(a);
  reset role;
  if (select count(*) from public.audit_logs where details->>'reason'='revoked'
    and action_type='impersonate_end' and details->>'session_id'=sid::text)<>1 then raise exception 'Missing revoke receipt'; end if;
  insert into auth.sessions(id,user_id,created_at) values(replacement,a,clock_timestamp()+interval '1 millisecond');
  set local role authenticated;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',replacement,'role','authenticated')::text,true);
  if public.bind_login_device_v1('13000000000')=device then raise exception 'Reused revoked device'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',login,'role','authenticated')::text,true);
  begin
    perform public.bind_login_device_v1('13000000000');
    raise exception 'Refreshed old JWT rebound itself';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_target_v1();
    raise exception 'Revoked login passed request guard';
  exception when insufficient_privilege then
    if sqlerrm <> 'LOGIN_REVOKED' then raise; end if;
  end;
  if public.unbind_login_device_v1() then raise exception 'Old logout cleared replacement'; end if;
  set local role service_role;
  if has_function_privilege('service_role','public.post_market_message(uuid,jsonb,bigint)','EXECUTE') then
    raise exception 'Unguarded market message RPC is callable'; end if;
  begin
    perform public.post_market_message(a,'[{"text":"迟到消息"}]'::jsonb,null,login);
    raise exception 'An in-flight message used a revoked login';
  exception when insufficient_privilege then null; end;
  set local role authenticated;
  begin
    perform public.impersonation_control_v1('start',t,null,1,gen_random_uuid());
    raise exception 'Old login borrowed new device';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_control_v1('switch',b,sid,4,gen_random_uuid());
    raise exception 'Revoked login switched';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_control_v1('current',t,sid);
    raise exception 'Revoked login could still read';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'session_id',replacement,'role','authenticated')::text,true);
  select profile_version into strict revision from public.user_roles where user_id=t;
  claim:=public.admin_claim_user_profile_v1(t,revision,'editor','employee-t@example.invalid');
  begin
    perform public.admin_claim_user_profile_v1(t,revision,'editor','employee-t@example.invalid');
    raise exception 'Two forms could edit Auth';
  exception when serialization_failure then null; end;
  args:=jsonb_build_object('phone','13100000000','role','editor','email','employee-t@example.invalid',
    'gender',null,'title',null,'chinese_name','合成员工','full_name',null,'internal_number',null);
  set local role service_role;
  if not public.admin_profile_claim_cleanup_v1(t,claim,false) or public.admin_profile_claim_cleanup_v1(t,claim,false)
    then raise exception 'Compensation was not exclusive'; end if;
  set local role authenticated;
  begin
    perform public.admin_save_user_profile_v1(t,claim,args);
    raise exception 'Late profile save committed during compensation';
  exception when serialization_failure then null; end;
  set local role service_role;
  if not public.admin_profile_claim_cleanup_v1(t,claim,true) then raise exception 'Unable to close claim'; end if;
  set local role authenticated;
  claim:=public.admin_claim_user_profile_v1(t,revision,'editor','employee-t@example.invalid');
  perform public.admin_save_user_profile_v1(t,claim,args);
  set local role service_role;
  if public.admin_profile_claim_cleanup_v1(t,claim,false) then raise exception 'Committed save was compensated'; end if;
  set local role authenticated;
  begin
    perform public.admin_claim_user_profile_v1(t,revision,'editor','employee-t@example.invalid');
    raise exception 'Stale profile version accepted';
  exception when serialization_failure then null; end;
  if not exists(select from public.user_roles where user_id=t and phone='13100000000' and profile_version<>revision) then
    raise exception 'Edited profile was lost'; end if;
  reset role;
end $$;
rollback;
