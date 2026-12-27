-- Run after EACH pass, before earlier migrations can mask a missing guard.
begin;
do $$
declare f regprocedure; grantee text;
begin
  if exists(select from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('private','public') and c.relkind in ('r','p')
      and (left(c.relname,6)='pitch_' or c.relname in
        ('lease_transaction_drafts','quarterly_draft_history','quarterly_submission_provenance',
         'user_roles','audit_operation_receipts','audit_logs'))
      and has_any_column_privilege('authenticated',c.oid,'SELECT') and
        (not c.relrowsecurity or not exists(select from pg_policy p where p.polrelid=c.oid and not p.polpermissive
          and p.polcmd='r' and p.polname='simulation_owner_guard'))) then
    raise exception 'Missing restrictive owner policy';
  end if;
  if not exists(select from public.admin_issues where title='legacy confirmed' and user_id='16100000-0000-4000-8000-000000000001')
    or exists(select from public.admin_issues where title='legacy ambiguous' and user_id is not null) then
    raise exception 'Unsafe historical feedback attribution';
  end if;
  if (select count(*) from private.retired_supply_assignments
      where future_supply_id='16200000-0000-4000-8000-000000000003')<>1
    or not exists(select from private.retired_supply_assignments
      where future_supply_id='16200000-0000-4000-8000-000000000003'
        and jsonb_array_length(assignment_rows)=2
        and (assignment_rows->0->>'record_year')::int=active_year
        and (assignment_rows->0->>'record_quarter')::int=active_quarter
        and (assignment_rows->1->>'record_year')::int=active_year+1)
    or (select count(*) from public.future_supply_assignments
      where user_id='16200000-0000-4000-8000-000000000001')<>2
    or not exists(select from public.future_supply_assignments a cross join private.active_submission_period_v1() p
       where a.future_supply_id='16200000-0000-4000-8000-000000000003' and a.record_year=p.submission_year-1)
    or not exists(select from public.future_supply_assignments
       where future_supply_id='16200000-0000-4000-8000-000000000004')
    then raise exception 'Legacy conversion over-released or failed to archive the active range exactly once'; end if;
  foreach f in array array['private.ledger_source_v1()'::regprocedure,
      'private.pitch_personal_org(uuid,uuid)'::regprocedure] loop
    if has_function_privilege('candidate_backup',f,'EXECUTE') then raise exception 'Backup access to %',f; end if;
    foreach grantee in array array['anon','authenticated','service_role'] loop
      if not has_function_privilege(grantee,f,'EXECUTE') then raise exception 'Missing grant to % on %',grantee,f; end if;
    end loop;
  end loop;
  if not exists (select from pg_trigger where tgrelid='public.quarterly_research_drafts'::regclass
      and tgfoid='private.reject_impersonation_writes_v1()'::regprocedure and tgenabled='O') then
    raise exception 'Missing impersonation write guard on the new quarterly drafts table';
  end if;
  foreach f in array array[
    'public.unified_permission_context()'::regprocedure,
    'public.admin_buildings_read_v1(boolean,uuid)'::regprocedure,
    'public.admin_save_building_v1(text,jsonb)'::regprocedure,
    'private.resolve_unified_role_permission(text)'::regprocedure,
    'public.assign_projects_v1(text,uuid[],uuid,int,int,jsonb)'::regprocedure,
    'public.admin_user_assignment_impact_v1(uuid)'::regprocedure,
    'public.offboard_user_and_release_assignments_v1(uuid,text,text,jsonb)'::regprocedure,
    'public.admin_building_enrichment_review_v1(uuid,text,text[],jsonb,text,jsonb)'::regprocedure,
    'public.admin_claim_user_profile_v1(uuid,uuid,text,text)'::regprocedure,
    'public.admin_save_user_profile_v1(uuid,uuid,jsonb)'::regprocedure,
    'public.admin_revoke_login_v1(uuid)'::regprocedure,
    'public.bind_login_device_v1(text)'::regprocedure,
    'public.unbind_login_device_v1()'::regprocedure,
    'public.impersonation_control_v1(text,uuid,uuid,bigint,uuid)'::regprocedure,
    'public.impersonation_feedback_thread_v1(uuid)'::regprocedure,
    'public.impersonation_business_read_v1(text,text)'::regprocedure,
    'public.release_quarterly_research_v1(text,timestamptz,timestamptz,text)'::regprocedure,
    'public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[],text[],uuid,text)'::regprocedure
  ] loop
    if not has_function_privilege('authenticated',f,'EXECUTE') or has_function_privilege('anon',f,'EXECUTE')
        or has_function_privilege('service_role',f,'EXECUTE') then
      raise exception 'Incorrect authenticated grants on %',f;
    end if;
  end loop;
  foreach f in array array[
    'private.archive_entered_supply_v1(uuid,uuid)'::regprocedure,
    'public.post_market_message(uuid,jsonb,bigint)'::regprocedure,
    'private.guard_building_delete_links_v1()'::regprocedure,
    'private.close_expired_impersonations_v1()'::regprocedure,
    'public.assign_projects_v1(text,uuid[],uuid,int,int)'::regprocedure,
    'public.offboard_user_and_release_assignments_v1(uuid,text,text)'::regprocedure,
    'public.admin_building_enrichment_review_v1(uuid,text,text[],jsonb,text)'::regprocedure,
    'private.quarterly_metrics_fingerprint_v1(int,int)'::regprocedure,
    'public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[])'::regprocedure
  ] loop
    if has_function_privilege('authenticated',f,'EXECUTE') or has_function_privilege('anon',f,'EXECUTE') then
      raise exception 'Unprotected helper or obsolete overload %',f;
    end if;
  end loop;
  foreach f in array array[
    'private.lease_expiry_list_v2(uuid,date,integer,text,text,text,boolean,text)'::regprocedure,
    'private.lease_expiry_context_list(uuid,date,integer,text,boolean,text)'::regprocedure,
    'public.admin_profile_claim_cleanup_v1(uuid,uuid,boolean)'::regprocedure,
    'public.post_market_message(uuid,jsonb,bigint,uuid)'::regprocedure,
    'private.ai_control_manage(uuid,uuid,text,jsonb)'::regprocedure,
    'public.impersonation_history_read_v1(uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure
  ] loop
    if has_function_privilege('authenticated',f,'EXECUTE') or has_function_privilege('anon',f,'EXECUTE')
        or not has_function_privilege('service_role',f,'EXECUTE') then
      raise exception 'Incorrect service grants on %',f;
    end if;
  end loop;
end $$;
-- Only synthetic rows in this rolled-back rehearsal. A hidden relationship
-- must never be cascade-deleted by the grid, while an empty row is removable.
do $$
declare
  master uuid:=gen_random_uuid(); subject uuid:=gen_random_uuid(); empty_id uuid:=gen_random_uuid();
  candidate uuid;
begin
  insert into public.buildings(id,name,grade) values
    (master,'合成来源楼','A'),(subject,'合成调研楼','A'),(empty_id,'合成空档楼','A');
  insert into public.building_field_provenance(building_id,field_key) values (master,'owner');
  insert into private.ai_public_research_subjects(building_id,public_name,public_city,change_reference)
    values (subject,'合成调研楼','北京','local integration test');
  foreach candidate in array array[master,subject] loop
    begin
      delete from public.buildings where id=candidate;
      raise exception 'Building with hidden dependencies was removed';
    exception when foreign_key_violation then
      if sqlerrm not like '该楼宇仍有关联记录%' then raise; end if;
    end;
  end loop;
  delete from public.buildings where id=empty_id;
  if not found or not exists (select from public.building_field_provenance where building_id=master)
    or not exists (select from private.ai_public_research_subjects where building_id=subject)
  then raise exception 'Unexpected building deletion or missing relationship'; end if;
end $$;
rollback;
