begin;

-- Both entry points use the same authorized snapshot. Never return an old
-- assignee, another person's notes or any unsubmitted draft.
create function private.backfill_actor_v1(y int, q int, manager boolean)
returns public.user_roles language plpgsql set search_path='' as $$
declare
  actor public.user_roles := private.foundation_actor_v1(manager);
  cy int; cq int; distance int;
begin
  if manager is null or actor.is_offboarded is not false or actor.user_id is null then
    raise exception 'BACKFILL_FORBIDDEN' using errcode='42501';
  end if;
  if manager then perform private.require_assignment_admin_v1(); end if;
  perform 1 from public.app_settings where key in ('current_submission_year','current_submission_quarter') for share;
  select submission_year,submission_quarter into cy,cq from private.active_submission_period_v1();
  distance := (cy-y)*4+cq-q;
  if y is null or y not between 2000 and 2100 or q is null or q not between 1 and 4
    or private.is_current_submission_period(cy,cq) is not true
    or distance is null or distance<1 or (not manager and distance<>1) then
    raise exception 'BACKFILL_PERIOD_CHANGED';
  end if;
  return actor;
end $$;

create function private.backfill_rows_v1(y int,q int,manager boolean,actor uuid)
returns jsonb language sql stable set search_path='' as $$
  with projects as (
    select b.id,b.name,b.grade,b.submarket,b.sort_order,b.leasable_area,b.owner,b.property_management,
      a.uid,a.display_name
    from public.buildings b
    left join lateral (
      select r.user_id uid,coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),a.user_name) display_name
      from public.building_assignments a join public.user_roles r on r.user_id::text=a.user_id
      join auth.users u on u.id=r.user_id
      where a.building_id=b.id and (manager or r.user_id=actor) and not r.is_offboarded and r.role in ('editor','admin')
        and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
      order by a.created_at desc,a.id desc limit 1
    ) a on true
    where b.is_active and b.tracking_scope='tracked' and b.project_type='stock'
      and b.quarterly_reporting_enabled and (manager or a.uid=actor)
  ), latest as (
    select distinct on (s.building_id) s.*
    from public.quarterly_submissions s join projects b on b.id=s.building_id
    where s.record_year=y and s.record_quarter=q
    order by s.building_id,s.created_at desc nulls last,s.updated_at desc nulls last,s.id desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',b.id,'name',b.name,'area',coalesce(nullif(b.submarket,''),'未分子市场'),
    'category',private.quarterly_category_for_grade(b.grade),
    'assignee',case when manager then b.display_name end,
    'owner',b.owner,'management',b.property_management,
    'submission',s.id,'total',coalesce(nullif(s.total_area,0),nullif(m.total_area,0),nullif(h.total_area,0),b.leasable_area),
    'values',jsonb_build_object(
      'qQuote',coalesce(s.asking_rent,m.asking_rent),'qProp',coalesce(s.management_fee,m.management_fee),
      'qFace',coalesce(s.face_rent,m.face_rent),'qFree',coalesce(s.rent_free_period,m.rent_free_period),
      'qVacArea',coalesce(s.vacant_area,m.vacant_area)),
    'reference',case when h.id is not null then jsonb_build_object(
      'asking_rent',h.asking_rent,'management_fee',h.management_fee,'face_rent',h.face_rent,
      'rent_free_period',h.rent_free_period,'net_effective_rent',h.net_effective_rent,
      'vacant_area',h.vacant_area,'vacancy_rate',h.vacancy_rate) end
  ) order by b.sort_order nulls last,b.name,b.id),'[]'::jsonb)
  from projects b left join latest s on s.building_id=b.id
  left join public.building_metrics m on m.building_id=b.id and m.record_year=y and m.record_quarter=q and m.is_draft is not true
  left join public.building_metrics h on h.building_id=b.id and h.record_year=y-case when q=1 then 1 else 0 end
    and h.record_quarter=case when q=1 then 4 else q-1 end and h.is_draft is not true
$$;

-- One atomic append-only batch. The ordinary review / publish flow remains
-- the only route from a submission to an official reference metric.
create table private.quarterly_backfill_receipts(
  actor uuid not null,request_id uuid not null,body jsonb not null,receipt jsonb not null,
  saved_at timestamptz not null default clock_timestamp(),
  primary key(actor,request_id)
);
revoke all on private.quarterly_backfill_receipts from public,anon,authenticated,service_role;

create function public.read_quarterly_backfill_v1(p_year int,p_quarter int,p_admin boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.user_roles:=private.backfill_actor_v1(p_year,p_quarter,p_admin);
begin
  return jsonb_build_object('actor',actor.user_id,
    'history',case when p_admin then (
      select coalesce(jsonb_agg(jsonb_build_object('time',t.saved_at,'name',b.name,
        'manager',t.body->2,'reason',t.body->4,'before',item->'before','patch',item->'patch')
        order by t.saved_at desc,b.name),'[]'::jsonb)
      from private.quarterly_backfill_receipts t
        cross join lateral jsonb_array_elements(t.body->3) item
        join public.buildings b on b.id=(item->>'id')::uuid
      where t.body->>0=p_year::text and t.body->>1=p_quarter::text
    ) end,'rows',
    private.backfill_rows_v1(p_year,p_quarter,p_admin,actor.user_id));
end $$;

create function public.submit_quarterly_backfill_v1(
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
    for k in select jsonb_object_keys(change->'patch') loop
      if not (vals ? k) or jsonb_typeof(change->'patch'->k)<>'number' then raise exception 'BACKFILL_INVALID_FIELD'; end if;
      v:=(change->'patch'->>k)::numeric;
      if v<0 or v>999999999 or v<>round(v,2) or (k='qFree' and v>36)
         or (k in ('qQuote','qProp') and v<>round(v)) then raise exception 'BACKFILL_INVALID_NUMBER'; end if;
      if vals->>k is not null then
        if not p_admin or nullif(btrim(p_reason),'') is null then raise exception 'BACKFILL_LOCKED'; end if;
        corrected:=true;
      end if;
    end loop;
    vals:=vals||(change->'patch');
    total:=(row_data->>'total')::numeric;
    vacant:=(vals->>'qVacArea')::numeric;
    if total is null or total<=0 or vacant>total then raise exception 'BACKFILL_AREA'; end if;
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

revoke all on function private.backfill_actor_v1(int,int,boolean),private.backfill_rows_v1(int,int,boolean,uuid)
  from public,anon,authenticated,service_role;
revoke all on function public.read_quarterly_backfill_v1(int,int,boolean),
  public.submit_quarterly_backfill_v1(int,int,boolean,uuid,uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.read_quarterly_backfill_v1(int,int,boolean),
  public.submit_quarterly_backfill_v1(int,int,boolean,uuid,uuid,jsonb,text) to authenticated;
commit;
