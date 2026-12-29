-- Require the guards on the first install, without rerunning T13's table scan.
do $$
declare relation text;
begin
  foreach relation in array array[
    'audit_outbox','workspace_drafts','workspace_draft_versions','workspace_draft_operations',
    'workspace_draft_conflicts','workspace_draft_files','workspace_submission_receipts',
    'lease_creation_receipts','pitch_v2_draft_snapshots','feedback_draft_receipts',
    'workspace_sync_minutes','workspace_sync_issues','oss_upload_intents'
  ] loop
    if not exists (select from pg_trigger where tgrelid=('private.'||relation)::regclass and tgenabled='O' and tgtype=62
        and tgfoid='private.reject_impersonation_writes_v1()'::regprocedure) then
      raise exception 'Missing read-only simulation guard on %',relation;
    end if;
  end loop;
  if not exists (select from pg_trigger where tgrelid='public.oss_operation_claims'::regclass and tgenabled='O' and tgtype=62
      and tgfoid='private.reject_impersonation_writes_v1()'::regprocedure)
      or has_table_privilege('authenticated','public.oss_operation_claims','SELECT')
      or has_table_privilege('anon','public.oss_operation_claims','INSERT') then
    raise exception 'Invalid storage lease scope';
  end if;
  if (select count(*) from pg_trigger where tgfoid='private.audit_critical_business_change()'::regprocedure
       and not tgisinternal and tgenabled='O') <> 16 then
    raise exception 'Expected all 16 business audit triggers';
  end if;
  if (select count(*) from pg_constraint where conrelid='public.lease_transactions'::regclass and convalidated
      and conname in ('lease_start_month_first_day','lease_start_unknown_excludes_month')) <> 2 then
    raise exception 'Missing lease month validation';
  end if;
  if position('private.assert_live_writer_v1' in pg_get_functiondef(
    'private.pitch_v2_draft_write(uuid,uuid,text,text,uuid,integer,jsonb,uuid)'::regprocedure))=0 then
    raise exception 'Missing live Pitch session guard';
  end if;
  if position('private.assert_live_writer_v1' in pg_get_functiondef(
    'public.pitch_v2_draft_restore(text,text,uuid,integer)'::regprocedure))=0 then
    raise exception 'Missing live Pitch restore guard';
  end if;
  if position('master_expected' in pg_get_functiondef(
    'public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text,text,boolean,jsonb)'::regprocedure))=0
    or position('null::text,false,null::jsonb' in pg_get_functiondef(
    'public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text)'::regprocedure))=0 then
    raise exception 'Missing master version or legacy override forwarder';
  end if;
end $$;

-- Exercise the real validators and the three-level receipt on a forced exit.
-- No fixture identity or primary key is shared with a previous replay.
begin;
create function pg_temp.reject_workspace_receipt() returns trigger language plpgsql as $$
begin
  if current_setting('fixture.audit_offline',true)='on' then
    if new.action_type='ADMIN_DATA_OPERATION' and new.details->>'operation'='update_role' then
      return null;
    elsif new.action_type in ('NOTIFICATIONS_READ','QUARTERLY_RESEARCH_DRAFT_CHANGE') then
      raise exception 'synthetic receipt interruption' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
create trigger reject_workspace_receipt before insert on public.audit_logs
  for each row execute function pg_temp.reject_workspace_receipt();
do $test$
declare
  owner_id uuid:=gen_random_uuid(); owner_login uuid:=gen_random_uuid();
  officer_id uuid:=gen_random_uuid(); officer_login uuid:=gen_random_uuid();
  editor_id uuid:=gen_random_uuid(); simulation uuid; binding jsonb; notice_id uuid; report_id uuid;
  request_key uuid; intent jsonb; payload jsonb; previous jsonb; issued jsonb;
begin
  insert into auth.users(id,email) values
    (owner_id,'simulation-owner@example.invalid'),(officer_id,'simulation-reviewer@example.invalid'),
    (editor_id,'simulation-editor@example.invalid');
  insert into auth.sessions(id,user_id) values (owner_login,owner_id),(officer_login,officer_id);
  insert into public.user_roles(user_id,role,session_id,chinese_name,phone) values
    (owner_id,'admin',gen_random_uuid(),'模拟会话发起人','13000000191'),
    (officer_id,'admin',gen_random_uuid(),'操作管理员','13000000192'),
    (editor_id,'editor',null,'模拟目标','13000000193')
    on conflict(user_id) do update set role=excluded.role,session_id=excluded.session_id,
      chinese_name=excluded.chinese_name,phone=excluded.phone;
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',owner_id,'session_id',owner_login,'role','authenticated')::text,true);
  perform public.bind_login_device_v1('13000000191');
  binding:=public.impersonation_control_v1('start',editor_id,null,
    (public.impersonation_control_v1('binding')->>'operation_seq')::bigint+1,gen_random_uuid());
  simulation:=(binding->>'session_id')::uuid;
  if simulation is null or not public.impersonation_readonly_v1()
      or private.workspace_allowed('admin','colliers-china') is not false then
    raise exception 'Draft access must be closed during simulation';
  end if;
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',officer_id,'session_id',officer_login,'role','authenticated')::text,true);
  perform public.bind_login_device_v1('13000000192');
  perform public.admin_revoke_login_v1(owner_id);
  if (select count(*) from public.audit_logs a where a.action_type in ('impersonate_start','impersonate_end')
      and a.user_id=owner_id::text and a.auth_session_id=owner_login and a.target_id=editor_id::text
      and a.event_id=a.action_type||':'||simulation::text and a.details->>'session_id'=simulation::text
      and not (a.details ?| array['admin_email','target_email','auth_session_id','device_id'])
      and (a.action_type='impersonate_start' or a.details->>'reason'='revoked'))<>2 then
    raise exception 'Paired receipts must retain the original simulation owner';
  end if;
  begin
    insert into public.audit_logs(user_id,action_type,request_source,event_id,details)
      values(officer_id::text,'impersonate_end','server','invalid-receipt','{}');
    raise exception 'Unpaired simulation receipt accepted';
  exception when insufficient_privilege then null;
  end;

  -- Exercise the actual main writers after the upgrade. A suppressed account
  -- receipt must roll the role back, while an ordinary event failure must
  -- not undo marking an inbox item as read or editing an unpublished report.
  insert into public.user_notifications(user_id,category,title,target_href,source_scope)
    values(officer_id,'admin_feedback','管理提醒','/admin','shared') returning id into notice_id;
  perform set_config('fixture.audit_offline','on',true);
  set local role authenticated;
  begin
    perform public.admin_update_user_role_v1(editor_id,'viewer','editor');
    raise exception 'Missing role receipt accepted';
  exception when raise_exception then
    if sqlerrm<>'AUDIT_RECEIPT_MISSING' then raise; end if;
  end;
  perform public.user_inbox_v1(notice_id);
  update public.quarterly_research_drafts set title='合并验收草稿' where quarter_key='2026Q4'
    returning id into report_id;
  reset role;
  if report_id is null or not exists(select from public.quarterly_research_drafts
      where id=report_id and title='合并验收草稿' and visibility='draft')
    or not exists(select from public.user_roles where user_id=editor_id and role='editor')
    or not exists(select from public.user_notifications where id=notice_id and is_read) then
    raise exception 'Main writer lost a business update or changed a protected role';
  end if;
  perform set_config('fixture.audit_offline','off',true);
  set local role authenticated;
  perform public.admin_update_user_role_v1(editor_id,'viewer','editor');
  update public.quarterly_research_drafts set commentary_markdown='核实内容不应入审计' where id=report_id;
  reset role;
  if not exists(select from public.audit_logs where user_id=officer_id::text and target_id=editor_id::text
      and action_type='ADMIN_DATA_OPERATION' and details->>'operation'='update_role')
    or (select count(*) from public.audit_logs where user_id=officer_id::text and target_id=report_id::text
      and action_type='QUARTERLY_RESEARCH_DRAFT_CHANGE' and details->>'operation'='UPDATE'
      and details->>'quarter_key'='2026Q4' and details->'editorial_changed'='true'::jsonb
      and details->'data_changed'='false'::jsonb and details->'cover_changed'='false'::jsonb
      and details::text not like '%核实内容不应入审计%' and old_values is null and new_values is null)<>1 then
    raise exception 'Missing restored role receipt or report change metadata';
  end if;
  -- Check the real mainline lease view, login guards and audit functions with
  -- both generations of clients. The idempotency key survives a date spelling
  -- change, but cannot be reused for a different month.
  set local timezone='Asia/Shanghai';
  insert into public.industry_classification(industry_level1,sub_industry) values('历史分类','保留');
  request_key:=gen_random_uuid();
  intent:=jsonb_build_object('owner_id',officer_id,'operation_id',request_key,'draft_id','new:'||request_key);
  payload:=jsonb_build_object('company','合并回放成交','new_building','本地验收楼宇','submitter_id',officer_id,
    'transaction_year',2026,'transaction_quarter','Q4','industry','历史分类','sub_industry','保留');
  set local role authenticated;
  previous:=public.submit_lease_transaction_draft_v1(payload,intent);
  if previous->>'id' is null or previous->>'industry' is distinct from '历史分类'
    or previous->>'lease_start_month' is not null or previous->>'is_lease_start_unknown' is distinct from 'false'
    or not (previous @> '{"is_manual_building":false,"is_manual_old_building":false,"is_face_rent_estimated":false,"is_effective_rent_estimated":false}'::jsonb)
    or public.submit_lease_transaction_draft_v1(payload,intent)->>'id' is distinct from previous->>'id' then
    raise exception 'Legacy creation failed on the combined schema';
  end if;
  issued:=public.revise_lease_transaction_v1((previous->>'id')::uuid,(previous->>'updated_at')::timestamptz,
    '{"lease_start_month":"2027-03","is_lease_start_unknown":false}'::jsonb,'核实起租年月','month-'||request_key);
  if issued->>'id' is null or issued->>'lease_start_month' is distinct from '2027-03-01'
    or issued->>'industry' is distinct from '历史分类' or issued->>'sub_industry' is distinct from '保留'
    or public.revise_lease_transaction_v1((previous->>'id')::uuid,(previous->>'updated_at')::timestamptz,
      '{"lease_start_month":"2027-03-01","is_lease_start_unknown":false}'::jsonb,'核实起租年月','month-'||request_key)
      ->>'id' is distinct from issued->>'id' then
    raise exception 'Month normalization or replay changed the existing industry';
  end if;
  begin
    perform public.revise_lease_transaction_v1((issued->>'id')::uuid,(issued->>'updated_at')::timestamptz,
      '{"lease_start_month":"2027-03-02","is_lease_start_unknown":false}'::jsonb,'日期测试','date-'||request_key);
    raise exception 'Non-first day accepted';
  exception when invalid_parameter_value then
    if sqlerrm<>'INVALID_LEASE_START_PAIR' then raise; end if;
  end;
  request_key:=gen_random_uuid();
  intent:=jsonb_build_object('owner_id',officer_id,'operation_id',request_key,'draft_id','new:'||request_key);
  payload:=payload||'{"lease_start_month":"2027-07","is_lease_start_unknown":false}'::jsonb;
  previous:=public.submit_lease_transaction_draft_v1(payload,intent);
  if previous->>'id' is null or previous->>'industry' is not null or previous->>'sub_industry' is not null
    or previous->>'lease_start_month' is distinct from '2027-07-01'
    or public.submit_lease_transaction_draft_v1(payload||'{"lease_start_month":"2027-07-01"}'::jsonb,intent)
      ->>'id' is distinct from previous->>'id' then
    raise exception 'Month-aware creation or replay diverged on the combined schema';
  end if;
  reset role;
  if (select count(*) from public.lease_transactions where company='合并回放成交' and record_status='active')<>2
    or (select count(*) from private.lease_creation_receipts where actor_id=officer_id)<>2 then
    raise exception 'Combined lease workflow issued a duplicate row or receipt';
  end if;
end $test$;
rollback;
