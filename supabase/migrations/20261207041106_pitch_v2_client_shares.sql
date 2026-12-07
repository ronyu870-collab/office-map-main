begin;

-- This public viewer only releases a frozen copy of reviewed, saved pages.
create table private.pitch_workspace_v2_shares (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_session uuid not null,
  request_id uuid not null,
  project_id uuid not null references public.pitch_projects(id) on delete cascade,
  project_revision integer not null check(project_revision > 0),
  days integer not null check(days in (1,7,30)),
  snapshot jsonb not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  unique (owner_id,request_id),
  check (expires_at = created_at + make_interval(days=>days))
);
create index pitch_workspace_v2_shares_project on private.pitch_workspace_v2_shares(project_id);
alter table private.pitch_workspace_v2_shares enable row level security;
revoke all on private.pitch_workspace_v2_shares from public, anon, authenticated, service_role;

create function private.pitch_workspace_v2_share_report(p_actor uuid,p_session uuid,p_project uuid,p_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare report jsonb;
begin
  report:=private.pitch_studio_access(p_actor,p_session,jsonb_build_object(
    'action','export_eligibility','audience','client','projectId',p_project
  ));
  if (report->>'projectVersion')::integer is distinct from p_revision then
    raise exception 'PITCH_CONFLICT' using errcode='23505';
  end if;
  if report->>'audienceAllowed' is distinct from 'true'
    or jsonb_array_length(report->'pages') not between 1 and 50
    or exists(select 1 from jsonb_array_elements(report->'pages') page
      where jsonb_array_length(page->'reasons')>0) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  return report;
end $$;

create function private.pitch_workspace_v2_share_create(
  p_actor uuid,p_session uuid,p_request uuid,p_project uuid,p_revision integer,p_days integer,p_snapshot jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  share private.pitch_workspace_v2_shares;
  report jsonb;
  issued_at timestamptz := clock_timestamp();
begin
  if p_request is null or p_days is null or p_days not in (1,7,30) or p_revision is null or p_revision<=0
    or jsonb_typeof(p_snapshot) is distinct from 'object'
    or p_snapshot->>'format' is distinct from 'pitch-v2-presentation/1'
    or jsonb_typeof(p_snapshot->'title') is distinct from 'string'
    or jsonb_typeof(p_snapshot->'slides') is distinct from 'array'
    or octet_length(p_snapshot::text)>3000000
    or jsonb_path_exists(p_snapshot,'$.**.speakerNotes')
  then raise exception 'PITCH_INVALID' using errcode='22023'; end if;

  perform 1 from public.pitch_projects where id=p_project and created_by=p_actor for share;
  if not found then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  report:=private.pitch_workspace_v2_share_report(p_actor,p_session,p_project,p_revision);
  if (select jsonb_agg(slide->'id' order by n) from jsonb_array_elements(p_snapshot->'slides') with ordinality s(slide,n))
    is distinct from (select jsonb_agg(page->'id' order by n) from jsonb_array_elements(report->'pages') with ordinality r(page,n)) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;

  insert into private.pitch_workspace_v2_shares(owner_id,owner_session,request_id,project_id,project_revision,days,snapshot,created_at,expires_at)
    values(p_actor,p_session,p_request,p_project,p_revision,p_days,p_snapshot,issued_at,issued_at+make_interval(days=>p_days))
    on conflict (owner_id,request_id) do nothing returning * into share;
  if found then
    insert into private.pitch_events(actor_id,session_id,action,target_id,after_value)
      values(p_actor,p_session,'workspace_share_v2_create',share.id::text,
        jsonb_build_object('projectId',p_project,'projectRevision',p_revision,'expiresAt',share.expires_at,'pageCount',jsonb_array_length(p_snapshot->'slides')));
  else
    select * into share from private.pitch_workspace_v2_shares where owner_id=p_actor and request_id=p_request;
    if (share.project_id,share.project_revision,share.days) is distinct from (p_project,p_revision,p_days) then
      raise exception 'PITCH_CONFLICT' using errcode='23505';
    end if;
  end if;
  return jsonb_build_object('id',share.id,'expiresAt',share.expires_at);
end $$;

create function private.pitch_workspace_v2_share_read(p_share uuid)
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
  return jsonb_build_object('status','ready','expiresAt',share.expires_at,'deck',share.snapshot);
end $$;

create function public.pitch_workspace_v2_share_create(
  p_actor uuid,p_session uuid,p_request uuid,p_project uuid,p_revision integer,p_days integer,p_snapshot jsonb
) returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_workspace_v2_share_create(p_actor,p_session,p_request,p_project,p_revision,p_days,p_snapshot)
$$;
create function public.pitch_workspace_v2_share_read(p_share uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_workspace_v2_share_read(p_share)
$$;
revoke all on function
  private.pitch_workspace_v2_share_report(uuid,uuid,uuid,integer),
  private.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb), private.pitch_workspace_v2_share_read(uuid),
  public.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb), public.pitch_workspace_v2_share_read(uuid)
  from public,anon,authenticated,service_role;
grant execute on function
  private.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb), private.pitch_workspace_v2_share_read(uuid),
  public.pitch_workspace_v2_share_create(uuid,uuid,uuid,uuid,integer,integer,jsonb), public.pitch_workspace_v2_share_read(uuid)
  to service_role;
commit;
