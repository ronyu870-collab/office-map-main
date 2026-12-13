begin;

-- No rows are provisioned by this migration. One explicit organization per editor.
create table if not exists private.pitch_personal_grants (
  user_id uuid primary key references auth.users(id) on delete cascade,
  organization_id text not null check (organization_id = btrim(organization_id) and length(organization_id) between 1 and 120),
  granted_by uuid not null references auth.users(id),
  approval text not null check (btrim(approval) <> ''),
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null,
  revoked_at timestamptz,
  check (valid_until > valid_from and isfinite(valid_from) and isfinite(valid_until)),
  check (granted_by <> user_id)
);
alter table private.pitch_personal_grants enable row level security;
revoke all on private.pitch_personal_grants from public,anon,authenticated,service_role;

-- Never turn a personal grant into a team, asset, query, model or client grant.
create or replace function private.pitch_personal_org(p_actor uuid,p_session uuid)
returns text language sql stable security definer set search_path='' as $$
  select g.organization_id
  from private.pitch_personal_grants g
  join public.user_roles r on r.user_id=g.user_id and r.role='editor'
  join auth.users u on u.id=g.user_id
  join auth.sessions s on s.user_id=u.id and s.id=p_session
  where g.user_id=p_actor and g.revoked_at is null
    and g.valid_from<=clock_timestamp() and g.valid_until>clock_timestamp()
    and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
    and (s.not_after is null or s.not_after>clock_timestamp())
    and exists (select from private.pitch_control where singleton and enabled)
    and not exists (select from private.pitch_grants where user_id=p_actor)
$$;
create or replace function private.pitch_personal_current_org()
returns text language sql stable security definer set search_path='' as $$
  select private.pitch_personal_org(auth.uid(),private.pitch_session())
$$;
create or replace function public.pitch_personal_scope(p_actor uuid,p_session uuid)
returns text language sql stable security invoker set search_path='' as $$
  select private.pitch_personal_org(p_actor,p_session)
$$;
revoke all on function private.pitch_personal_org(uuid,uuid), private.pitch_personal_current_org(),
  public.pitch_personal_scope(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.pitch_personal_current_org() to authenticated;
grant execute on function private.pitch_personal_org(uuid,uuid),public.pitch_personal_scope(uuid,uuid) to service_role;

-- A separate policy keeps the original team and restrictive source policies intact.
drop policy if exists pitch_personal_draft_read on public.pitch_v2_drafts;
create policy pitch_personal_draft_read on public.pitch_v2_drafts for select to authenticated
  using (owner_id=(select auth.uid()) and organization_id=(select private.pitch_personal_current_org())
    and payload->>'draftAccessRevision'='personal' and payload->'personalWorkspace'='true'::jsonb);

-- A subsequent role or grant change must not expose the personal namespace.
drop policy if exists pitch_personal_draft_guard on public.pitch_v2_drafts;
create policy pitch_personal_draft_guard on public.pitch_v2_drafts as restrictive for select to authenticated
  using (payload->'personalWorkspace' is distinct from 'true'::jsonb
    or (organization_id=(select private.pitch_personal_current_org()) and payload->>'draftAccessRevision'='personal'));

create or replace function public.pitch_v2_draft_scope(p_actor uuid,p_session uuid)
returns text language sql security invoker set search_path='' as $$
  select coalesce(private.pitch_v2_team_org(p_actor,p_session),private.pitch_personal_org(p_actor,p_session))
$$;

create or replace function private.pitch_v2_draft_write(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := case when p_payload is null then 'delete' else 'save' end;
  personal boolean := false;
  fingerprint bytea;
  receipt private.pitch_v2_draft_operations;
  prior_revision integer;
  next_revision integer;
begin
  if p_org is null or p_org is distinct from coalesce(private.pitch_v2_team_org(p_actor,p_session),private.pitch_personal_org(p_actor,p_session)) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  if p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,128}$' or p_operation is null or p_expected is null or p_expected < 0 then
    raise exception 'PITCH_DRAFT_INVALID' using errcode='22023';
  end if;
  if op='save' and (jsonb_typeof(p_payload)<>'object' or jsonb_typeof(p_payload->'id') is distinct from 'string'
    or p_payload->>'id' is distinct from p_id
    or jsonb_typeof(p_payload->'title') is distinct from 'string'
    or length(btrim(p_payload->>'title')) not between 1 and 240 or octet_length(p_payload::text)>4194304) then
    raise exception 'PITCH_DRAFT_INVALID' using errcode='22023';
  end if;

  -- One account transaction orders drafts, idempotency receipts and the cloud
  -- quota. Revalidate both organization and write access after waiting for the
  -- lock, including before returning an idempotency receipt.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    jsonb_build_array('pitch-v2-draft',p_org,p_actor)::text,0));
  personal := p_org is not distinct from private.pitch_personal_org(p_actor,p_session);
  if personal then
    -- Serialize revocation with saves and check scope again after any wait.
    perform 1 from private.pitch_personal_grants where user_id=p_actor for share;
    if p_org is distinct from private.pitch_personal_org(p_actor,p_session)
      or op <> 'save' or p_payload->'personalWorkspace' is distinct from 'true'::jsonb
      or p_payload->>'draftAccessRevision' is distinct from 'personal'
      or exists (select from public.pitch_v2_drafts d where d.owner_id=p_actor
        and d.organization_id=p_org and d.draft_id=p_id
        and (d.payload->'personalWorkspace' is distinct from 'true'::jsonb
          or d.payload->>'draftAccessRevision' is distinct from 'personal')) then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
  elsif p_payload ? 'personalWorkspace' or exists (
      select from public.pitch_v2_drafts d where d.owner_id=p_actor and d.organization_id=p_org and d.draft_id=p_id
        and d.payload->'personalWorkspace'='true'::jsonb
    ) or p_org is distinct from private.pitch_v2_team_org(p_actor,p_session)
    or not private.pitch_access(p_actor,p_session,p_org,null,null,null,'generate') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;

  fingerprint := pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_array(op,p_id,p_expected,p_payload)::text,'UTF8'));
  select * into receipt from private.pitch_v2_draft_operations
    where owner_id=p_actor and organization_id=p_org and operation_id=p_operation;
  if found then
    if receipt.request_fingerprint is distinct from fingerprint then
      raise exception 'PITCH_DRAFT_REPLAY_MISMATCH' using errcode='23505';
    end if;
    return jsonb_build_object('id',receipt.draft_id,'revision',receipt.response_revision);
  end if;

  select revision into prior_revision from public.pitch_v2_drafts
    where owner_id=p_actor and organization_id=p_org and draft_id=p_id;
  if coalesce(prior_revision,0)<>p_expected or (op='delete' and prior_revision is null)
    or (prior_revision is null and exists (
      select 1 from private.pitch_v2_draft_operations where owner_id=p_actor and organization_id=p_org
        and draft_id=p_id and action='delete'
    )) then
    raise exception 'PITCH_DRAFT_CONFLICT' using errcode='23505';
  end if;

  next_revision := coalesce(prior_revision,0)+1;
  if op='delete' then
    delete from public.pitch_v2_drafts where owner_id=p_actor and organization_id=p_org and draft_id=p_id;
  elsif prior_revision is null then
    if (select count(*) from public.pitch_v2_drafts where owner_id=p_actor and organization_id=p_org)>=100 then
      raise exception 'PITCH_DRAFT_LIMIT' using errcode='P0001';
    end if;
    insert into public.pitch_v2_drafts (draft_id,owner_id,organization_id,title,revision,payload)
      values (p_id,p_actor,p_org,p_payload->>'title',next_revision,p_payload);
  else
    update public.pitch_v2_drafts
      set title=p_payload->>'title',revision=next_revision,payload=p_payload,updated_at=clock_timestamp()
      where owner_id=p_actor and organization_id=p_org and draft_id=p_id;
  end if;

  insert into private.pitch_v2_draft_operations
    (owner_id,organization_id,operation_id,draft_id,action,request_fingerprint,response_revision)
    values (p_actor,p_org,p_operation,p_id,op,fingerprint,next_revision);
  insert into private.pitch_events (actor_id,session_id,action,target_id,before_value,after_value)
    values (p_actor,p_session,'v2_draft_'||op,p_id,
      case when prior_revision is not null then jsonb_build_object('organizationId',p_org,'revision',prior_revision) end,
      case when op='save' then jsonb_build_object('organizationId',p_org,'revision',next_revision) end);
  return jsonb_build_object('id',p_id,'revision',next_revision);
end
$$;

commit;
