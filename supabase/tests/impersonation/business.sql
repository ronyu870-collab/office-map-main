-- Rollback-only checks on the isolated PostgreSQL fixture. Targets are offline.
begin;
insert into auth.users(id,email) values
  ('13000000-0000-4000-8000-000000000001','business-operator@example.invalid'),
  ('13000000-0000-4000-8000-000000000002','business-editor@example.invalid'),
  ('13000000-0000-4000-8000-000000000003','business-viewer@example.invalid'),
  ('13000000-0000-4000-8000-000000000004','business-admin@example.invalid');
insert into auth.sessions(id,user_id) values
  ('13000000-0000-4000-8000-000000000010','13000000-0000-4000-8000-000000000001');
insert into public.user_roles(user_id,role,session_id,chinese_name) values
  ('13000000-0000-4000-8000-000000000001','admin','13000000-0000-4000-8000-000000000011','操作员'),
  ('13000000-0000-4000-8000-000000000002','editor',null,'合成顾问'),
  ('13000000-0000-4000-8000-000000000003','viewer',null,'只读员工'),
  ('13000000-0000-4000-8000-000000000004','admin',null,'管理同事')
  on conflict(user_id) do update set role=excluded.role,session_id=excluded.session_id,chinese_name=excluded.chinese_name;
insert into public.standard_company_registry(canonical_name,normalized_name,source,visibility_scope,history_hits,last_verified_at) values
  ('海帆合成已核验有限公司','海帆合成已核验有限公司','manual_verified','shared',0,now()),
  ('海帆合成归档有限公司','海帆合成归档有限公司','historical_seed','admin_history',1,null);
insert into public.lease_expiry_reviews(source_kind,source_id,revision,status,notes,evidence_reference,source_snapshot,
  source_fingerprint,updated_by,assigned_to,assigned_by) values
  ('live','13000000-0000-4000-8000-000000000031',3,'missing_info','核实中的合成备注','原始凭据',
   '{"id":"13000000-0000-4000-8000-000000000031","company":"海帆合成已核验有限公司","building":"合成楼宇"}',
   repeat('a',32),'13000000-0000-4000-8000-000000000002','13000000-0000-4000-8000-000000000002','13000000-0000-4000-8000-000000000002');
set local request.jwt.claims='{"sub":"13000000-0000-4000-8000-000000000001","session_id":"13000000-0000-4000-8000-000000000010","role":"authenticated"}';
reset role;
update public.user_roles set phone='13000000000' where user_id='13000000-0000-4000-8000-000000000001';
set local role authenticated;
select public.bind_login_device_v1('13000000000');
reset role;

set local request.headers='{}';
update public.site_system_config set value=value || '{"lease_expiry":"role_based","company_lookup":"role_based"}' where key='module_flags';
set local role authenticated;
do $$
declare
  editor uuid := '13000000-0000-4000-8000-000000000002';
  viewer uuid := '13000000-0000-4000-8000-000000000003';
  manager uuid := '13000000-0000-4000-8000-000000000004';
  sid uuid;
  result jsonb;
begin
  begin
    perform public.impersonation_business_read_v1('company_registry','海帆合成');
    raise exception 'missing session accepted';
  exception when insufficient_privilege then null; end;
  sid := (public.impersonation_control_v1('start',editor,null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id')::uuid;
  perform set_config('request.headers',jsonb_build_object('x-colliers-impersonate-user',editor,
    'x-colliers-impersonate-session',sid)::text,true);
  result := public.impersonation_business_read_v1('company_registry','海帆合成');
  if result->'candidates' is distinct from '[{"canonicalName":"海帆合成已核验有限公司","verified":true}]'::jsonb
    then raise exception 'editor registry projection %',result; end if;
  result := public.impersonation_lease_expiry_v1('reviews',1,'live',editor::text,'海帆合成','saved');
  if result#>>'{items,0,assigned_name}' is distinct from '合成顾问'
    or result#>>'{items,0,review,status}' is distinct from 'missing_info'
    or result#>>'{items,0,review,notes}' is distinct from '核实中的合成备注'
    then raise exception 'offline review access %',result; end if;
  result := public.impersonation_lease_expiry_v1('reviews',1,'live','unassigned','海帆合成','saved');
  if result->'total' is distinct from '0'::jsonb then raise exception 'assignee filter ignored'; end if;
  result := public.impersonation_lease_expiry_v1('timeline',1,'live');
  if result->>'as_of' is distinct from (statement_timestamp() at time zone 'Asia/Shanghai')::date::text
    then raise exception 'timeline not scoped to today'; end if;
  if result->'can_assign' is distinct from 'false'::jsonb then raise exception 'assignment enabled'; end if;
  begin
    perform public.impersonation_lease_expiry_v1('reviews',1,'history');
    raise exception 'history leaked to editor';
  exception when insufficient_privilege then null; end;
  begin
    perform public.impersonation_business_read_v1('stacking_plan');
    raise exception 'operator stacking rights leaked to editor';
  exception when insufficient_privilege then null; end;
  sid := (public.impersonation_control_v1('switch',viewer,sid,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id')::uuid;
  begin
    perform public.impersonation_business_read_v1('company_registry','海帆合成');
    raise exception 'old session accepted after switch';
  exception when insufficient_privilege then null; end;
  perform set_config('request.headers',jsonb_build_object('x-colliers-impersonate-user',viewer,
    'x-colliers-impersonate-session',sid)::text,true);
  result := public.impersonation_business_read_v1('company_registry','海帆合成');
  if result->'candidates' is distinct from '[{"canonicalName":"海帆合成已核验有限公司"}]'::jsonb
    then raise exception 'viewer verification or archive exposure %',result; end if;
  begin
    perform public.impersonation_lease_expiry_v1('timeline',1,'live');
    raise exception 'viewer read disabled module';
  exception when insufficient_privilege then null; end;
  sid := (public.impersonation_control_v1('switch',manager,sid,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid())->>'session_id')::uuid;
  perform set_config('request.headers',jsonb_build_object('x-colliers-impersonate-user',manager,
    'x-colliers-impersonate-session',sid)::text,true);
  result := public.impersonation_business_read_v1('stacking_plan');
  if result->>'target_user_id' is distinct from manager::text then raise exception 'wrong stacking identity'; end if;
  perform public.impersonation_lease_expiry_v1('reviews',1,'history');
  result := public.impersonation_business_read_v1('company_registry','海帆合成');
  if jsonb_array_length(result->'candidates') is distinct from 2 then raise exception 'missing company history'; end if;
  if has_function_privilege(current_user,'public.lease_expiry_review_save(uuid,jsonb,uuid)','execute') or
    has_function_privilege(current_user,'public.confirm_standard_company_registry_v1(uuid,uuid,text,text,text,text,text)','execute')
    then raise exception 'browser has write access'; end if;
  perform public.impersonation_control_v1('end',manager,sid);
end $$;
rollback;
