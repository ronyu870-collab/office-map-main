begin;

alter table private.pitch_workspace_v2_shares
  add column allow_tour_booking boolean not null default false;
create index pitch_v2_shares_owner_revision
  on private.pitch_workspace_v2_shares(owner_id,project_id,project_revision,created_at desc);

drop function public.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb);
drop function private.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb);

create function private.pitch_workspace_v2_share_create(
  p_actor uuid,p_session uuid,p_request uuid,p_project uuid,p_revision integer,p_days integer,p_snapshot jsonb,p_allow_tour_booking boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  share private.pitch_workspace_v2_shares;
  report jsonb;
  issued_at timestamptz := clock_timestamp();
begin
  if p_request is null or p_days is null or p_days not in (1,7,30) or p_revision is null or p_revision<=0
    or p_allow_tour_booking is null
    or jsonb_typeof(p_snapshot) is distinct from 'object'
    or p_snapshot->>'format' is distinct from 'pitch-v2-presentation/1'
    or jsonb_typeof(p_snapshot->'title') is distinct from 'string'
    or jsonb_typeof(p_snapshot->'slides') is distinct from 'array'
    or octet_length(p_snapshot::text)>3000000
    or jsonb_path_exists(p_snapshot,'$.**.speakerNotes')
  then raise exception 'PITCH_INVALID' using errcode='22023'; end if;

  if p_allow_tour_booking and (
    jsonb_typeof(p_snapshot->'tourBuildings') is distinct from 'array'
    or jsonb_array_length(p_snapshot->'tourBuildings') not between 1 and 30
    or (p_snapshot->'slides'->(-1)->'interaction'->>'kind') is distinct from 'closing-contact'
  ) then raise exception 'PITCH_INVALID' using errcode='22023'; end if;

  perform 1 from public.pitch_projects where id=p_project and created_by=p_actor for share;
  if not found then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  report:=private.pitch_workspace_v2_share_report(p_actor,p_session,p_project,p_revision);
  if (select jsonb_agg(slide->'id' order by n) from jsonb_array_elements(p_snapshot->'slides') with ordinality s(slide,n))
    is distinct from (select jsonb_agg(page->'id' order by n) from jsonb_array_elements(report->'pages') with ordinality r(page,n)) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;

  insert into private.pitch_workspace_v2_shares(owner_id,owner_session,request_id,project_id,project_revision,days,snapshot,created_at,expires_at,allow_tour_booking)
    values(p_actor,p_session,p_request,p_project,p_revision,p_days,p_snapshot,issued_at,issued_at+make_interval(days=>p_days),p_allow_tour_booking)
    on conflict (owner_id,request_id) do nothing returning * into share;
  if found then
    insert into private.pitch_events(actor_id,session_id,action,target_id,after_value)
      values(p_actor,p_session,'workspace_share_v2_create',share.id::text,
        jsonb_build_object('projectId',p_project,'projectRevision',p_revision,'expiresAt',share.expires_at,'pageCount',jsonb_array_length(p_snapshot->'slides'),'allowTourBooking',p_allow_tour_booking));
  else
    select * into share from private.pitch_workspace_v2_shares where owner_id=p_actor and request_id=p_request;
    if share.expires_at<=clock_timestamp() or (share.project_id,share.project_revision,share.days,share.allow_tour_booking)
      is distinct from (p_project,p_revision,p_days,p_allow_tour_booking) then
      raise exception 'PITCH_CONFLICT' using errcode='23505';
    end if;
  end if;
  return jsonb_build_object('id',share.id,'expiresAt',share.expires_at);
end $$;

create or replace function private.pitch_workspace_v2_share_read(p_share uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare share private.pitch_workspace_v2_shares;
begin
  select * into share from private.pitch_workspace_v2_shares where id=p_share;
  if not found then return null; end if;
  if share.expires_at<=clock_timestamp() then return jsonb_build_object('status','unavailable'); end if;
  begin
    perform private.pitch_workspace_v2_share_report(share.owner_id,share.owner_session,share.project_id,share.project_revision);
  exception when insufficient_privilege or unique_violation then
    return jsonb_build_object('status','unavailable');
  end;
  return jsonb_build_object('status','ready','expiresAt',share.expires_at,'deck',share.snapshot,'allowTourBooking',share.allow_tour_booking);
end $$;

create function public.pitch_workspace_v2_share_create(
  p_actor uuid,p_session uuid,p_request uuid,p_project uuid,p_revision integer,p_days integer,p_snapshot jsonb,
  p_allow_tour_booking boolean default false
) returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_workspace_v2_share_create(p_actor,p_session,p_request,p_project,p_revision,p_days,p_snapshot,p_allow_tour_booking)
$$;

-- The visit key is random and specific to one open reader. No IP, user agent,
-- cookie or identity is retained. Each idempotent heartbeat adds a bounded interval.
create table private.pitch_workspace_v2_share_visits (
  share_id uuid not null references private.pitch_workspace_v2_shares(id) on delete cascade,
  visit_id uuid not null,
  request_id uuid not null,
  page integer not null check(page between 1 and 50),
  seconds integer not null check(seconds between 0 and 3600),
  created_at timestamptz not null default clock_timestamp(),
  primary key(share_id,visit_id,request_id)
);
create index pitch_v2_share_visits_recent on private.pitch_workspace_v2_share_visits(share_id,created_at);
create table private.pitch_workspace_v2_tour_requests (
  share_id uuid not null references private.pitch_workspace_v2_shares(id) on delete cascade,
  request_id uuid not null,
  buildings text[] not null check(cardinality(buildings) between 1 and 2),
  slot text not null check(slot in ('weekday-morning','weekday-afternoon','flexible')),
  name text not null check(char_length(name) between 1 and 60 and name !~ '[[:cntrl:]]'),
  contact text not null check(char_length(contact) between 3 and 120 and contact !~ '[[:cntrl:]]'),
  created_at timestamptz not null default clock_timestamp(),
  primary key(share_id,request_id)
);
create index pitch_v2_tour_requests_latest on private.pitch_workspace_v2_tour_requests(share_id,created_at desc,request_id);
alter table private.pitch_workspace_v2_share_visits enable row level security;
alter table private.pitch_workspace_v2_tour_requests enable row level security;
revoke all on private.pitch_workspace_v2_share_visits,private.pitch_workspace_v2_tour_requests
  from public,anon,authenticated,service_role;
grant select on private.pitch_workspace_v2_share_visits,private.pitch_workspace_v2_tour_requests to authenticated;

create function private.pitch_v2_engagement_can_read(p_actor uuid,p_session uuid,p_share uuid)
returns boolean language sql security definer set search_path='' as $$
  select exists (
    select 1 from private.pitch_workspace_v2_shares s
    where s.id=p_share and s.owner_id=p_actor and s.expires_at>clock_timestamp()
      and private.pitch_project_visible(p_actor,p_session,s.project_id,'client')
      and exists(select 1 from public.pitch_projects p where p.id=s.project_id and p.version=s.project_revision)
  )
$$;
create function private.pitch_v2_tours_can_read(p_actor uuid,p_session uuid,p_share uuid)
returns boolean language sql security definer set search_path='' as $$
  select exists (
    select 1 from private.pitch_workspace_v2_shares s
    where s.id=p_share and s.owner_id=p_actor and private.pitch_project_visible(p_actor,p_session,s.project_id,'read')
  )
$$;
create policy pitch_v2_share_visits_owner on private.pitch_workspace_v2_share_visits for select to authenticated
  using(private.pitch_v2_engagement_can_read((select auth.uid()),(select private.pitch_session()),share_id));
create policy pitch_v2_tour_requests_owner on private.pitch_workspace_v2_tour_requests for select to authenticated
  using(private.pitch_v2_tours_can_read((select auth.uid()),(select private.pitch_session()),share_id));

create function private.pitch_v2_engagement_lookup(p_share uuid)
returns private.pitch_workspace_v2_shares language plpgsql security definer set search_path='' as $$
declare share private.pitch_workspace_v2_shares;
begin
  select s.* into share from private.pitch_workspace_v2_shares s
    join public.pitch_projects p on p.id=s.project_id and p.version=s.project_revision
    where s.id=p_share and s.expires_at>clock_timestamp();
  if not found then raise exception 'PITCH_SHARE_UNAVAILABLE' using errcode='P0002'; end if;
  return share;
end $$;

create function private.pitch_v2_engagement_active(p_share uuid)
returns private.pitch_workspace_v2_shares language plpgsql security definer set search_path='' as $$
declare share private.pitch_workspace_v2_shares;
begin
  share:=private.pitch_v2_engagement_lookup(p_share);
  perform 1 from public.pitch_projects where id=share.project_id and version=share.project_revision for share;
  if not found then raise exception 'PITCH_SHARE_UNAVAILABLE' using errcode='P0002'; end if;
  select * into share from private.pitch_workspace_v2_shares where id=p_share for share;
  if not found then raise exception 'PITCH_SHARE_UNAVAILABLE' using errcode='P0002'; end if;
  begin
    perform private.pitch_workspace_v2_share_report(share.owner_id,share.owner_session,share.project_id,share.project_revision);
  exception when insufficient_privilege or unique_violation then
    raise exception 'PITCH_SHARE_UNAVAILABLE' using errcode='P0002';
  end;
  if share.expires_at<=clock_timestamp() then raise exception 'PITCH_SHARE_UNAVAILABLE' using errcode='P0002'; end if;
  return share;
end $$;

create function private.pitch_v2_share_telemetry(p_share uuid,p_visit uuid,p_request uuid,p_page integer,p_seconds integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  share private.pitch_workspace_v2_shares;
  prior private.pitch_workspace_v2_share_visits;
  at_time timestamptz;
  first_report timestamptz;
  visit_seconds bigint;
  recent bigint;
begin
  if p_visit is null or p_request is null or p_page is null or p_page not between 1 and 50
    or p_seconds is null or p_seconds not between 0 and 3600 then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  share:=private.pitch_v2_engagement_lookup(p_share);
  if p_page>jsonb_array_length(share.snapshot->'slides') then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;

  -- Serialize the quota check and write per link and operation across server instances.
  perform pg_advisory_xact_lock(hashtextextended(p_share::text,2026120801));
  select * into prior from private.pitch_workspace_v2_share_visits
    where share_id=p_share and visit_id=p_visit and request_id=p_request;
  if found then
    perform private.pitch_v2_engagement_active(p_share);
    if (prior.page,prior.seconds)<>(p_page,p_seconds) then raise exception 'PITCH_CONFLICT' using errcode='23505'; end if;
    return;
  end if;
  at_time:=clock_timestamp();
  if (select count(*) from private.pitch_workspace_v2_share_visits
      where share_id=p_share and created_at>at_time-interval '1 minute')>=120 then
    raise exception 'PITCH_RATE_LIMIT' using errcode='PT429';
  end if;
  select min(created_at),coalesce(sum(seconds),0),count(*) filter (where created_at>at_time-interval '1 minute')
    into first_report,visit_seconds,recent from private.pitch_workspace_v2_share_visits where share_id=p_share and visit_id=p_visit;
  -- Allow a brief network delay, with at most one hour credited per anonymous visit.
  if recent>=60 or visit_seconds+p_seconds>3600
    or visit_seconds+p_seconds>45+extract(epoch from at_time-coalesce(first_report,at_time)) then
    raise exception 'PITCH_RATE_LIMIT' using errcode='PT429';
  end if;
  perform private.pitch_v2_engagement_active(p_share);
  insert into private.pitch_workspace_v2_share_visits(share_id,visit_id,request_id,page,seconds)
    values(p_share,p_visit,p_request,p_page,p_seconds);
end $$;

create function private.pitch_v2_tour_request(
  p_share uuid,p_request uuid,p_buildings text[],p_slot text,p_name text,p_contact text
) returns void language plpgsql security definer set search_path='' as $$
declare share private.pitch_workspace_v2_shares; prior private.pitch_workspace_v2_tour_requests; names text[]; at_time timestamptz;
begin
  if p_request is null or p_buildings is null or array_ndims(p_buildings) is distinct from 1
    or cardinality(p_buildings) not between 1 and 2 or p_slot is null
    or p_slot not in ('weekday-morning','weekday-afternoon','flexible')
    or p_name is null or char_length(p_name) not between 1 and 60 or p_name<>btrim(p_name) or p_name ~ '[[:cntrl:]]'
    or p_contact is null or char_length(p_contact) not between 3 and 120 or p_contact<>btrim(p_contact) or p_contact ~ '[[:cntrl:]]'
    or exists(select 1 from unnest(p_buildings) name where name is null or char_length(name) not between 1 and 100)
    or (select count(distinct name) from unnest(p_buildings) name)<>cardinality(p_buildings) then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  share:=private.pitch_v2_engagement_lookup(p_share);
  if not share.allow_tour_booking then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  if not coalesce(share.snapshot->'tourBuildings' ?& p_buildings,false) then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  select array_agg(name order by name) into names from unnest(p_buildings) name;
  perform pg_advisory_xact_lock(hashtextextended(p_share::text,2026120802));
  select * into prior from private.pitch_workspace_v2_tour_requests where share_id=p_share and request_id=p_request;
  if found then
    perform private.pitch_v2_engagement_active(p_share);
    if (prior.buildings,prior.slot,prior.name,prior.contact) is distinct from (names,p_slot,p_name,p_contact) then
      raise exception 'PITCH_CONFLICT' using errcode='23505';
    end if;
    return;
  end if;
  at_time:=clock_timestamp();
  if (select count(*) from private.pitch_workspace_v2_tour_requests where share_id=p_share and created_at>at_time-interval '10 minutes')>=5
    or (select count(*) from private.pitch_workspace_v2_tour_requests where share_id=p_share and created_at>at_time-interval '1 day')>=20 then
    raise exception 'PITCH_RATE_LIMIT' using errcode='PT429';
  end if;
  perform private.pitch_v2_engagement_active(p_share);
  insert into private.pitch_workspace_v2_tour_requests(share_id,request_id,buildings,slot,name,contact)
    values(p_share,p_request,names,p_slot,p_name,p_contact);
end $$;

create function private.pitch_v2_share_insights(p_actor uuid,p_session uuid,p_project uuid,p_revision integer,p_share uuid,p_offset integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare share private.pitch_workspace_v2_shares; active_link jsonb;
begin
  if p_offset is null or p_offset not between 0 and 1000000 or p_revision is null or p_revision<1 then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  if not private.pitch_project_visible(p_actor,p_session,p_project,'read') then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  if private.pitch_project_visible(p_actor,p_session,p_project,'client') then
    select * into share from private.pitch_workspace_v2_shares
      where owner_id=p_actor and project_id=p_project and project_revision=p_revision and expires_at>clock_timestamp()
        and (p_share is null or id=p_share)
        and private.pitch_access(owner_id,owner_session,p_cap=>'client')
      order by created_at desc,id desc limit 1;
    if found then
      begin
        perform private.pitch_v2_engagement_active(share.id);
        active_link:=jsonb_build_object(
          'id',share.id,'expiresAt',share.expires_at,
          'visits',(select count(distinct visit_id) from private.pitch_workspace_v2_share_visits where share_id=share.id),
          'longestPage',(select page from private.pitch_workspace_v2_share_visits where share_id=share.id
            group by page having sum(seconds)>0 order by sum(seconds) desc,page limit 1)
        );
      exception when no_data_found then
        active_link:=null;
      end;
    end if;
  end if;
  return jsonb_build_object(
    'activeLink',active_link,
    'tourCount',(select count(*) from private.pitch_workspace_v2_tour_requests r join private.pitch_workspace_v2_shares s on s.id=r.share_id
      where s.owner_id=p_actor and s.project_id=p_project),
    'tours',(select coalesce(jsonb_agg(jsonb_build_object('requestId',r.request_id,'shareId',r.share_id,'createdAt',r.created_at,
      'buildings',r.buildings,'slot',r.slot,'name',r.name,'contact',r.contact) order by r.created_at desc,r.share_id,r.request_id),'[]'::jsonb)
      from (select bookings.* from private.pitch_workspace_v2_tour_requests bookings
        join private.pitch_workspace_v2_shares s on s.id=bookings.share_id
        where s.owner_id=p_actor and s.project_id=p_project
        order by bookings.created_at desc,bookings.share_id,bookings.request_id limit 25 offset p_offset) r)
  );
end $$;

create function public.pitch_v2_share_telemetry(p_share uuid,p_visit uuid,p_request uuid,p_page integer,p_seconds integer)
returns void language sql security invoker set search_path='' as $$
  select private.pitch_v2_share_telemetry(p_share,p_visit,p_request,p_page,p_seconds)
$$;
create function public.pitch_v2_tour_request(p_share uuid,p_request uuid,p_buildings text[],p_slot text,p_name text,p_contact text)
returns void language sql security invoker set search_path='' as $$
  select private.pitch_v2_tour_request(p_share,p_request,p_buildings,p_slot,p_name,p_contact)
$$;
create function public.pitch_v2_share_insights(p_actor uuid,p_session uuid,p_project uuid,p_revision integer,p_share uuid,p_offset integer)
returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_v2_share_insights(p_actor,p_session,p_project,p_revision,p_share,p_offset)
$$;

revoke all on function private.pitch_v2_engagement_active(uuid),private.pitch_v2_engagement_lookup(uuid),
  private.pitch_v2_engagement_can_read(uuid,uuid,uuid),private.pitch_v2_tours_can_read(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.pitch_v2_engagement_can_read(uuid,uuid,uuid),
  private.pitch_v2_tours_can_read(uuid,uuid,uuid) to authenticated;
revoke all on function
  private.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb,boolean),
  public.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb,boolean),
  private.pitch_v2_share_telemetry(uuid,uuid,uuid,integer,integer),public.pitch_v2_share_telemetry(uuid,uuid,uuid,integer,integer),
  private.pitch_v2_tour_request(uuid,uuid,text[],text,text,text),public.pitch_v2_tour_request(uuid,uuid,text[],text,text,text),
  private.pitch_v2_share_insights(uuid,uuid,uuid,integer,uuid,integer),public.pitch_v2_share_insights(uuid,uuid,uuid,integer,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function
  private.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb,boolean),
  public.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb,boolean),
  private.pitch_v2_share_telemetry(uuid,uuid,uuid,integer,integer),public.pitch_v2_share_telemetry(uuid,uuid,uuid,integer,integer),
  private.pitch_v2_tour_request(uuid,uuid,text[],text,text,text),public.pitch_v2_tour_request(uuid,uuid,text[],text,text,text),
  private.pitch_v2_share_insights(uuid,uuid,uuid,integer,uuid,integer),public.pitch_v2_share_insights(uuid,uuid,uuid,integer,uuid,integer)
  to service_role;

commit;
