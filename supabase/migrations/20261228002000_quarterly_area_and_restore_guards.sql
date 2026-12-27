begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';

-- Reconcile the 20261228001000 stock area checks with the 20261227010200
-- guarded writer. Keep self-submission unchanged and use one implementation
-- for the normal seven-argument call and explicit restore requests.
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
 v_master_area numeric; restore_area numeric; restore_rate numeric;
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
      if v_kind=1 and (v_row->>'vacant_area')::numeric > (v_row->>'total_area')::numeric then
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
       select name,leasable_area,jsonb_build_object('owner',owner,'property_management',property_management,'master_version',master_version)
         into title,v_master_area,current_master from public.buildings where id=entity and is_active and tracking_scope='tracked'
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
       -- Match previewRestore against the locked stock master. A changed
       -- denominator never authorizes changes to any other historical value.
       if v_kind=0 then
         restore_area := case when v_master_area > 0 then v_master_area
                              else (historical->>'total_area')::numeric end;
         if restore_area > 0 then
           if (v_row->>'total_area')::double precision is distinct from restore_area::double precision then
             raise exception 'quarterly_master_area_changed' using errcode='22023';
           end if;
           restore_rate := case
             when historical->>'vacant_area' is not null
               then round((historical->>'vacant_area')::numeric * 100 / restore_area, 2)
             when (historical->>'total_area')::numeric = restore_area
               then (historical->>'vacancy_rate')::numeric
           end;
           historical := historical || jsonb_build_object('total_area',restore_area,'vacancy_rate',restore_rate);
         end if;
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
     -- Validate the final merged row, including inherited values on sparse edits.
     if v_kind=0 and v_master_area > 0 and item.total_area is distinct from v_master_area then
       raise exception 'quarterly_master_area_changed' using errcode='22023';
     end if;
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

commit;
