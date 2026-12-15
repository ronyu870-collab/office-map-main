begin;

alter table public.lease_expiry_reviews
  add column if not exists assigned_to uuid references auth.users(id) on delete set null,
  add column if not exists assigned_at timestamptz,
  add column if not exists assigned_by uuid references auth.users(id) on delete set null;
create index if not exists lease_expiry_reviews_assignee_idx on public.lease_expiry_reviews(assigned_to)
  where assigned_to is not null;

alter table public.user_notifications drop constraint if exists user_notifications_category_check;
alter table public.user_notifications add constraint user_notifications_category_check
  check(category in ('quarter_open','admin_override','lease_transfer_mention','admin_feedback','tour_request','lease_expiry_assignment'));

-- Existing notices may have copied tenant names into the inbox. Replace their
-- summaries and classify old keys before applying the new producer.
update public.user_notifications
set summary='请打开租约到期工作台查看分派。',
    source_scope=case when dedupe_key like 'lease-expiry-assignment:live:%' then 'shared' else 'admin_history' end,
    target_href='/lease-submission/expiry?assignedTo='||user_id||
      case when dedupe_key like 'lease-expiry-assignment:live:%' then '' else '&source=history' end
where category='lease_expiry_assignment'
  and (summary is distinct from '请打开租约到期工作台查看分派。'
    or source_scope is distinct from
      case when dedupe_key like 'lease-expiry-assignment:live:%' then 'shared' else 'admin_history' end);

create or replace function private.notify_lease_expiry_assignment_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.assigned_to is null or new.assigned_to is not distinct from new.assigned_by then return new; end if;
  if tg_op='UPDATE' and old.assigned_to is not distinct from new.assigned_to then return new; end if;
  insert into public.user_notifications(user_id,category,title,summary,target_href,dedupe_key,source_scope)
    select a.user_id,'lease_expiry_assignment','有租约到期线索待跟进','请打开租约到期工作台查看分派。',
      '/lease-submission/expiry?assignedTo='||a.user_id||
        case when new.source_kind='history' then '&source=history' else '' end,
      'lease-expiry-assignment:'||new.source_kind||':'||new.source_id||':'||new.revision,
      case when new.source_kind='history' then 'admin_history' else 'shared' end
    from private.lease_expiry_assignees_v1() a
    where a.user_id=new.assigned_to and (new.source_kind='live' or a.can_read_history)
    on conflict(user_id,dedupe_key) do nothing;
  return new;
end $$;
revoke all on function private.notify_lease_expiry_assignment_v1() from public,anon,authenticated,service_role;
drop trigger if exists lease_expiry_assignment_notification on public.lease_expiry_reviews;
create trigger lease_expiry_assignment_notification after insert or update of assigned_to on public.lease_expiry_reviews
  for each row execute function private.notify_lease_expiry_assignment_v1();

create or replace function private.lease_expiry_assignees_v1()
returns table(user_id uuid, label text, can_read_history boolean)
language sql stable set search_path='' as $$
  with config as (
    select jsonb_object_agg(key,value) doc from public.site_system_config
      where key in ('module_flags','role_ai_policy') and schema_version=1
  )
  select r.user_id,coalesce(nullif(btrim(r.chinese_name),''),nullif(btrim(r.full_name),''),'未登记姓名'),
    r.role='admin'
    from public.user_roles r join auth.users u on u.id=r.user_id cross join config
    cross join lateral (select jsonb_build_object('role',r.role,'active',true,'config',config.doc) context) c
    where not r.is_offboarded and r.session_id is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and coalesce(to_jsonb(u)->'raw_app_meta_data'->>'must_change_password','false')<>'true'
      and private.unified_allowed(c.context,'lease_expiry')
      and private.unified_allowed(c.context,'business_read')
$$;
revoke all on function private.lease_expiry_assignees_v1() from public,anon,authenticated,service_role;

drop function if exists public.lease_expiry_context_list(uuid,date,integer,text,boolean);
drop function if exists public.lease_expiry_review_list(uuid,date,integer,text,text,text);
drop function if exists public.lease_expiry_context_list(uuid,date,integer);
drop function if exists private.lease_expiry_context_list(uuid,date,integer);
drop function if exists public.lease_expiry_review_list(uuid,date,integer,text,text);
drop function if exists private.lease_expiry_context_list(uuid,date,integer,text,boolean);
drop function if exists private.lease_expiry_list_v2(uuid,date,integer,text,text,text,boolean);
drop function if exists private.lease_expiry_list_v2(uuid,date,integer,text,text);
drop function if exists public.lease_expiry_review_save(uuid,uuid,integer,text,uuid,text,text,text,text);
drop function if exists private.lease_expiry_save_v2(uuid,uuid,integer,text,uuid,text,text,text,text);

create or replace function private.lease_expiry_list_v2(
  p_actor uuid, p_as_of date, p_page integer default 1, p_query text default '', p_scope text default 'window',
  p_assignee text default '', p_export boolean default false, p_source_kind text default 'live'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb; allow_history boolean;
begin
  perform private.lease_expiry_assert_admin(p_actor);
  select role='admin' into allow_history from public.user_roles where user_id=p_actor;
  if p_source_kind='history' and allow_history is not true then
    raise exception using errcode='42501',message='EXPIRY_SOURCE_DENIED';
  end if;
  if p_as_of is null or p_as_of not between date '2000-01-01' and date '2100-12-31'
    or p_page is null or p_page not between 1 and 10000 or p_query is null or length(p_query)>100
    or p_scope is null or p_scope not in ('window','saved') or p_export is null or p_assignee is null
    or p_source_kind is null or p_source_kind not in ('live','history')
    or (p_assignee not in ('','unassigned') and p_assignee !~ '^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$') then
    raise exception using errcode='22023',message='F6_INVALID_INPUT';
  end if;
  with periods as (
    select v.source_record_id id,v.record_source source_kind,true source_available,v.company,v.new_building,v.transaction_period_start,
      case when v.lease_term_months between 1 and 120 and v.lease_term_months=trunc(v.lease_term_months)
        and v.transaction_time_precision in ('date','quarter')
        then (v.transaction_period_start+make_interval(months=>v.lease_term_months::int))::date end proxy_start,
      case when v.lease_term_months between 1 and 120 and v.lease_term_months=trunc(v.lease_term_months)
        and v.transaction_time_precision in ('date','quarter')
        then (v.transaction_period_end+make_interval(months=>v.lease_term_months::int))::date end proxy_end
    from public.lease_transactions_read_v1 v where v.record_source=p_source_kind
    union all
    -- A deleted operational deal leaves a read-only note snapshot, never a live opportunity.
    select r.source_id,r.source_kind,false,r.source_snapshot->>'company',r.source_snapshot->>'building',
      null::date,null::date,null::date from public.lease_expiry_reviews r
      where p_scope='saved' and p_source_kind='live' and r.source_kind='live' and r.live_source_id is null
  ), filtered as (
    select p.* from periods p left join public.lease_expiry_reviews r
      on r.source_kind=p.source_kind and r.source_id=p.id
    where (p_assignee='' or (p_assignee='unassigned' and r.assigned_to is null)
      or r.assigned_to::text=lower(p_assignee)) and
      ((p_scope='window' and p.proxy_start < (p_as_of+interval '6 months')::date and p.proxy_end>=p_as_of)
       or (p_scope='saved' and exists(select 1 from public.lease_expiry_reviews r where r.source_id=p.id and r.source_kind=p.source_kind
         and (p.source_kind='history' or (r.live_source_id is not null)=p.source_available))))
      and (p_query='' or position(lower(p_query) in lower(coalesce(p.company,'')||' '||coalesce(p.new_building,'')))>0)
  ), page as (
    select * from filtered order by proxy_start nulls last,source_kind,id limit case when p_export then 10001 else 25 end offset case when p_export then 0 else (p_page-1)*25 end
  ), items as (
    select p.id,p.source_kind,p.proxy_start,jsonb_build_object(
      'source_kind',p.source_kind,'source_available',p.source_available,
      'source',s.snapshot,'source_fingerprint',md5(s.snapshot::text),
      'proxy_start',p.proxy_start,'proxy_end',p.proxy_end,
      -- A name-based clue, never an automatic renewal decision or customer identity.
      'has_later_name_match',exists(select 1 from public.lease_transactions_read_v1 v
        where v.record_source=p_source_kind and nullif(trim(p.company),'') is not null and nullif(trim(p.new_building),'') is not null
          and trim(v.company)=trim(p.company) and trim(v.new_building)=trim(p.new_building)
          and v.transaction_period_start>p.transaction_period_start),
      'review',to_jsonb(r)-'history_source_id'-'live_source_id',
      'assigned_name',coalesce(nullif(btrim(staff.chinese_name),''),nullif(btrim(staff.full_name),''))
    ) item from page p
      left join public.lease_expiry_reviews r on r.source_id=p.id and r.source_kind=p.source_kind
        and (p.source_kind='history' or (r.live_source_id is not null)=p.source_available)
      left join public.user_roles staff on staff.user_id=r.assigned_to
      cross join lateral (select case when p.source_available then private.lease_expiry_source_v2(p.source_kind,p.id) else r.source_snapshot end snapshot) s
  ) select jsonb_build_object('items',coalesce((select jsonb_agg(item order by proxy_start nulls last,source_kind,id) from items),'[]'::jsonb),
    'total',(select count(*) from filtered),'page',p_page,'page_size',25,
    'as_of',p_as_of,'window_end',(p_as_of+interval '6 months')::date) into result;
  return result;
end;
$$;

create or replace function private.lease_expiry_save_v2(
 p_actor uuid,p_source_id uuid,p_expected_revision integer,p_source_fingerprint text,p_request_id uuid,
 p_status text,p_notes text,p_evidence_reference text,p_source_kind text,
 p_assigned_to uuid default null,p_update_assignment boolean default false,p_assignment_only boolean default false
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare snapshot jsonb; prior jsonb; saved jsonb; body jsonb; event public.lease_expiry_review_events%rowtype;
  update_assignment boolean := coalesce(p_update_assignment,false) or p_assigned_to is not null;
begin
  perform private.lease_expiry_assert_admin(p_actor);
  if not private.service_business_write(p_actor) or (p_source_kind='history' and not exists(
      select from public.user_roles where user_id=p_actor and role='admin'))
    then raise exception 'EXPIRY_SOURCE_DENIED' using errcode='42501'; end if;
  if p_source_kind is null or p_source_kind not in ('history','live') or p_source_id is null or p_request_id is null or p_expected_revision is null or p_expected_revision<0
    or p_status is null or p_status not in ('pending','missing_info','source_conflict')
    or p_notes is null or length(p_notes)>4000 or p_evidence_reference is null or length(p_evidence_reference)>1000
    or p_source_fingerprint is null or p_source_fingerprint !~ '^[0-9a-f]{32}$'
    or (p_status<>'pending' and length(trim(p_notes))=0) then
    raise exception using errcode='22023',message='F6_INVALID_INPUT';
  end if;
  body:=jsonb_build_object('source_id',p_source_id,'revision',p_expected_revision,
    'fingerprint',p_source_fingerprint,'status',p_status,'notes',p_notes,'evidence_reference',p_evidence_reference);
  -- Keep the historical body shape for retries issued before this upgrade.
  if p_source_kind='live' then body:=body||jsonb_build_object('source_kind','live'); end if;
  if update_assignment then body:=body||jsonb_build_object('assigned_to',p_assigned_to); end if;
  if p_assignment_only then body:=(body-'notes'-'status'-'evidence_reference')||'{"assignment_only":true}'::jsonb; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text||p_request_id::text,0));
  select * into event from public.lease_expiry_review_events where actor_id=p_actor and request_id=p_request_id;
  if found then
    if event.request_body<>body then raise exception using errcode='P0001',message='F6_REQUEST_CONFLICT'; end if;
    return event.result||jsonb_build_object('source_kind',p_source_kind);
  end if;
  if update_assignment and p_assigned_to is not null then
    perform 1 from public.user_roles r join auth.users u on u.id=r.user_id
      where r.user_id=p_assigned_to for share of r,u;
    if not exists(select from private.lease_expiry_assignees_v1() a where a.user_id=p_assigned_to
        and (p_source_kind='live' or a.can_read_history)) then
      raise exception using errcode='22023',message='F6_ASSIGNEE_UNAVAILABLE';
    end if;
  end if;
  -- The source row lock also serializes the first save before a draft row exists.
  if p_source_kind='history' then
    perform 1 from public.lease_transactions_history where id=p_source_id for update;
  else
    perform 1 from public.lease_transactions_active_v1 where id=p_source_id for update;
  end if;
  if not found then raise exception using errcode='P0002',message='F6_SOURCE_NOT_FOUND'; end if;
  snapshot:=private.lease_expiry_source_v2(p_source_kind,p_source_id);
  if snapshot is null or md5(snapshot::text)<>p_source_fingerprint then
    raise exception using errcode='P0001',message='F6_SOURCE_CHANGED';
  end if;
  select to_jsonb(r)-'history_source_id'-'live_source_id' into prior from public.lease_expiry_reviews r where source_id=p_source_id and source_kind=p_source_kind for update;
  if p_source_kind='live' and exists(select 1 from public.lease_expiry_reviews where source_kind='live' and source_id=p_source_id and live_source_id is null) then
    raise exception using errcode='P0002',message='F6_SOURCE_NOT_FOUND';
  end if;
  if coalesce((prior->>'revision')::int,0)<>p_expected_revision then
    raise exception using errcode='P0001',message='F6_REVISION_CONFLICT';
  end if;
  insert into public.lease_expiry_reviews(
    source_kind,source_id,live_source_id,revision,status,notes,evidence_reference,
    source_snapshot,source_fingerprint,updated_by,assigned_to,assigned_at,assigned_by
  ) values(
    p_source_kind,p_source_id,case when p_source_kind='live' then p_source_id end,
    p_expected_revision+1,p_status,p_notes,p_evidence_reference,snapshot,p_source_fingerprint,p_actor,
    p_assigned_to,case when p_assigned_to is not null then clock_timestamp() end,
    case when p_assigned_to is not null then p_actor end
  )
  on conflict(source_kind,source_id) do update set
    revision=excluded.revision,
    status=case when p_assignment_only then lease_expiry_reviews.status else excluded.status end,
    notes=case when p_assignment_only then lease_expiry_reviews.notes else excluded.notes end,
    evidence_reference=case when p_assignment_only then lease_expiry_reviews.evidence_reference else excluded.evidence_reference end,
    source_snapshot=case when p_assignment_only then lease_expiry_reviews.source_snapshot else excluded.source_snapshot end,
    source_fingerprint=case when p_assignment_only then lease_expiry_reviews.source_fingerprint else excluded.source_fingerprint end,
    updated_by=excluded.updated_by,updated_at=now(),
    assigned_at=case when update_assignment and lease_expiry_reviews.assigned_to is distinct from excluded.assigned_to
      then excluded.assigned_at else lease_expiry_reviews.assigned_at end,
    assigned_by=case when update_assignment and lease_expiry_reviews.assigned_to is distinct from excluded.assigned_to
      then excluded.assigned_by else lease_expiry_reviews.assigned_by end,
    assigned_to=case when update_assignment then excluded.assigned_to else lease_expiry_reviews.assigned_to end
  returning to_jsonb(lease_expiry_reviews.*)-'history_source_id'-'live_source_id' into saved;
  -- Failure here rolls back the draft too; idempotent retries do not duplicate this event.
  insert into public.lease_expiry_review_events(actor_id,request_id,source_kind,source_id,request_body,previous_review,result)
    values(p_actor,p_request_id,p_source_kind,p_source_id,body,prior,saved);
  insert into public.audit_logs(user_id,action_type,details,request_source,module,target_table,target_id)
    values(p_actor::text,'LEASE_EXPIRY_REVIEW_SAVE',
      jsonb_build_object('request_id',p_request_id,'revision',p_expected_revision+1,'status',p_status,'source_kind',p_source_kind)
      ||case when update_assignment then jsonb_build_object(
        'assigned_to_before',prior->'assigned_to','assigned_to_after',saved->'assigned_to') else '{}'::jsonb end,
      'server','intelligence','lease_expiry_reviews' ,case when p_source_kind='history' then p_source_id::text else 'live:'||p_source_id::text end);
  -- Existing snapshot_audit_actor trigger preserves identity even after staff leave.
  return saved;
end;
$$;

create or replace function private.lease_expiry_context_list(
  p_actor uuid,p_as_of date,p_page integer default 1,p_assignee text default '',p_export boolean default false,p_source_kind text default 'live'
) returns jsonb language plpgsql security definer set search_path='' as $$
declare base jsonb; enriched jsonb; directory jsonb;
begin
  base:=private.lease_expiry_list_v2(p_actor,p_as_of,p_page,'','window',p_assignee,p_export,p_source_kind);
  select coalesce(jsonb_agg(e.item || jsonb_build_object('details',jsonb_build_object(
    'area_sqm',v.area_sqm,'face_rent',v.face_rent,'industry',v.industry,
    'sub_industry',v.sub_industry,'sub_market',v.sub_market
  )) order by e.ord),'[]'::jsonb) into enriched
  from jsonb_array_elements(base->'items') with ordinality e(item,ord)
  left join public.lease_transactions_read_v1 v on v.source_record_id=(e.item->'source'->>'id')::uuid
    and v.record_source=e.item->>'source_kind';
  select coalesce(jsonb_agg(jsonb_build_object('id',a.user_id,'name',a.label,
    'canReadHistory',a.can_read_history) order by a.label,a.user_id),'[]'::jsonb) into directory
    from private.lease_expiry_assignees_v1() a where not p_export;
  return base||jsonb_build_object('items',enriched,'assignees',directory,
    'can_assign',private.service_business_write(p_actor));
end $$;

create or replace function private.lease_expiry_assign_batch_v1(p_actor uuid,p_assignments jsonb,p_assigned_to uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item record; changes jsonb := '[]'::jsonb;
begin
  perform private.lease_expiry_assert_admin(p_actor);
  if not private.service_business_write(p_actor) then
    raise exception using errcode='42501',message='EXPIRY_SOURCE_DENIED';
  end if;
  if jsonb_typeof(p_assignments) is distinct from 'array' then
    raise exception using errcode='22023',message='F6_INVALID_INPUT'; end if;
  if jsonb_array_length(p_assignments) not between 1 and 25 or
    jsonb_array_length(p_assignments)<>(select count(distinct (r->>'source_kind',r->>'source_id'))
      from jsonb_array_elements(p_assignments) r) then
    raise exception using errcode='22023',message='F6_INVALID_INPUT'; end if;
  for item in
    select * from jsonb_to_recordset(p_assignments) as r(
      source_kind text,source_id uuid,expected_revision int,source_fingerprint text,request_id uuid
    ) order by source_kind,source_id
  loop
    changes:=changes||jsonb_build_array(private.lease_expiry_save_v2(
      p_actor,item.source_id,item.expected_revision,item.source_fingerprint,item.request_id,
      'pending','','',item.source_kind,p_assigned_to,true,true
    ));
  end loop;
  return changes;
end $$;

create or replace function public.lease_expiry_context_list(
  p_actor uuid,p_as_of date,p_page integer default 1,p_assignee text default '',p_export boolean default false,p_source_kind text default 'live'
) returns jsonb language sql security invoker set search_path='' as $$
  select private.lease_expiry_context_list(p_actor,p_as_of,p_page,p_assignee,p_export,p_source_kind);
$$;
create or replace function public.lease_expiry_review_list(
  p_actor uuid,p_as_of date,p_page integer default 1,p_query text default '',p_scope text default 'window',
  p_assignee text default '',p_source_kind text default 'live'
) returns jsonb language sql security invoker set search_path='' as $$
  select private.lease_expiry_list_v2(p_actor,p_as_of,p_page,p_query,p_scope,p_assignee,false,p_source_kind);
$$;
create or replace function public.lease_expiry_review_save(
  p_actor uuid,p_source_id uuid,p_expected_revision integer,p_source_fingerprint text,p_request_id uuid,
  p_status text,p_notes text,p_evidence_reference text,p_source_kind text default 'history',
  p_assigned_to uuid default null,p_update_assignment boolean default false
) returns jsonb language sql security invoker set search_path='' as $$
  select private.lease_expiry_save_v2(p_actor,p_source_id,p_expected_revision,p_source_fingerprint,p_request_id,
    p_status,p_notes,p_evidence_reference,p_source_kind,p_assigned_to,p_update_assignment);
$$;
create or replace function public.lease_expiry_review_save(p_actor uuid,p_assignments jsonb,p_assigned_to uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.lease_expiry_assign_batch_v1(p_actor,p_assignments,p_assigned_to);
$$;

revoke all on function
  private.lease_expiry_list_v2(uuid,date,integer,text,text,text,boolean,text),
  private.lease_expiry_context_list(uuid,date,integer,text,boolean,text),
  private.lease_expiry_save_v2(uuid,uuid,integer,text,uuid,text,text,text,text,uuid,boolean,boolean),
  private.lease_expiry_assign_batch_v1(uuid,jsonb,uuid),
  public.lease_expiry_context_list(uuid,date,integer,text,boolean,text),
  public.lease_expiry_review_list(uuid,date,integer,text,text,text,text),
  public.lease_expiry_review_save(uuid,uuid,integer,text,uuid,text,text,text,text,uuid,boolean),
  public.lease_expiry_review_save(uuid,jsonb,uuid)
from public,anon,authenticated,service_role;
grant execute on function
  private.lease_expiry_list_v2(uuid,date,integer,text,text,text,boolean,text),
  private.lease_expiry_context_list(uuid,date,integer,text,boolean,text),
  private.lease_expiry_save_v2(uuid,uuid,integer,text,uuid,text,text,text,text,uuid,boolean,boolean),
  private.lease_expiry_assign_batch_v1(uuid,jsonb,uuid),
  public.lease_expiry_context_list(uuid,date,integer,text,boolean,text),
  public.lease_expiry_review_list(uuid,date,integer,text,text,text,text),
  public.lease_expiry_review_save(uuid,uuid,integer,text,uuid,text,text,text,text,uuid,boolean),
  public.lease_expiry_review_save(uuid,jsonb,uuid)
to service_role;

-- change_lease_version_v1 moves the review by updating its source key in place.
-- Assignment fields and the original review snapshot follow that same row.
notify pgrst,'reload schema';
commit;
