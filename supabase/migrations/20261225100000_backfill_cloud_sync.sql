begin;

-- One optimistic revision per person, role and period. Keep the revision even
-- when the last cell is cleared so a stale browser cannot resurrect a draft.
create table private.quarterly_backfill_drafts (
  actor uuid not null, y int not null, q int not null, manager boolean not null,
  revision int not null default 0, drafts jsonb not null default '{}',
  modified jsonb not null default '{}',
  primary key(actor,y,q,manager)
);
alter table private.quarterly_backfill_drafts enable row level security;
revoke all on private.quarterly_backfill_drafts from public,anon,authenticated,service_role;

-- Preserve the existing authorisation, comparison history and receipt checks.
alter function public.read_quarterly_backfill_v1(int,int,boolean) set schema private;
alter function public.submit_quarterly_backfill_v1(int,int,boolean,uuid,uuid,jsonb,text) set schema private;
revoke all on function private.read_quarterly_backfill_v1(int,int,boolean),
  private.submit_quarterly_backfill_v1(int,int,boolean,uuid,uuid,jsonb,text)
  from public,anon,authenticated,service_role;

create function public.read_quarterly_backfill_v1(p_year int,p_quarter int,p_admin boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb; uid uuid; mine private.quarterly_backfill_drafts; progress jsonb;
begin
  perform pg_advisory_xact_lock_shared(71405,p_year*10+p_quarter);
  result:=private.read_quarterly_backfill_v1(p_year,p_quarter,p_admin);
  uid:=(result->>'actor')::uuid;
  select * into mine from private.quarterly_backfill_drafts
    where actor=uid and y=p_year and q=p_quarter and manager=p_admin;
  result:=result||jsonb_build_object('revision',coalesce(mine.revision,0),'drafts',
    (select coalesce(jsonb_object_agg(k,v),'{}') from jsonb_each(mine.drafts) e(k,v)
      join jsonb_array_elements(result->'rows') b on b->>'id'=k));
  if not p_admin then return result; end if;

  -- Managers see activity, never another person's draft contents. Only count
  -- currently assigned editors, and take the actual submitter from each receipt.
  with scope as (select b->>'id' bid,b from jsonb_array_elements(result->'rows') b),
  drafts as (
    select distinct on (s.bid) s.bid, (d.modified->>s.bid)::timestamptz dt,
      coalesce(nullif(r.chinese_name,''),nullif(r.full_name,''),'填报人') who
    from private.quarterly_backfill_drafts d
    join public.user_roles r on r.user_id=d.actor and not r.is_offboarded and r.role in ('editor','admin')
    join auth.users u on u.id=r.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
    cross join lateral jsonb_each(d.drafts) e(k,v)
    join scope s on s.bid=e.k
    where d.y=p_year and d.q=p_quarter
      and (d.manager and r.role='admin' or (not d.manager and exists (
        select from public.building_assignments a where a.building_id=s.bid::uuid and a.user_id=d.actor::text)))
      and exists (select from jsonb_object_keys(v->'patch') f where
        d.manager or s.b->'values'->>f is null)
    order by s.bid,dt desc
  ), submitted as (
    select distinct on (s.bid) s.bid,t.saved_at dt,
      coalesce(nullif(sub.actual_operator_name,''),nullif(sub.user_name,''),'填报人') who
    from private.quarterly_backfill_receipts t
    cross join lateral jsonb_array_elements(t.receipt->'saved') item
    join scope s on s.bid=item->>'building'
    join public.quarterly_submissions sub on sub.id::text=item->>'submission'
      and sub.building_id=s.bid::uuid and sub.record_year=p_year and sub.record_quarter=p_quarter
    where t.body->>0=p_year::text and t.body->>1=p_quarter::text
    order by s.bid,t.saved_at desc
  )
  select coalesce(jsonb_object_agg(bid,jsonb_strip_nulls(jsonb_build_object(
    'draftBy',d.who,'draftAt',d.dt,'submittedBy',t.who,'submittedAt',t.dt))),'{}')
  into progress from drafts d full join submitted t using(bid);
  return result||jsonb_build_object('progress',progress);
end $$;

create function public.save_quarterly_backfill_drafts_v1(
  p_year int,p_quarter int,p_admin boolean,p_actor uuid,p_revision int,p_drafts jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_row public.user_roles; mine private.quarterly_backfill_drafts;
  allowed jsonb; entry record; b jsonb; field record; stamps jsonb:='{}'; n int:=0;
begin
  perform pg_advisory_xact_lock_shared(71402,1);
  actor_row:=private.backfill_actor_v1(p_year,p_quarter,p_admin);
  if actor_row.user_id is distinct from p_actor then raise exception 'BACKFILL_ACTOR_CHANGED'; end if;
  if jsonb_typeof(p_drafts) is distinct from 'object' or octet_length(p_drafts::text)>2000000
    then raise exception 'BACKFILL_INVALID_DRAFT'; end if;
  perform pg_advisory_xact_lock_shared(71405,p_year*10+p_quarter);
  insert into private.quarterly_backfill_drafts(actor,y,q,manager)
    values(p_actor,p_year,p_quarter,p_admin) on conflict do nothing;
  select * into strict mine from private.quarterly_backfill_drafts
    where actor=p_actor and y=p_year and q=p_quarter and manager=p_admin for update;
  if mine.revision is distinct from p_revision and mine.drafts is distinct from p_drafts
    then raise exception 'BACKFILL_DRAFT_CONFLICT'; end if;
  select jsonb_object_agg(rowdata->>'id',rowdata) into allowed
    from jsonb_array_elements(private.backfill_rows_v1(p_year,p_quarter,p_admin,p_actor)) rowdata;
  for entry in select * from jsonb_each(p_drafts) loop
    n:=n+1;
    b:=allowed->entry.key;
    if b is null or jsonb_typeof(entry.value->'version') is distinct from 'string'
      or jsonb_typeof(entry.value->'patch') is distinct from 'object' or entry.value->'patch'='{}'::jsonb
      or entry.value-'{version,patch}'::text[] <> '{}'::jsonb
      then raise exception 'BACKFILL_INVALID_DRAFT'; end if;
    if (entry.value->>'version')::jsonb is distinct from jsonb_build_array(b->'submission',b->'total',
      b->'values'->'qQuote',b->'values'->'qProp',b->'values'->'qFace',b->'values'->'qFree',b->'values'->'qVacArea')
      then raise exception 'BACKFILL_DRAFT_CONFLICT'; end if;
    for field in select * from jsonb_each(entry.value->'patch') loop
      if field.key not in ('total','qQuote','qProp','qFace','qFree','qVacArea')
        or jsonb_typeof(field.value)<>'string' or length(field.value::text)>128
        or (not p_admin and (field.key='total' or b->'values'->>field.key is not null))
        then raise exception 'BACKFILL_INVALID_DRAFT'; end if;
    end loop;
    stamps:=stamps||jsonb_build_object(entry.key,case when mine.drafts->entry.key=entry.value
      then coalesce(mine.modified->entry.key,to_jsonb(clock_timestamp())) else to_jsonb(clock_timestamp()) end);
  end loop;
  if mine.drafts is distinct from p_drafts then
    update private.quarterly_backfill_drafts set revision=revision+1,drafts=p_drafts,modified=stamps
      where actor=p_actor and y=p_year and q=p_quarter and manager=p_admin returning * into mine;
    insert into public.audit_logs(user_id,action_type,request_source,module,target_table,target_id,details)
      values(p_actor::text,'QUARTERLY_BACKFILL_DRAFT','server_rpc','update','quarterly_backfill_drafts',p_actor::text,
        jsonb_build_object('record_year',p_year,'record_quarter',p_quarter,'admin',p_admin,'count',n,'revision',mine.revision));
  end if;
  return jsonb_build_object('revision',mine.revision);
end $$;

-- Both client generations use this transaction. Never reapply a receipt:
-- a retry could otherwise overwrite a later correction.
create function public.submit_quarterly_backfill_v2(
  p_year int,p_quarter int,p_admin boolean,p_actor uuid,p_request uuid,p_rows jsonb,p_reason text,p_revision int
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who public.user_roles; mine private.quarterly_backfill_drafts; v_receipt jsonb;
  item jsonb; patch jsonb; existing public.building_metrics; next_row public.building_metrics;
  sub public.quarterly_submissions; touched text[]:='{}'; prior boolean;
begin
  perform pg_advisory_xact_lock_shared(71402,1);
  who:=private.backfill_actor_v1(p_year,p_quarter,p_admin);
  if who.user_id is distinct from p_actor or p_request is null then raise exception 'BACKFILL_ACTOR_CHANGED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('backfill:'||p_actor::text||p_request::text,0));
  perform pg_advisory_xact_lock(71405,p_year*10+p_quarter);
  select exists(select from private.quarterly_backfill_receipts t
    where t.actor=p_actor and t.request_id=p_request) into prior;
  if prior then
    return private.submit_quarterly_backfill_v1(p_year,p_quarter,p_admin,p_actor,p_request,p_rows,p_reason);
  end if;
  insert into private.quarterly_backfill_drafts(actor,y,q,manager)
    values(p_actor,p_year,p_quarter,p_admin) on conflict do nothing;
  select * into strict mine from private.quarterly_backfill_drafts
    where actor=p_actor and y=p_year and q=p_quarter and manager=p_admin for update;
  if (p_revision is null and mine.drafts<>'{}') or (p_revision is not null and mine.revision<>p_revision)
    then raise exception 'BACKFILL_DRAFT_CONFLICT'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 1000
    or length(p_reason)>300 or exists(select from jsonb_array_elements(p_rows) r group by (r->>'id')::uuid having count(*)>1)
    then raise exception 'BACKFILL_INVALID_BATCH'; end if;
  -- Acquire locks in the same order as private.submit_quarterly_backfill_v1,
  -- taking SHARE ROW EXCLUSIVE on building_metrics up front so the metric
  -- upsert never upgrades from SHARE and deadlocks under concurrency.
  perform 1 from public.buildings b where b.id in (select (r->>'id')::uuid from jsonb_array_elements(p_rows) r)
    order by b.id for update;
  perform 1 from public.building_assignments a where a.building_id in (select (r->>'id')::uuid from jsonb_array_elements(p_rows) r)
    order by a.building_id for share;
  lock table public.building_metrics in share row exclusive mode;
  v_receipt:=private.submit_quarterly_backfill_v1(p_year,p_quarter,p_admin,p_actor,p_request,p_rows,p_reason);
  for item in select * from jsonb_array_elements(v_receipt->'saved') loop
    select * into strict sub from public.quarterly_submissions s where s.id=(item->>'submission')::uuid
      and s.building_id=(item->>'building')::uuid and s.record_year=p_year and s.record_quarter=p_quarter;
    select c->'patch' into strict patch from jsonb_array_elements(p_rows) c where (c->>'id')::uuid=sub.building_id;
    select * into existing from public.building_metrics m where m.building_id=sub.building_id
      and m.record_year=p_year and m.record_quarter=p_quarter for update;
    if existing.is_draft then raise exception 'BACKFILL_METRIC_CONFLICT'; end if;
    -- If the submission and official snapshots diverge, never overwrite a
    -- different official value the operator did not explicitly review.
    if exists (
      select from jsonb_each(patch) f join jsonb_array_elements(p_rows) c on (c->>'id')::uuid=sub.building_id
      cross join lateral (select case f.key
        when 'total' then existing.total_area when 'qQuote' then existing.asking_rent
        when 'qProp' then existing.management_fee when 'qFace' then existing.face_rent
        when 'qFree' then existing.rent_free_period when 'qVacArea' then existing.vacant_area end old_value) v
      where old_value is not null and old_value is distinct from (case when f.key='total'
        then c->>'total' else c->'before'->>f.key end)::double precision
        and old_value is distinct from (f.value::text)::double precision
    ) then raise exception 'BACKFILL_METRIC_CONFLICT'; end if;
    next_row:=existing;
    if patch?'total' or existing.total_area is null then next_row.total_area:=sub.total_area; end if;
    if patch?'qVacArea' or existing.vacant_area is null then next_row.vacant_area:=sub.vacant_area; end if;
    if patch?'qQuote' or existing.asking_rent is null then next_row.asking_rent:=sub.asking_rent; end if;
    if patch?'qProp' or existing.management_fee is null then next_row.management_fee:=sub.management_fee; end if;
    if patch?'qFace' or existing.face_rent is null then next_row.face_rent:=sub.face_rent; end if;
    if patch?'qFree' or existing.rent_free_period is null then next_row.rent_free_period:=sub.rent_free_period; end if;
    if next_row.vacant_area<0 or next_row.vacant_area>next_row.total_area or next_row.total_area<=0
      then raise exception 'BACKFILL_METRIC_CONFLICT'; end if;
    if next_row.vacant_area is distinct from existing.vacant_area or next_row.total_area is distinct from existing.total_area
      or existing.vacancy_rate is null then
      next_row.vacancy_rate:=round(100*next_row.vacant_area::numeric/next_row.total_area::numeric,2)/100;
    end if;
    if next_row.face_rent is distinct from existing.face_rent or next_row.rent_free_period is distinct from existing.rent_free_period
      or existing.net_effective_rent is null then
      next_row.net_effective_rent:=round(next_row.face_rent::numeric*(36-next_row.rent_free_period::numeric)/36,2);
    end if;
    insert into public.building_metrics as m(building_id,record_year,record_quarter,total_area,vacant_area,vacancy_rate,
      asking_rent,management_fee,face_rent,rent_free_period,net_effective_rent,is_locked,is_draft,locked_at,locked_by,data_source)
    values(sub.building_id,p_year,p_quarter,next_row.total_area,next_row.vacant_area,next_row.vacancy_rate,
      next_row.asking_rent,next_row.management_fee,next_row.face_rent,next_row.rent_free_period,next_row.net_effective_rent,
      true,false,clock_timestamp(),p_actor,'quarterly_submissions:'||sub.id::text)
    on conflict(building_id,record_year,record_quarter) do update set
      total_area=excluded.total_area,vacant_area=excluded.vacant_area,vacancy_rate=excluded.vacancy_rate,
      asking_rent=excluded.asking_rent,management_fee=excluded.management_fee,face_rent=excluded.face_rent,
      rent_free_period=excluded.rent_free_period,net_effective_rent=excluded.net_effective_rent,
      is_locked=true,is_draft=false,locked_at=excluded.locked_at,locked_by=p_actor,data_source=excluded.data_source,
      rent_qoq_change=case when m.net_effective_rent is not distinct from excluded.net_effective_rent then m.rent_qoq_change end,
      rent_yoy_change=case when m.net_effective_rent is not distinct from excluded.net_effective_rent then m.rent_yoy_change end,
      vacant_area_qoq_change=case when m.vacant_area is not distinct from excluded.vacant_area then m.vacant_area_qoq_change end;
    touched:=array_append(touched,sub.building_id::text);
  end loop;
  update private.quarterly_backfill_drafts set drafts=drafts-touched,modified=modified-touched,revision=revision+1
    where actor=p_actor and y=p_year and q=p_quarter and manager=p_admin;
  v_receipt:=v_receipt||jsonb_build_object('synced',cardinality(touched));
  update private.quarterly_backfill_receipts t set receipt=v_receipt
    where t.actor=p_actor and t.request_id=p_request;
  insert into public.audit_logs(user_id,action_type,request_source,module,target_table,target_id,details)
    values(p_actor::text,'QUARTERLY_BACKFILL_SYNC','server_rpc','update','building_metrics',p_request::text,
      jsonb_build_object('record_year',p_year,'record_quarter',p_quarter,'saved',v_receipt->'saved'));
  return v_receipt;
end $$;

create function public.submit_quarterly_backfill_v1(
  p_year int,p_quarter int,p_admin boolean,p_actor uuid,p_request uuid,p_rows jsonb,p_reason text
) returns jsonb language sql security definer set search_path='' as $$
  select public.submit_quarterly_backfill_v2(p_year,p_quarter,p_admin,p_actor,p_request,p_rows,p_reason,null)
$$;

revoke all on function public.read_quarterly_backfill_v1(int,int,boolean),
  public.save_quarterly_backfill_drafts_v1(int,int,boolean,uuid,int,jsonb),
  public.submit_quarterly_backfill_v1(int,int,boolean,uuid,uuid,jsonb,text),
  public.submit_quarterly_backfill_v2(int,int,boolean,uuid,uuid,jsonb,text,int)
  from public,anon,authenticated,service_role;
grant execute on function public.read_quarterly_backfill_v1(int,int,boolean),
  public.save_quarterly_backfill_drafts_v1(int,int,boolean,uuid,int,jsonb),
  public.submit_quarterly_backfill_v1(int,int,boolean,uuid,uuid,jsonb,text),
  public.submit_quarterly_backfill_v2(int,int,boolean,uuid,uuid,jsonb,text,int)
  to authenticated;
commit;
