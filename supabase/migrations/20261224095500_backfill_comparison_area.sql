begin;

-- Additive read response and optional admin-only area patch. Existing receipts
-- and clients keep using the original RPC signatures and snapshot format.
create or replace function public.read_quarterly_backfill_v1(p_year int,p_quarter int,p_admin boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_roles:=private.backfill_actor_v1(p_year,p_quarter,p_admin);
  authorized_rows jsonb;
begin
  authorized_rows := private.backfill_rows_v1(p_year,p_quarter,p_admin,actor.user_id);
  return jsonb_build_object('actor',actor.user_id,
    'history',case when p_admin then (
      select coalesce(jsonb_agg(jsonb_build_object('time',t.saved_at,'name',b.name,
        'manager',t.body->2,'reason',t.body->4,'before',(item->'before')||jsonb_build_object('total',item->'total'),'patch',item->'patch')
        order by t.saved_at desc,b.name),'[]'::jsonb)
      from private.quarterly_backfill_receipts t
        cross join lateral jsonb_array_elements(t.body->3) item
        join public.buildings b on b.id=(item->>'id')::uuid
      where t.body->>0=p_year::text and t.body->>1=p_quarter::text
    ) end,
    'rows',authorized_rows,
    -- Keep actual quarter keys even when a quarter is missing. Only published
    -- metrics for buildings in the authorized snapshot may leave this function.
    'comparisons',(
      with periods as (
        select n/4 as y, n%4+1 as q
        from generate_series(p_year*4+p_quarter-4,p_year*4+p_quarter-2) as i(n)
      ), by_building as (
        select m.building_id, jsonb_object_agg(p.y||' Q'||p.q,jsonb_build_object(
          'total_area',m.total_area,'asking_rent',m.asking_rent,'management_fee',m.management_fee,
          'face_rent',m.face_rent,'rent_free_period',m.rent_free_period,
          'net_effective_rent',m.net_effective_rent,'vacant_area',m.vacant_area,'vacancy_rate',m.vacancy_rate
        )) as metrics
        from jsonb_array_elements(authorized_rows) b
        join public.building_metrics m on m.building_id=(b->>'id')::uuid and m.is_draft is not true
        join periods p on (m.record_year,m.record_quarter)=(p.y,p.q)
        group by m.building_id
      )
      select coalesce(jsonb_object_agg(building_id,metrics),'{}'::jsonb) from by_building
    ));
end $$;

create or replace function public.submit_quarterly_backfill_v1(
  p_year int,p_quarter int,p_admin boolean,p_actor uuid,p_request uuid,p_rows jsonb,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.user_roles;
  actor_name text;
  payload jsonb:=jsonb_build_array(p_year,p_quarter,p_admin,p_rows,p_reason);
  prior private.quarterly_backfill_receipts;
  snapshot jsonb; row_data jsonb; change jsonb; vals jsonb; k text; v numeric;
  bid uuid; assigned uuid; assigned_name text; total numeric; vacant numeric; net numeric;
  saved_id public.quarterly_submissions.id%type; receipt jsonb; ids jsonb:='[]';
  old_row public.quarterly_submissions; corrected boolean:=false;
begin
  perform pg_advisory_xact_lock_shared(71402,1);
  actor:=private.backfill_actor_v1(p_year,p_quarter,p_admin);
  if actor.user_id is distinct from p_actor or p_request is null then raise exception 'BACKFILL_ACTOR_CHANGED'; end if;
  actor_name:=coalesce(nullif(actor.chinese_name,''),nullif(actor.full_name,''),actor.user_id::text);
  perform pg_advisory_xact_lock(hashtextextended('backfill:'||p_actor::text||p_request::text,0));
  select * into prior from private.quarterly_backfill_receipts t where t.actor=p_actor and t.request_id=p_request;
  if found then
    if prior.body is distinct from payload then raise exception 'BACKFILL_REQUEST_CONFLICT'; end if;
    return prior.receipt;
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 1000
    or length(p_reason)>300 or exists(select from jsonb_array_elements(p_rows) r group by (r->>'id')::uuid having count(*)>1)
    then raise exception 'BACKFILL_INVALID_BATCH'; end if;
  perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
  -- Serialize against reassignment and publishing while comparing the rows
  -- the user reviewed, including absent rows and changed area denominators.
  perform 1 from public.buildings b where b.id in (select (r->>'id')::uuid from jsonb_array_elements(p_rows) r)
    order by b.id for update;
  perform 1 from public.building_assignments a where a.building_id in (select (r->>'id')::uuid from jsonb_array_elements(p_rows) r)
    order by a.building_id for share;
  lock table public.building_metrics in share mode;
  select jsonb_object_agg(x->>'id',x) into snapshot
    from jsonb_array_elements(private.backfill_rows_v1(p_year,p_quarter,p_admin,p_actor)) x;
  for change in select value from jsonb_array_elements(p_rows) order by value->>'id' loop
    bid:=(change->>'id')::uuid;
    row_data:=snapshot->(bid::text);
    if row_data is null or row_data->'values' is distinct from change->'before'
      or row_data->'submission' is distinct from change->'submission'
      or row_data->'total' is distinct from change->'total'
      then raise exception 'BACKFILL_CONFLICT'; end if;
    if jsonb_typeof(change->'patch') is distinct from 'object' or change->'patch'='{}' then
      raise exception 'BACKFILL_INVALID_ROW'; end if;
    vals:=row_data->'values';
    -- change.total always carries the old denominator for conflict detection.
    -- patch.total is a correction, never an ordinary fill, even if previously null.
    total:=(row_data->>'total')::numeric;
    for k in select jsonb_object_keys(change->'patch') loop
      if (k<>'total' and not (vals ? k)) or jsonb_typeof(change->'patch'->k)<>'number' then raise exception 'BACKFILL_INVALID_FIELD'; end if;
      v:=(change->'patch'->>k)::numeric;
      if v<0 or v>999999999 or v<>round(v,2) or (k='qFree' and v>36)
         or (k in ('qQuote','qProp') and v<>round(v)) then raise exception 'BACKFILL_INVALID_NUMBER'; end if;
      if k='total' then
        if not p_admin or nullif(btrim(p_reason),'') is null then raise exception 'BACKFILL_LOCKED'; end if;
        if v<=0 then raise exception 'BACKFILL_AREA'; end if;
        total:=v;
        corrected:=true;
      elsif vals->>k is not null then
        if not p_admin or nullif(btrim(p_reason),'') is null then raise exception 'BACKFILL_LOCKED'; end if;
        corrected:=true;
      end if;
    end loop;
    vals:=vals||((change->'patch')-'total');
    vacant:=(vals->>'qVacArea')::numeric;
    if total is null or total<=0 or vacant<0 or vacant>total then raise exception 'BACKFILL_AREA'; end if;
    net:=round((vals->>'qFace')::numeric*(36-(vals->>'qFree')::numeric)/36,2);
    select * into old_row from public.quarterly_submissions s where s.id::text=row_data->>'submission'
      and s.building_id=bid and s.record_year=p_year and s.record_quarter=p_quarter;
    select r.user_id,coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),a.user_name)
      into assigned,assigned_name from public.building_assignments a join public.user_roles r on r.user_id::text=a.user_id
      join auth.users u on u.id=r.user_id where a.building_id=bid and (p_admin or r.user_id=p_actor) and not r.is_offboarded and r.role in ('editor','admin')
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
      order by a.created_at desc,a.id desc limit 1;
    if not p_admin and assigned is distinct from actor.user_id then raise exception 'BACKFILL_CONFLICT'; end if;
    insert into public.quarterly_submissions(building_id,record_year,record_quarter,user_id,user_name,
      owner_user_id,owner_user_name,actual_operator_id,actual_operator_name,submission_source,
      total_area,vacant_area,vacancy_rate,asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,
      owner,property_management,notes,created_at,updated_at)
    values (bid,p_year,p_quarter,coalesce(assigned,p_actor),coalesce(assigned_name,actor_name),
      assigned,assigned_name,p_actor,actor_name,case when p_admin then 'admin_override' else 'self' end,
      total,vacant,round(100*vacant/total,2),(vals->>'qQuote')::numeric,(vals->>'qProp')::numeric,
      (vals->>'qFace')::numeric,(vals->>'qFree')::numeric,net,old_row.owner,old_row.property_management,
      old_row.notes,clock_timestamp(),clock_timestamp()) returning id into saved_id;
    ids:=ids||jsonb_build_array(jsonb_build_object('building',bid,'submission',saved_id));
  end loop;
  receipt:=jsonb_build_object('request',p_request,'count',jsonb_array_length(ids),'saved',ids);
  insert into private.quarterly_backfill_receipts(actor,request_id,body,receipt) values(p_actor,p_request,payload,receipt);
  insert into public.audit_logs(user_id,action_type,request_source,module,target_table,target_id,details)
    values(p_actor::text,'QUARTERLY_BACKFILL','server_rpc','update','quarterly_submissions',p_request::text,
      jsonb_build_object('record_year',p_year,'record_quarter',p_quarter,'correction',corrected,
        'reason',p_reason,'admin',p_admin,'saved',ids));
  return receipt;
end $$;

revoke all on function public.read_quarterly_backfill_v1(int,int,boolean),
  public.submit_quarterly_backfill_v1(int,int,boolean,uuid,uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.read_quarterly_backfill_v1(int,int,boolean),
  public.submit_quarterly_backfill_v1(int,int,boolean,uuid,uuid,jsonb,text) to authenticated;
commit;
