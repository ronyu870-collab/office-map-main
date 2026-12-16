begin;

-- Both submit RPCs are SECURITY DEFINER. Remove the old write paths even
-- when a later default grant would otherwise restore table privileges.
revoke insert,update,delete,truncate on public.quarterly_submissions,public.future_supply_submissions
  from public,anon,authenticated;
drop policy if exists "users insert own quarterly submissions" on public.quarterly_submissions;
drop policy if exists "business writers insert own quarterly submissions" on public.quarterly_submissions;
drop policy if exists "admin manage quarterly submissions" on public.quarterly_submissions;
drop policy if exists "users insert own future submissions" on public.future_supply_submissions;
drop policy if exists "business writers insert own future submissions" on public.future_supply_submissions;
drop policy if exists "admin manage future submissions" on public.future_supply_submissions;
do $$
begin
  if to_regprocedure('public.submit_quarterly_batch(uuid,text,integer,integer,text,jsonb,jsonb)') is not null then
    revoke execute on function public.submit_quarterly_batch(uuid,text,integer,integer,text,jsonb,jsonb)
      from public,anon,authenticated;
  end if;
end $$;
-- Attribution is a snapshot. Later assignment changes must not rewrite it.

alter table public.quarterly_submissions
  add column if not exists owner_user_id uuid,
  add column if not exists owner_user_name text,
  add column if not exists actual_operator_id uuid,
  add column if not exists actual_operator_name text,
  add column if not exists submission_source text not null default 'self'
    check (submission_source in ('self','admin_override'));
update public.quarterly_submissions set
  owner_user_id=coalesce(owner_user_id,user_id), owner_user_name=coalesce(owner_user_name,user_name),
  actual_operator_id=coalesce(actual_operator_id,user_id), actual_operator_name=coalesce(actual_operator_name,user_name)
where submission_source='self' and (owner_user_id is null or actual_operator_id is null
  or owner_user_name is null or actual_operator_name is null);

alter table public.future_supply_submissions
  add column if not exists owner_user_id uuid,
  add column if not exists owner_user_name text,
  add column if not exists actual_operator_id uuid,
  add column if not exists actual_operator_name text,
  add column if not exists submission_source text not null default 'self'
    check (submission_source in ('self','admin_override'));
update public.future_supply_submissions set
  owner_user_id=coalesce(owner_user_id,user_id), owner_user_name=coalesce(owner_user_name,user_name),
  actual_operator_id=coalesce(actual_operator_id,user_id), actual_operator_name=coalesce(actual_operator_name,user_name)
where submission_source='self' and (owner_user_id is null or actual_operator_id is null
  or owner_user_name is null or actual_operator_name is null);

-- Legacy table grants must not let a direct PostgREST write forge an override.
-- Trusted definer RPCs supply the identities above the invoker boundary.
create or replace function private.protect_quarterly_identity_v1()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_user in ('anon','authenticated') then
   if new.submission_source <> 'self' or new.user_id is distinct from auth.uid()
      or (new.owner_user_id is not null and new.owner_user_id is distinct from auth.uid())
      or (new.actual_operator_id is not null and new.actual_operator_id is distinct from auth.uid())
      or (tg_op='UPDATE' and old.submission_source='admin_override') then
     raise exception 'quarterly_identity_forbidden' using errcode='42501';
   end if;
   new.owner_user_id:=auth.uid();
   new.actual_operator_id:=auth.uid();
   new.owner_user_name:=new.user_name;
   new.actual_operator_name:=new.user_name;
 end if;
 return new;
end;
$$;
revoke all on function private.protect_quarterly_identity_v1() from public, anon, authenticated;
create or replace trigger protect_quarterly_identity before insert or update on public.quarterly_submissions
 for each row execute function private.protect_quarterly_identity_v1();
create or replace trigger protect_future_identity before insert or update on public.future_supply_submissions
 for each row execute function private.protect_quarterly_identity_v1();

create or replace function public.get_quarterly_submission_summary(p_year integer,p_quarter integer)
returns table(user_id uuid,building_id uuid,created_at timestamptz)
language sql stable set search_path='' as $$
 select coalesce(s.owner_user_id,s.user_id),s.building_id,max(s.created_at)
 from public.quarterly_submissions s where s.record_year=p_year and s.record_quarter=p_quarter
 group by coalesce(s.owner_user_id,s.user_id),s.building_id
$$;

-- Both writers serialize per quarter. Check only after receipt lookup so that
-- replaying a committed request never writes a stale snapshot or loses its receipt.
create or replace function public.submit_quarterly_batch_v2(
  p_request_id uuid,
  p_user_id uuid,
  p_user_name text,
  p_year integer,
  p_quarter integer,
  p_tab text,
  p_regular_rows jsonb default '[]'::jsonb,
  p_future_rows jsonb default '[]'::jsonb
)
returns table(regular_count integer, future_count integer, submitted_at timestamptz)
language plpgsql security definer set search_path = ''
as $function$
declare
  v_payload jsonb;
  v_request private.quarterly_submission_requests%rowtype;
  v_rows jsonb;
  v_row jsonb;
  v_field text;
  v_value text;
  v_number numeric;
  v_id_key text;
  v_kind integer;
  v_now timestamptz;
  v_name text;
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() then
    raise exception using message = 'submission_owner_mismatch', errcode = '42501';
  end if;
  if private.can_write_business_data() is not true then
    raise exception using message = 'business_write_forbidden', errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception using message = 'submission_request_id_required', errcode = '22023';
  end if;
  if p_tab is null or p_tab not in ('GradeA', 'GradeB', 'BP') then
    raise exception using message = 'invalid_submission_tab', errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(71402, 1);
  v_payload := jsonb_build_object(
    'user_name', p_user_name, 'year', p_year, 'quarter', p_quarter,
    'tab', p_tab, 'regular_rows', coalesce(p_regular_rows, '[]'::jsonb),
    'future_rows', coalesce(p_future_rows, '[]'::jsonb)
  );
  -- Includes the empty-ledger case: concurrent identical requests wait, then
  -- reuse the committed result. Failure rolls back both inserts and ledger.
  perform pg_catalog.pg_advisory_xact_lock(71404, pg_catalog.hashtext(p_user_id::text || ':' || p_request_id::text));
  select * into v_request from private.quarterly_submission_requests r
  where r.user_id = p_user_id and r.request_id = p_request_id;
  if found then
    if v_request.payload is distinct from v_payload then
      raise exception using message = 'submission_request_payload_mismatch', errcode = '22023';
    end if;
    return query select v_request.regular_count, v_request.future_count, v_request.submitted_at;
    return;
  end if;

  -- A committed replay may be acknowledged after rollover without inserting
  -- anything. Only genuinely new requests must target the current period.
  if private.is_current_submission_period(p_year, p_quarter) is not true then
    raise exception using message = 'submission_period_changed', errcode = '22023';
  end if;

  if jsonb_typeof(coalesce(p_regular_rows, '[]'::jsonb)) <> 'array'
    or jsonb_typeof(coalesce(p_future_rows, '[]'::jsonb)) <> 'array' then
    raise exception using message = 'invalid_submission_payload', errcode = '22023';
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
        -- Missing/null fields remain valid for explicit incomplete submission.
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

  if exists(
    select 1 from jsonb_array_elements(coalesce(p_regular_rows, '[]'::jsonb)) r
    left join public.buildings b on b.id = (r->>'building_id')::uuid
    where b.id is null or private.quarterly_category_for_grade(b.grade) <> p_tab
      or not exists(select 1 from public.building_assignments a
        where a.building_id = b.id and a.user_id::text = p_user_id::text)
  ) then
    raise exception using message = 'regular_submission_assignment_or_category_mismatch', errcode = '42501';
  end if;
  if exists(
    select 1 from jsonb_array_elements(coalesce(p_future_rows, '[]'::jsonb)) r
    left join public.future_supplies fs on fs.id = (r->>'future_supply_id')::uuid
    where fs.id is null or coalesce(fs.is_entered_market, false)
      or private.quarterly_category_for_grade(fs.grade) <> p_tab
      or not exists(select 1 from public.future_supply_assignments a
        where a.future_supply_id = fs.id and a.user_id = p_user_id
          and a.record_year = p_year and a.record_quarter = p_quarter)
  ) then
    raise exception using message = 'future_submission_assignment_or_category_mismatch', errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
  v_now:=clock_timestamp();
  select coalesce(nullif(chinese_name,''),nullif(full_name,''),user_id::text) into v_name
    from public.user_roles where user_id=auth.uid();
  if exists (
    select from jsonb_array_elements(p_regular_rows) r
    join lateral (select id,submission_source from public.quarterly_submissions
      where building_id=(r->>'building_id')::uuid and record_year=p_year and record_quarter=p_quarter
        and user_id=p_user_id order by created_at desc,id desc limit 1) s on true
    where s.submission_source='admin_override' and s.id::text is distinct from r->>'seen_override_id'
    union all
    select from jsonb_array_elements(p_future_rows) r
    join lateral (select id,submission_source from public.future_supply_submissions
      where future_supply_id=(r->>'future_supply_id')::uuid and record_year=p_year and record_quarter=p_quarter
        and user_id=p_user_id order by created_at desc,id desc limit 1) s on true
    where s.submission_source='admin_override' and s.id::text is distinct from r->>'seen_override_id'
  ) then raise exception 'quarterly_override_conflict' using errcode='22023'; end if;

  -- Capture exact generated submission IDs, without timestamp inference or
  -- session-context triggers. Submission, provenance and ledger commit together.
  with inserted as (
    insert into public.quarterly_submissions (
    building_id, user_id, user_name, record_year, record_quarter,
    total_area, vacant_area, vacancy_rate, asking_rent, management_fee,
    face_rent, rent_free_period, net_effective_rent, owner,
    property_management, notes, created_at, updated_at,
    owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source
  )
  select
    r.building_id,
    p_user_id,
    coalesce(nullif(trim(p_user_name), ''), p_user_id::text),
    p_year,
    p_quarter,
    r.total_area,
    r.vacant_area,
    r.vacancy_rate,
    r.asking_rent,
    r.management_fee,
    r.face_rent,
    r.rent_free_period,
    r.net_effective_rent,
    r.owner,
    r.property_management,
    r.notes,
    v_now, v_now, p_user_id, v_name, auth.uid(), v_name, 'self'
  from jsonb_to_recordset(coalesce(p_regular_rows, '[]'::jsonb)) as r(
    building_id uuid,
    total_area numeric,
    vacant_area numeric,
    vacancy_rate numeric,
    asking_rent numeric,
    management_fee numeric,
    face_rent numeric,
    rent_free_period numeric,
    net_effective_rent numeric,
    owner text,
    property_management text,
    notes text
  )
    returning id, building_id
  )
  insert into public.quarterly_submission_provenance(
    user_id, request_id, entity_kind, entity_id, submission_id, record_year, record_quarter,
    source, submitted_payload, submitted_at
  )
  select p_user_id, p_request_id, 'regular', i.building_id, i.id, p_year, p_quarter,
    'user_confirmed_submission', r, v_now
  from inserted i
  join jsonb_array_elements(coalesce(p_regular_rows, '[]'::jsonb)) r
    on (r->>'building_id')::uuid = i.building_id;
  get diagnostics regular_count = row_count;

  with inserted as (
    insert into public.future_supply_submissions (
    future_supply_id, user_id, user_name, record_year, record_quarter,
    total_area, vacant_area, vacancy_rate, asking_rent, management_fee,
    face_rent, rent_free_period, net_effective_rent, owner,
    property_management, notes, created_at, updated_at,
    owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source
  )
  select
    r.future_supply_id,
    p_user_id,
    coalesce(nullif(trim(p_user_name), ''), p_user_id::text),
    p_year,
    p_quarter,
    r.total_area,
    r.vacant_area,
    r.vacancy_rate,
    r.asking_rent,
    r.management_fee,
    r.face_rent,
    r.rent_free_period,
    r.net_effective_rent,
    r.owner,
    r.property_management,
    r.notes,
    v_now, v_now, p_user_id, v_name, auth.uid(), v_name, 'self'
  from jsonb_to_recordset(coalesce(p_future_rows, '[]'::jsonb)) as r(
    future_supply_id uuid,
    total_area numeric,
    vacant_area numeric,
    vacancy_rate numeric,
    asking_rent numeric,
    management_fee numeric,
    face_rent numeric,
    rent_free_period numeric,
    net_effective_rent numeric,
    owner text,
    property_management text,
    notes text
  )
    returning id, future_supply_id
  )
  insert into public.quarterly_submission_provenance(
    user_id, request_id, entity_kind, entity_id, submission_id, record_year, record_quarter,
    source, submitted_payload, submitted_at
  )
  select p_user_id, p_request_id, 'future', i.future_supply_id, i.id, p_year, p_quarter,
    'user_confirmed_submission', r, v_now
  from inserted i
  join jsonb_array_elements(coalesce(p_future_rows, '[]'::jsonb)) r
    on (r->>'future_supply_id')::uuid = i.future_supply_id;
  get diagnostics future_count = row_count;

  submitted_at := v_now;
  insert into private.quarterly_submission_requests(
    user_id, request_id, payload, regular_count, future_count, submitted_at
  ) values (p_user_id, p_request_id, v_payload, regular_count, future_count, submitted_at);
  return next;
end;
$function$;
revoke all on function public.submit_quarterly_batch_v2(uuid, uuid, text, integer, integer, text, jsonb, jsonb)
  from public, anon;
grant execute on function public.submit_quarterly_batch_v2(uuid, uuid, text, integer, integer, text, jsonb, jsonb)
  to authenticated, service_role;



create table if not exists private.quarterly_override_requests(
  actor_id uuid not null, request_id text not null, body jsonb not null, receipt jsonb not null,
  primary key(actor_id,request_id)
);
revoke all on private.quarterly_override_requests from public, anon, authenticated, service_role;

create or replace function public.submit_quarterly_admin_override_v1(
 p_request_id text,p_year int,p_quarter int,p_tab text,p_regular_rows jsonb,p_future_rows jsonb,p_reason text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.user_roles:=private.foundation_actor_v1(true);
 actor_name text:=coalesce(nullif(actor.chinese_name,''),nullif(actor.full_name,''),actor.user_id::text);
 payload jsonb:=jsonb_build_array(p_year,p_quarter,p_tab,p_regular_rows,p_future_rows,p_reason);
 prior private.quarterly_override_requests;
 v_kind integer; v_rows jsonb; v_id_key text; v_row jsonb; v_field text; v_number numeric; v_value text;
 entity uuid; title text; assigned uuid; assigned_name text; changed jsonb; previous jsonb; saved jsonb;
 stamp timestamptz; receipt jsonb; item public.quarterly_submissions;
begin
 perform private.require_assignment_admin_v1();
 if nullif(trim(p_request_id),'') is null or length(p_request_id)>256 or p_tab is null or p_tab not in ('GradeA','GradeB','BP')
   then raise exception 'invalid_submission_request' using errcode='22023'; end if;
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
        -- Missing/null fields remain valid for explicit incomplete submission.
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
       select name into title from public.buildings where id=entity and is_active and tracking_scope='tracked'
         and project_type='stock' and private.quarterly_category_for_grade(grade)=p_tab for share;
       if not found then raise exception 'invalid_stock' using errcode='22023'; end if;
       select r.user_id,coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),a.user_name)
         into assigned,assigned_name from public.building_assignments a join public.user_roles r on r.user_id::text=a.user_id
         join auth.users u on u.id=r.user_id
         where a.building_id=entity and not r.is_offboarded and r.role in ('editor','admin')
           and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) order by a.created_at desc,a.id desc limit 1 for share of a;
       select to_jsonb(s) into previous from public.quarterly_submissions s
         where building_id=entity and record_year=p_year and record_quarter=p_quarter order by created_at desc,id desc limit 1;
     else
       select name into title from public.future_supplies where id=entity and is_entered_market is not true
         and private.quarterly_category_for_grade(grade)=p_tab for share;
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
     -- Preserve omitted fields on partial edits. Never accept identity, time or IDs from the payload.
     item:=jsonb_populate_record(null::public.quarterly_submissions,
       (coalesce(previous,'{}')||v_row)-array['id','user_id','owner_user_id','actual_operator_id','record_year','record_quarter','created_at','updated_at','building_id']);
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
       'reason',p_reason,'year',p_year,'quarter',p_quarter,'changed_fields',changed),gen_random_uuid()::text,stamp);
   end loop;
 end loop;
 receipt:=jsonb_build_object('submitted_at',stamp,'regular_count',coalesce(jsonb_array_length(p_regular_rows),0),
   'future_count',coalesce(jsonb_array_length(p_future_rows),0));
 insert into private.quarterly_override_requests values(actor.user_id,p_request_id,payload,receipt);
 return receipt;
end $$;

-- Keep the phase 0.6 version transaction, changing only the audit action for new revisions.
do $$
declare definition text:=pg_get_functiondef('private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text)'::regprocedure);
begin
 if position('LEASE_TRANSACTION_UPDATE' in definition)>0 then
   execute replace(definition,'LEASE_TRANSACTION_UPDATE','LEASE_TRANSACTION_REVISE');
 elsif position('LEASE_TRANSACTION_REVISE' in definition)=0 then raise exception 'unknown lease revision contract';
 end if;
end $$;

-- The existing restrictive active-only RLS remains unchanged. Expose one family
-- or a voided-only queue after checking the real JWT and management capability.
create or replace function public.admin_lease_versions_v1(p_family_id uuid default null,p_source_id uuid default null,p_voided boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare family uuid:=p_family_id;
begin
 perform private.require_assignment_admin_v1();
 if p_source_id is not null then select family_id into family from public.lease_transactions where id=p_source_id; end if;
 if not p_voided and family is null then raise exception 'LEASE_NOT_FOUND'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(t) order by t.voided_at desc nulls last,t.version_no desc),'[]')
   from public.lease_transactions t where (p_voided and t.record_status='voided') or (not p_voided and t.family_id=family));
end $$;

revoke all on function public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text),
 public.admin_lease_versions_v1(uuid,uuid,boolean) from public,anon,service_role;
grant execute on function public.submit_quarterly_admin_override_v1(text,int,int,text,jsonb,jsonb,text),
 public.admin_lease_versions_v1(uuid,uuid,boolean) to authenticated;
commit;
