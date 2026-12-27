-- Run after EACH pass, before earlier migrations can mask a missing guard.
begin;
do $$
declare f regprocedure;
begin
  if not exists (select from pg_trigger where tgrelid='public.quarterly_research_drafts'::regclass
      and tgfoid='private.reject_impersonation_writes_v1()'::regprocedure and tgenabled='O') then
    raise exception 'Missing impersonation write guard on the new quarterly drafts table';
  end if;
  foreach f in array array[
    'public.assign_projects_v1(text,uuid[],uuid,int,int,jsonb)'::regprocedure,
    'public.admin_user_assignment_impact_v1(uuid)'::regprocedure,
    'public.offboard_user_and_release_assignments_v1(uuid,text,text,jsonb)'::regprocedure,
    'public.admin_building_enrichment_review_v1(uuid,text,text[],jsonb,text,jsonb)'::regprocedure,
    'public.impersonation_control_v1(text,uuid,uuid)'::regprocedure,
    'public.impersonation_feedback_thread_v1(uuid)'::regprocedure,
    'public.impersonation_business_read_v1(text,text)'::regprocedure,
    'public.release_quarterly_research_v1(text,timestamptz,timestamptz,text)'::regprocedure,
    'public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[],text[])'::regprocedure
  ] loop
    if not has_function_privilege('authenticated',f,'EXECUTE') or has_function_privilege('anon',f,'EXECUTE')
        or has_function_privilege('service_role',f,'EXECUTE') then
      raise exception 'Incorrect authenticated grants on %',f;
    end if;
  end loop;
  foreach f in array array[
    'private.guard_building_delete_links_v1()'::regprocedure,
    'private.close_expired_impersonations_v1()'::regprocedure,
    'public.assign_projects_v1(text,uuid[],uuid,int,int)'::regprocedure,
    'public.offboard_user_and_release_assignments_v1(uuid,text,text)'::regprocedure,
    'public.admin_building_enrichment_review_v1(uuid,text,text[],jsonb,text)'::regprocedure,
    'public.apply_quarterly_review_v1(int,int,text,uuid,text,uuid[],uuid[])'::regprocedure
  ] loop
    if has_function_privilege('authenticated',f,'EXECUTE') or has_function_privilege('anon',f,'EXECUTE') then
      raise exception 'Unprotected helper or obsolete overload %',f;
    end if;
  end loop;
  foreach f in array array[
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
