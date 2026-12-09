begin;

alter table private.pitch_control add column revision uuid not null default gen_random_uuid();
create function private.pitch_control_bump_revision()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  new.revision:=gen_random_uuid();
  return new;
end $$;
create trigger pitch_control_bump_revision before update of enabled on private.pitch_control
  for each row when (old.enabled is distinct from new.enabled) execute function private.pitch_control_bump_revision();

-- An explicit row, including a disabled or expired row, suppresses the default.
-- The default is evaluated at request time and never written into the grants table.
create function private.pitch_effective_grants(p_user uuid)
returns setof private.pitch_grants language sql stable security definer set search_path='' as $$
  select g.* from private.pitch_grants g where g.user_id=p_user
  union all
  select null::uuid,p_user,'colliers-china',null::text,null::text,null::text,
    true,true,true,true,true,true,'infinity'::timestamptz,null::uuid,null::timestamptz
  where exists(select 1 from public.user_roles r where r.user_id=p_user and r.role='admin')
    and not exists(select 1 from private.pitch_grants g where g.user_id=p_user)
$$;

create or replace function private.pitch_access(p_user uuid,p_session uuid,p_org text default null,p_region text default null,p_city text default null,p_line text default null,p_cap text default 'read')
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from private.pitch_control c, public.user_roles r
    join auth.users u on u.id=r.user_id
    join auth.sessions s on s.user_id=u.id and s.id=p_session
    cross join lateral private.pitch_effective_grants(u.id) g
    where c.enabled and r.user_id=p_user and r.role in ('admin','editor','viewer')
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and (s.not_after is null or s.not_after>clock_timestamp())
      and g.enabled and g.valid_until>clock_timestamp() and g.can_search
      and (p_org is null or g.organization_id=p_org)
      and (p_region is null or g.region is null or g.region=p_region)
      and (p_city is null or g.city is null or g.city=p_city)
      and (p_line is null or g.business_line is null or g.business_line=p_line)
      and case p_cap when 'read' then true
        when 'generate' then r.role<>'viewer' and g.can_generate
        when 'maintain' then r.role<>'viewer' and g.maintainer
        when 'admin' then r.role='admin'
        when 'client' then r.role<>'viewer' and g.can_generate and g.can_client_export
        when 'ai' then r.role<>'viewer' and g.can_generate and g.can_external_ai
        else false end
  )
$$;

create or replace function private.pitch_v2_team_org(p_actor uuid,p_session uuid)
returns text language sql stable security definer set search_path='' as $$
  select g.organization_id
  from private.pitch_effective_grants(p_actor) g
  where g.enabled and g.can_search and g.valid_until>clock_timestamp()
    and private.pitch_access(p_actor,p_session,g.organization_id)
  order by private.pitch_access(p_actor,p_session,g.organization_id,null,null,null,'generate') desc,g.organization_id
  limit 1
$$;

create function public.pitch_v2_team_has_access(p_actor uuid,p_session uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.pitch_v2_team_org(p_actor,p_session) is not null
$$;

alter function private.pitch_studio_access(uuid,uuid,jsonb) rename to pitch_studio_access_before_admin_default;
create function private.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare op text:=p_input->>'action'; result jsonb; authority jsonb; allowed text[];
begin
  if op in ('catalog','business_catalog','workspace_capabilities','workspace_preferences')
    and not exists(select 1 from auth.sessions s where s.id=p_session and s.user_id=p_actor
      and (s.not_after is null or s.not_after>clock_timestamp())) then
    raise exception 'QUERY_UNAUTHENTICATED' using errcode='PT401';
  end if;
  result:=private.pitch_studio_access_before_admin_default(p_actor,p_session,p_input);
  if op='catalog' then
    return jsonb_set(result,'{scopes}',(
      select coalesce(jsonb_agg(jsonb_build_object(
        'organizationId',g.organization_id,'region',g.region,'city',g.city,'businessLine',g.business_line,
        'canGenerate',g.can_generate and r.role<>'viewer','canMaintain',g.maintainer and r.role<>'viewer',
        'canAdmin',r.role='admin','canClientExport',g.can_client_export and r.role<>'viewer',
        'canExternalAi',g.can_external_ai and r.role<>'viewer')),'[]')
      from private.pitch_effective_grants(p_actor) g join public.user_roles r on r.user_id=g.user_id
      where g.enabled and g.valid_until>clock_timestamp() and g.can_search
    ));
  elsif op='workspace_admin' and result->'grants'='[]'::jsonb then
    return jsonb_set(result,'{grants}',jsonb_build_array(jsonb_build_object(
      'organization','colliers-china','region',null,'city',null,'businessLine',null,
      'generate',true,'clientExport',true,'maintainer',true,'validUntil',null)));
  elsif op='workspace_capabilities' and to_regprocedure('private.pitch_query_authority(uuid,uuid,uuid)') is not null then
    -- Keep specialist capabilities from the existing authorization path.
    execute 'select private.pitch_query_authority($1,$1,$2)' into authority using p_actor,p_session;
    if authority->>'access_policy'='pitch-admin-default/1' then
      allowed:=array['project-comparison','rent-comparison','rent-trend','vacancy-comparison','vacancy-trend','building-submarket'];
      return jsonb_build_object('buildingSearch',true,'allowedDynamic',to_jsonb(allowed));
    end if;
  end if;
  return result;
end $$;

-- Rebind the existing invoker: its former private target is now owner-only.
create or replace function public.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select private.pitch_studio_access(p_actor,p_session,p_input)
$$;
revoke all on function private.pitch_control_bump_revision(),private.pitch_effective_grants(uuid),private.pitch_v2_team_org(uuid,uuid),
  private.pitch_studio_access_before_admin_default(uuid,uuid,jsonb),private.pitch_studio_access(uuid,uuid,jsonb),
  public.pitch_studio_access(uuid,uuid,jsonb),private.pitch_access(uuid,uuid,text,text,text,text,text),
  public.pitch_v2_team_has_access(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function private.pitch_access(uuid,uuid,text,text,text,text,text) to authenticated;
grant execute on function public.pitch_studio_access(uuid,uuid,jsonb),public.pitch_v2_team_has_access(uuid,uuid) to service_role;

commit;
