begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';

-- The same owner can be changed away and back. A value comparison alone is
-- insufficient, so issue a fresh revision on every master or brochure write.
create or replace function private.stamp_quarterly_master_version_v1()
returns trigger language plpgsql set search_path='' as $$
begin
  new.master_version := gen_random_uuid();
  return new;
end $$;
revoke all on function private.stamp_quarterly_master_version_v1() from public,anon,authenticated,service_role;
do $$
declare relation regclass;
begin
  foreach relation in array array['public.buildings'::regclass,'public.future_supplies'::regclass,
      'public.building_brochure_data'::regclass] loop
    execute format('alter table %s add column if not exists master_version uuid not null default gen_random_uuid()',relation);
    execute format('drop trigger if exists quarterly_master_revision on %s',relation);
    execute format('create trigger quarterly_master_revision before insert or update on %s
      for each row execute function private.stamp_quarterly_master_version_v1()',relation);
  end loop;
end $$;

-- Restores name their source and explicitly opt into a master change. Normal
-- edits and Excel imports bind each changed row to its own reviewed snapshot.
create or replace function public.submit_quarterly_admin_override_v1(
 p_request_id text,p_year int,p_quarter int,p_tab text,p_regular_rows jsonb,p_future_rows jsonb,p_reason text,
 p_restore_version_id text,p_sync_master boolean,p_expected_master jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.user_roles:=private.foundation_actor_v1(true);
 actor_name text:=coalesce(nullif(actor.chinese_name,''),nullif(actor.full_name,''),actor.user_id::text);
 payload jsonb:=jsonb_build_array(p_year,p_quarter,p_tab,p_regular_rows,p_future_rows,p_reason);
 prior private.quarterly_override_requests;
 v_kind integer; v_rows jsonb; v_id_key text; v_row jsonb; v_field text; v_number numeric; v_value text;
 entity uuid; title text; assigned uuid; assigned_name text; changed jsonb; master_synced jsonb; previous jsonb; saved jsonb;
 stamp timestamptz; receipt jsonb; item public.quarterly_submissions;
 current_master jsonb; current_brochure jsonb; historical jsonb;
 expected_master jsonb; sync_owner text; sync_pm text;
begin
 perform private.require_assignment_admin_v1();
 if nullif(trim(p_request_id),'') is null or length(p_request_id)>256 or p_tab is null or p_tab not in ('GradeA','GradeB','BP')
   then raise exception 'invalid_submission_request' using errcode='22023'; end if;
 if p_restore_version_id is not null then
   if nullif(btrim(p_restore_version_id),'') is null or p_sync_master is null
      or p_sync_master is distinct from (p_expected_master is not null) then
     raise exception 'invalid_restore_request' using errcode='22023';
   end if;
   -- The same request id may never be retried with a different synchronization choice.
   payload := payload || jsonb_build_array(p_restore_version_id,p_sync_master,p_expected_master);
 elsif p_sync_master is distinct from false or p_expected_master is not null then
   raise exception 'invalid_submission_request' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock_shared(71402,1);
 perform pg_advisory_xact_lock(hashtextextended('override:'||actor.user_id::text||p_request_id,0));
 select * into prior from private.quarterly_override_requests where actor_id=actor.user_id and request_id=p_request_id;
 if found then
   if prior.body is distinct from payload then raise exception 'submission_request_payload_mismatch' using errcode='22023'; end if;
   return prior.receipt;
 end if;
 if private.is_current_submission_period(p_year,p_quarter) is not true then
   raise exception 'submission_period_changed' using errcode='22023'; end if;
 if coalesce(p_regular_rows,'[]')='[]' and coalesce(p_future_rows,'[]')='[]' then
   raise exception 'empty_submission' using errcode='22023'; end if;
  if jsonb_typeof(coalesce(p_regular_rows, '[]'::jsonb)) <> 'array'
    or jsonb_typeof(coalesce(p_future_rows, '[]'::jsonb)) <> 'array' then
    raise exception using message = 'invalid_submission_payload', errcode = '22023';
  end if;
  if p_restore_version_id is not null and
     coalesce(jsonb_array_length(p_regular_rows),0) + coalesce(jsonb_array_length(p_future_rows),0) <> 1 then
    raise exception 'invalid_restore_request' using errcode='22023';
  end if;
  for v_kind in 0..1 loop
    v_rows := case when v_kind = 0 then coalesce(p_regular_rows, '[]'::jsonb)
      else coalesce(p_future_rows, '[]'::jsonb) end;
    v_id_key := case when v_kind = 0 then 'building_id' else 'future_supply_id' end;
    for v_row in select value from jsonb_array_elements(v_rows) loop
      if jsonb_typeof(v_row) <> 'object' or v_row->>v_id_key is null then
        raise exception using message = 'invalid_submission_row', errcode = '22023';
      end if;
      begin
        perform (v_row->>v_id_key)::uuid;
      exception when invalid_text_representation then
        raise exception using message = 'invalid_submission_row_id', errcode = '22023';
      end;
      foreach v_field in array array['total_area', 'vacant_area', 'vacancy_rate',
        'asking_rent', 'management_fee', 'face_rent', 'rent_free_period', 'net_effective_rent'] loop
        if v_row->v_field is null or v_row->v_field = 'null'::jsonb then continue; end if;
        v_value := trim(v_row->>v_field);
        if jsonb_typeof(v_row->v_field) not in ('number', 'string')
          or v_value !~ '^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$' then
          raise exception using message = 'invalid_submission_numeric:' || v_field, errcode = '22023';
        end if;
        begin
          v_number := v_value::numeric;
        exception when numeric_value_out_of_range or invalid_text_representation then
          raise exception using message = 'invalid_submission_numeric:' || v_field, errcode = '22023';
        end;
        if v_number < 0
          or (v_field = 'vacancy_rate' and v_number > 100)
          or (v_field = 'rent_free_period' and v_number > 36) then
          raise exception using message = 'invalid_submission_numeric_range:' || v_field, errcode = '22023';
        end if;
      end loop;
      if (v_row->>'vacant_area')::numeric > (v_row->>'total_area')::numeric then
        raise exception using message = 'vacant_area_exceeds_total', errcode = '22023';
      end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(v_rows) r
      group by (r->>v_id_key)::uuid having count(*) > 1) then
      raise exception using message = 'duplicate_submission_row', errcode = '22023';
    end if;
  end loop;

 perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
 stamp:=clock_timestamp();
 for v_kind in 0..1 loop
   v_rows:=case when v_kind=0 then p_regular_rows else p_future_rows end;
   v_id_key:=case when v_kind=0 then 'building_id' else 'future_supply_id' end;
   for v_row in select value from jsonb_array_elements(v_rows) order by value->>v_id_key loop
     if not v_row ?| array['total_area','vacant_area','vacancy_rate','asking_rent','management_fee','face_rent',
        'rent_free_period','net_effective_rent','owner','property_management','notes'] then
       raise exception 'empty_submission_row' using errcode='22023';
     end if;
     entity:=(v_row->>v_id_key)::uuid;
     if v_kind=0 then
       select name,jsonb_build_object('owner',owner,'property_management',property_management,'master_version',master_version)
         into title,current_master from public.buildings where id=entity and is_active and tracking_scope='tracked'
         and project_type='stock' and quarterly_reporting_enabled
         and private.quarterly_category_for_grade(grade)=p_tab for no key update;
       if not found then raise exception 'invalid_stock' using errcode='22023'; end if;
       select r.user_id,coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),a.user_name)
         into assigned,assigned_name from public.building_assignments a join public.user_roles r on r.user_id::text=a.user_id
         join auth.users u on u.id=r.user_id
         where a.building_id=entity and not r.is_offboarded and r.role in ('editor','admin')
           and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) order by a.created_at desc,a.id desc limit 1 for share of a;
       select to_jsonb(s) into previous from public.quarterly_submissions s
         where building_id=entity and record_year=p_year and record_quarter=p_quarter order by created_at desc,id desc limit 1;
     else
       select name,jsonb_build_object('owner',owner,'property_management',property_management,'master_version',master_version)
         into title,current_master from public.future_supplies where id=entity and is_entered_market is not true
         and quarterly_reporting_enabled
         and private.quarterly_category_for_grade(grade)=p_tab for no key update;
       if not found then raise exception 'invalid_future' using errcode='22023'; end if;
       select r.user_id,coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),a.user_name,r.user_id::text)
         into assigned,assigned_name from public.future_supply_assignments a join public.user_roles r on r.user_id=a.user_id
         join auth.users u on u.id=r.user_id
         where r.role in ('editor','admin') and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
           and a.future_supply_id=entity and a.record_year=p_year and a.record_quarter=p_quarter and not r.is_offboarded
         order by a.created_at desc,a.id desc limit 1 for share of a;
       select to_jsonb(s) into previous from public.future_supply_submissions s
         where future_supply_id=entity and record_year=p_year and record_quarter=p_quarter order by created_at desc,id desc limit 1;
     end if;
     if v_row ? 'expected_id' and previous->>'id' is distinct from v_row->>'expected_id' then
       raise exception 'quarterly_override_conflict' using errcode='22023'; end if;
     if p_restore_version_id is not null then
       if previous is null or previous->>'id' = p_restore_version_id or not (v_row ? 'expected_id') then
         raise exception 'quarterly_override_conflict' using errcode='40001';
       end if;
       -- Never apply a snapshot from another building, quarter or source version.
       if v_kind = 0 then
         select to_jsonb(s) into historical from public.quarterly_submissions s
          where s.building_id=entity and s.record_year=p_year and s.record_quarter=p_quarter
            and s.id::text=p_restore_version_id for share;
       else
         select to_jsonb(s) into historical from public.future_supply_submissions s
          where s.future_supply_id=entity and s.record_year=p_year and s.record_quarter=p_quarter
            and s.id::text=p_restore_version_id for share;
       end if;
       if historical is null then
         raise exception 'quarterly_restore_source_conflict' using errcode='40001';
       end if;
       -- Compare the browser's numeric representation but copy the original SQL precision.
       foreach v_field in array array['total_area','vacant_area','vacancy_rate','asking_rent',
           'management_fee','face_rent','rent_free_period','net_effective_rent'] loop
         if not (v_row ? v_field) or (v_row->>v_field)::double precision
              is distinct from (historical->>v_field)::double precision then
           raise exception 'quarterly_restore_source_conflict' using errcode='40001';
         end if;
         v_row := jsonb_set(v_row,array[v_field],historical->v_field);
       end loop;
       foreach v_field in array array['owner','property_management','notes'] loop
         if not (v_row ? v_field) or v_row->>v_field is distinct from
            nullif(regexp_replace(historical->>v_field,'^[[:space:]　]+|[[:space:]　]+$','','g'),'') then
           raise exception 'quarterly_restore_source_conflict' using errcode='40001';
         end if;
       end loop;
     end if;

     -- Derive master intent ONLY from this request, before filling omitted
     -- quarterly values from previous. A missing key is never a master change.
     current_brochure := null;
     sync_owner := nullif(btrim(v_row->>'owner'),'');
     sync_pm := nullif(btrim(v_row->>'property_management'),'');
     if p_restore_version_id is not null then
       if v_row ? 'master_expected' then raise exception 'invalid_restore_request' using errcode='22023'; end if;
       expected_master := p_expected_master;
       if not p_sync_master then sync_owner := null; sync_pm := null; end if;
     else
       expected_master := nullif(v_row->'master_expected','null'::jsonb);
       if (v_row ?| array['owner','property_management']) and
          (not (v_row ?& array['expected_id','master_expected']) or
           (sync_owner is not null or sync_pm is not null) and expected_master is null) then
         raise exception 'quarterly_master_intent_required' using errcode='40001';
       end if;
       -- A full row echo (for example from Excel) is not an instruction to
       -- republish the previous quarter's owner or manager into the master.
       if sync_owner is not distinct from nullif(btrim(previous->>'owner'),'') then sync_owner := null; end if;
       if sync_pm is not distinct from nullif(btrim(previous->>'property_management'),'') then sync_pm := null; end if;
     end if;
     if expected_master is not null and (jsonb_typeof(expected_master) is distinct from 'object'
         or current_master is distinct from (expected_master - 'latest_brochure')) then
       raise exception 'quarterly_master_conflict' using errcode='40001';
     end if;
     if sync_pm is not null and v_kind=0
        and sync_pm is distinct from nullif(btrim(current_master->>'property_management'),'') then
       -- A new brochure requires an FK lock on this parent. Re-read the latest
       -- one after acquiring that lock, even if the preview showed no brochure.
       perform 1 from public.buildings where id=entity for update;
       select jsonb_build_object('id',h.id,'property_management',h.property_management,'master_version',h.master_version)
         into current_brochure from public.building_brochure_data h
         where h.building_id=entity order by h.created_at desc,h.id desc limit 1 for update;
       if coalesce(current_brochure,'null'::jsonb) is distinct from expected_master->'latest_brochure' then
         raise exception 'quarterly_master_conflict' using errcode='40001';
       end if;
     end if;
     -- Preserve the initial quarterly owner/manager snapshot without turning
     -- inherited values into master edits. An explicit null still clears it.
     item:=jsonb_populate_record(null::public.quarterly_submissions,
       (coalesce(previous,current_master - 'master_version')||v_row)-array['id','user_id','owner_user_id','actual_operator_id','record_year','record_quarter','created_at','updated_at','building_id']);
     if item.vacant_area>item.total_area then raise exception 'vacant_area_exceeds_total' using errcode='22023'; end if;
     if v_kind=0 then
       insert into public.quarterly_submissions as s(building_id,record_year,record_quarter,user_id,user_name,
         owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source,
         total_area,vacant_area,vacancy_rate,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,
         owner,property_management,notes,created_at,updated_at)
       values(entity,p_year,p_quarter,coalesce(assigned,actor.user_id),coalesce(assigned_name,actor_name),
         assigned,assigned_name,actor.user_id,actor_name,'admin_override',
         item.total_area,item.vacant_area,item.vacancy_rate,item.asking_rent,item.management_fee,item.face_rent,
         item.rent_free_period,item.net_effective_rent,item.owner,item.property_management,item.notes,stamp,stamp)
       returning to_jsonb(s) into saved;
     else
       insert into public.future_supply_submissions as s(future_supply_id,record_year,record_quarter,user_id,user_name,
         owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source,
         total_area,vacant_area,vacancy_rate,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,
         owner,property_management,notes,created_at,updated_at)
       values(entity,p_year,p_quarter,coalesce(assigned,actor.user_id),coalesce(assigned_name,actor_name),
         assigned,assigned_name,actor.user_id,actor_name,'admin_override',
         item.total_area,item.vacant_area,item.vacancy_rate,item.asking_rent,item.management_fee,item.face_rent,
         item.rent_free_period,item.net_effective_rent,item.owner,item.property_management,item.notes,stamp,stamp)
       returning to_jsonb(s) into saved;
     end if;

     master_synced := '{}'::jsonb;
     if sync_owner is not null or sync_pm is not null then
       master_synced := private.sync_quarterly_owner_pm_to_master_v1(
         case when v_kind = 0 then 'stock' else 'future' end,
         entity,sync_owner,sync_pm,actor.user_id
       );
       if current_brochure is not null and current_brochure->>'property_management' is distinct from sync_pm then
         master_synced := master_synced || jsonb_build_object('brochure_property_management',
           jsonb_build_object('id',current_brochure->'id','old',current_brochure->'property_management','new',sync_pm));
       end if;
     end if;

     select coalesce(jsonb_object_agg(k,jsonb_build_object('old',previous->k,'new',v)),'{}') into changed
       from jsonb_each(saved) e(k,v) where k in ('total_area','vacant_area','vacancy_rate','asking_rent',
       'management_fee','face_rent','rent_free_period','net_effective_rent','owner','property_management','notes')
       and coalesce(previous->k,'null') is distinct from v;
     insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,target_name,
       old_values,new_values,details,event_id,occurred_at)
     values(actor.user_id::text,'ADMIN_QUARTERLY_OVERRIDE','update','server_rpc',
       case when v_kind=0 then 'quarterly_submissions' else 'future_supply_submissions' end,entity::text,title,
       previous,saved,jsonb_build_object('request_id',p_request_id,'is_admin_override',true,'owner_user_id',assigned,
       'owner_user_name',assigned_name,'actual_operator_id',actor.user_id,'actual_operator_name',actor_name,
       'reason',p_reason,'year',p_year,'quarter',p_quarter,'changed_fields',changed,
       'restore_version_id',p_restore_version_id,'sync_master',expected_master is not null,'master_version',expected_master->'master_version',
       'master_synced_fields',master_synced),gen_random_uuid()::text,stamp);
   end loop;
 end loop;
 receipt:=jsonb_build_object('submitted_at',stamp,'regular_count',coalesce(jsonb_array_length(p_regular_rows),0),
   'future_count',coalesce(jsonb_array_length(p_future_rows),0));
 insert into private.quarterly_override_requests values(actor.user_id,p_request_id,payload,receipt);
 return receipt;
end $$;

create or replace function public.submit_quarterly_admin_override_v1(
  p_request_id text,p_year int,p_quarter int,p_tab text,p_regular_rows jsonb,p_future_rows jsonb,p_reason text default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select public.submit_quarterly_admin_override_v1(
    p_request_id,p_year,p_quarter,p_tab,p_regular_rows,p_future_rows,p_reason,null::text,false,null::jsonb
  );
$$;

revoke all on function
  public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text),
  public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text,text,boolean,jsonb)
from public,anon,authenticated,service_role;
grant execute on function
  public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text),
  public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text,text,boolean,jsonb)
to authenticated;

-- Only the versioned review entry point may be invoked by an application role.
-- The original writer remains owner-only for its field validation, provenance
-- transitions and transactional audit receipt, after the guarded selection below.
revoke all on function public.admin_building_enrichment_review_v1(uuid,text,text[],jsonb,text)
  from public,anon,authenticated,service_role;

create or replace function public.admin_building_enrichment_review_v1(
  p_building_id uuid, p_action text, p_fields text[], p_overrides jsonb, p_note text, p_expected_versions jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_expected jsonb;
  v_row public.building_field_provenance;
  v_leed text;
  v_brochure public.building_brochure_data;
  v_value text;
  v_fields text[] := array[]::text[];
  v_overrides jsonb := '{}'::jsonb;
begin
  perform private.require_assignment_admin_v1();
  if p_action is null or p_action not in ('accept','reject','mark_na','confirm_legacy')
     or coalesce(cardinality(p_fields),0) not between 1 and 17
     or (select count(distinct key) from unnest(p_fields) as f(key)) <> cardinality(p_fields)
     or jsonb_typeof(p_expected_versions) is distinct from 'object'
     or jsonb_typeof(p_overrides) is distinct from 'object' then
    raise exception 'INVALID_REVIEW_FIELDS' using errcode='22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_expected_versions)) <> cardinality(p_fields)
     or exists(select 1 from jsonb_object_keys(p_overrides) as f(key)
               where p_action <> 'accept' or not (key = any(p_fields))) then
    raise exception 'INVALID_REVIEW_FIELDS' using errcode='22023';
  end if;

  -- Serialize against generation (FOR SHARE), master edits and competing reviews.
  select leed_certification into v_leed from public.buildings
    where id=p_building_id and merged_into_id is null and is_active and tracking_scope='tracked'
    for update;
  if not found then raise exception 'INVALID_BUILDING'; end if;

  if p_action='mark_na' then
    select * into v_brochure from public.building_brochure_data where building_id=p_building_id
      order by created_at desc,id desc limit 1 for update;
  end if;
  foreach v_key in array p_fields loop
    v_expected := p_expected_versions->v_key;
    if jsonb_typeof(v_expected) is distinct from 'object'
       or not (v_expected ?& array['pending_value','pending_generated_at'])
       or jsonb_typeof(v_expected->'pending_value') not in ('string','null')
       or jsonb_typeof(v_expected->'pending_generated_at') not in ('string','null') then
      raise exception 'INVALID_REVIEW_FIELDS' using errcode='22023';
    end if;
    select * into v_row from public.building_field_provenance
      where building_id=p_building_id and field_key=v_key for update;
    if (p_action in ('accept','reject') and (v_row.pending_value is null or v_row.pending_generated_at is null))
       or v_row.pending_value is distinct from v_expected->>'pending_value'
       or v_row.pending_generated_at is distinct from (v_expected->>'pending_generated_at')::timestamptz then
      raise exception 'STALE_ENRICHMENT' using errcode='40001';
    end if;

    if p_action='mark_na' then
      if v_key not in ('metro_access','leed_certification') then
        raise exception 'INVALID_REVIEW_FIELDS' using errcode='22023';
      end if;
      if (v_key='metro_access' and v_brochure.metro_access ~ '[^[:space:]　]')
        or (v_key='leed_certification' and
          concat_ws('',v_brochure.leed_certification,v_leed,v_brochure.green_building_standard) ~ '[^[:space:]　]') then
        raise exception 'STALE_ENRICHMENT' using errcode='40001';
      end if;
    end if;
    if p_action='accept' then
      if p_overrides ? v_key then
        if jsonb_typeof(p_overrides->v_key) not in ('string','null') then
          raise exception 'INVALID_ENRICHMENT_VALUE';
        end if;
        v_value := nullif(regexp_replace(p_overrides->>v_key,'^[[:space:]　]+|[[:space:]　]+$','','g'),'');
        -- Explicit clear = leave both official value and pending candidate untouched.
        if v_value is null then continue; end if;
        v_overrides := v_overrides || jsonb_build_object(v_key,v_value);
      else
        v_value := v_row.pending_value;
      end if;
      if v_key in ('building_floors','elevator_passenger','parking_total') then
        if v_value::numeric <> trunc(v_value::numeric) then raise exception 'INVALID_ENRICHMENT_VALUE'; end if;
      end if;
    end if;
    v_fields := array_append(v_fields,v_key);
  end loop;

  if cardinality(v_fields) = 0 then
    return jsonb_build_object('building_id',p_building_id,'action',p_action,'fields','[]'::jsonb,'count',0);
  end if;
  return public.admin_building_enrichment_review_v1(
    p_building_id,p_action,v_fields,v_overrides,p_note
  );
exception when invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
  raise exception 'INVALID_ENRICHMENT_VALUE';
end $$;

revoke all on function public.admin_building_enrichment_review_v1(uuid,text,text[],jsonb,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.admin_building_enrichment_review_v1(uuid,text,text[],jsonb,text,jsonb)
  to authenticated;
-- The grid's preflight counts are only a preview. Check once the DELETE owns
-- the parent row lock: FK inserts must finish before it or wait behind it.
-- The last two sources are not readable by the browser. Do not disclose them.
create or replace function private.guard_building_delete_links_v1()
returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
  if exists (select from public.building_metrics where building_id=old.id)
    or exists (select from public.building_current_data where building_id=old.id)
    or exists (select from public.building_assignments where building_id=old.id)
    or exists (select from public.quarterly_submissions where building_id=old.id)
    or exists (select from public.building_display_overrides where building_id=old.id)
    or exists (select from public.building_brochure_data where building_id=old.id)
    or exists (select from public.building_field_provenance where building_id=old.id)
    or exists (select from private.ai_public_research_subjects where building_id=old.id)
  then
    raise exception using errcode='23503', message='该楼宇仍有关联记录，无法删除。请先核对关联数据。';
  end if;
  return old;
end $$;
revoke all on function private.guard_building_delete_links_v1() from public,anon,authenticated,service_role;
create or replace trigger guard_building_delete_links_v1 before delete on public.buildings
  for each row execute function private.guard_building_delete_links_v1();

commit;
