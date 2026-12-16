begin;

-- All inventory grades have the same read scope. Resolve session, employment,
-- password state and the business switch once per statement, never per metric.
create or replace function private.map_can_view_extended_inventory()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_unified_permission('business_read')
$$;

create or replace function private.map_building_visible(p_building_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_unified_permission('business_read')
    and exists (select from public.buildings b where b.id = p_building_id)
$$;

create or replace function private.is_active_quarterly_reader()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_unified_permission('business_read')
$$;

revoke all on function private.map_can_view_extended_inventory(), private.map_building_visible(uuid),
  private.is_active_quarterly_reader() from public, anon, service_role;
grant execute on function private.map_can_view_extended_inventory(), private.map_building_visible(uuid),
  private.is_active_quarterly_reader() to authenticated;

drop policy if exists "role scoped read buildings" on public.buildings;
create policy "role scoped read buildings" on public.buildings for select to authenticated
  using ((select private.has_unified_permission('business_read')));

drop policy if exists "role scoped read future supplies" on public.future_supplies;
create policy "role scoped read future supplies" on public.future_supplies for select to authenticated
  using ((select private.has_unified_permission('business_read')));

-- Child rows still inherit parent visibility, including any later grade restrictions.
drop policy if exists "role scoped read building metrics" on public.building_metrics;
create policy "role scoped read building metrics" on public.building_metrics for select to authenticated
  using (exists (select from public.buildings b where b.id = building_metrics.building_id));

drop policy if exists "role scoped read building current data" on public.building_current_data;
create policy "role scoped read building current data" on public.building_current_data for select to authenticated
  using (exists (select from public.buildings b where b.id = building_current_data.building_id));

drop policy if exists "role scoped read display overrides" on public.building_display_overrides;
create policy "role scoped read display overrides" on public.building_display_overrides for select to authenticated
  using (exists (select from public.buildings b where b.id = building_display_overrides.building_id));

drop policy if exists "role scoped read building brochure data" on public.building_brochure_data;
create policy "role scoped read building brochure data" on public.building_brochure_data for select to authenticated
  using (exists (select from public.buildings b where b.id = building_brochure_data.building_id));

-- Restrictive policies intersect the old owner/admin scopes (including FOR ALL).
-- Do not turn access to a user's submissions or drafts into team-wide access.
do $$
declare relation_name text;
begin
  foreach relation_name in array array[
    'buildings','building_metrics','building_current_data','building_display_overrides',
    'building_brochure_data','future_supplies','building_assignments','future_supply_assignments',
    'quarterly_submissions','future_supply_submissions','update_drafts','lease_transaction_drafts',
    'industry_classification','app_settings','messages','message_notifications','announcements','notices'
  ] loop
    execute format('drop policy if exists business_read_required on public.%I', relation_name);
    execute format('create policy business_read_required on public.%I as restrictive for select to authenticated
      using ((select private.has_unified_permission(''business_read'')))', relation_name);
  end loop;
end $$;

alter table public.building_sales_materials alter column ai_visibility set default 'admin_only';

-- Service-only readers already authorize an actor and a session. Carry that
-- verified session through their temporary claims, then restore the old claims
-- as before. Match only the pinned private signatures and known claim builder.
do $repair$
declare
  reader regprocedure;
  definition text;
  old_claim text := $old$'role','authenticated')::text,true)$old$;
  new_claim text;
begin
  foreach reader in array array[
    'private.ai_query_result_sources_allowed(uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure,
    'private.ai_query_quarterly_coverage(uuid,uuid,uuid,text,text[],integer,integer,text,text[],uuid[])'::regprocedure,
    'private.ai_business_research_snapshot(uuid,uuid,uuid,jsonb)'::regprocedure,
    'private.pitch_studio_access_before_correction(uuid,uuid,jsonb)'::regprocedure,
    'private.pitch_inventory_rows(uuid,jsonb,jsonb,uuid[])'::regprocedure,
    'private.studio_snapshot_read(uuid,uuid,uuid,text,text[],jsonb,text,text[],uuid[],boolean)'::regprocedure,
    'private.studio_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[],boolean)'::regprocedure
  ] loop
    definition := pg_get_functiondef(reader);
    new_claim := case when reader = 'private.pitch_inventory_rows(uuid,jsonb,jsonb,uuid[])'::regprocedure
      then $new$'role','authenticated','session_id',p_authority->>'session_id')::text,true)$new$
      else $new$'role','authenticated','session_id',p_session)::text,true)$new$ end;
    if strpos(definition,old_claim) > 0 then
      execute replace(definition,old_claim,new_claim);
    elsif strpos(definition,new_claim) = 0 then
      raise exception 'Unexpected identity binding in %', reader;
    end if;
  end loop;
end $repair$;

-- Keep the existing signed-in administrator check and RPC signature.
CREATE OR REPLACE FUNCTION public.admin_get_auth_audit_logs(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_user_id uuid DEFAULT NULL::uuid, p_action text DEFAULT NULL::text, p_exclude_admins boolean DEFAULT false)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, user_id uuid, user_email text, action text, result text, ip_address text, user_agent text, auth_session_id uuid, metadata jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  with parsed as (
    select
      a.id,
      a.created_at,
      a.ip_address::text as ip_address,
      a.payload::jsonb as payload,
      coalesce(
        a.payload::jsonb ->> 'user_id',
        a.payload::jsonb ->> 'actor_id',
        a.payload::jsonb #>> '{actor,id}',
        a.payload::jsonb #>> '{traits,user_id}'
      ) as user_id_text,
      coalesce(
        a.payload::jsonb ->> 'session_id',
        a.payload::jsonb #>> '{traits,session_id}'
      ) as session_id_text
    from auth.audit_log_entries a
  ), normalized as (
    select
      p.id,
      p.created_at,
      p.ip_address,
      p.payload,
      case
        when p.user_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          then p.user_id_text::uuid
        else null
      end as user_id,
      case
        when p.session_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          then p.session_id_text::uuid
        else null
      end as auth_session_id
    from parsed p
  )
  select
    n.id,
    n.created_at,
    n.user_id,
    coalesce(
      ur.email,
      n.payload ->> 'actor_username',
      n.payload #>> '{traits,email}'
    ) as user_email,
    coalesce(n.payload ->> 'action', n.payload ->> 'action_type', 'unknown') as action,
    case
      when lower(coalesce(n.payload ->> 'result', n.payload #>> '{traits,result}', n.payload ->> 'status', n.payload #>> '{traits,status}', '')) in ('failed', 'failure', 'error', 'denied') then 'failed'
      when lower(coalesce(n.payload ->> 'result', n.payload #>> '{traits,result}', n.payload ->> 'status', n.payload #>> '{traits,status}', '')) in ('success', 'succeeded', 'ok') then 'success'
      when coalesce(n.payload ->> 'error', n.payload #>> '{traits,error}', n.payload #>> '{traits,reason}') is not null then 'failed'
      else null
    end as result,
    coalesce(
      nullif(n.ip_address, ''),
      live_session.ip_address,
      snapshot.auth_ip_address,
      snapshot.application_ip_address
    ) as ip_address,
    coalesce(
      n.payload ->> 'user_agent',
      n.payload #>> '{traits,user_agent}',
      n.payload #>> '{traits,userAgent}',
      live_session.user_agent,
      snapshot.auth_user_agent,
      snapshot.application_user_agent
    ) as user_agent,
    coalesce(n.auth_session_id, live_session.id, snapshot.auth_session_id) as auth_session_id,
    jsonb_strip_nulls(jsonb_build_object(
      'provider', coalesce(n.payload ->> 'provider', n.payload #>> '{traits,provider}'),
      'log_type', n.payload ->> 'log_type',
      'status', coalesce(n.payload ->> 'status', n.payload #>> '{traits,status}'),
      'reason', coalesce(n.payload ->> 'reason', n.payload #>> '{traits,reason}'),
      'method', coalesce(n.payload ->> 'method', n.payload #>> '{traits,method}'),
      'context_source', case
        when nullif(n.ip_address, '') is not null then 'auth_audit'
        when live_session.ip_address is not null then 'auth_session'
        when snapshot.auth_ip_address is not null then 'session_snapshot_auth'
        when snapshot.application_ip_address is not null then 'session_snapshot_application'
        else null
      end,
      'application_ip_address', snapshot.application_ip_address,
      'auth_ip_address', coalesce(live_session.ip_address, snapshot.auth_ip_address)
    )) as metadata
  from normalized n
  left join public.user_roles ur on ur.user_id = n.user_id
  left join lateral (
    select
      s.id,
      nullif(s.ip::text, '') as ip_address,
      nullif(s.user_agent, '') as user_agent,
      s.created_at,
      s.updated_at
    from auth.sessions s
    where s.user_id = n.user_id
      and (
        (n.auth_session_id is not null and s.id = n.auth_session_id)
        or (
          n.auth_session_id is null
          and (
            abs(extract(epoch from (coalesce(s.updated_at, s.created_at) - n.created_at))) <= 600
            or s.created_at between n.created_at - interval '2 minutes' and n.created_at + interval '2 minutes'
          )
        )
      )
    order by
      case when n.auth_session_id is not null and s.id = n.auth_session_id then 0 else 1 end,
      least(
        abs(extract(epoch from (coalesce(s.updated_at, s.created_at) - n.created_at))),
        abs(extract(epoch from (s.created_at - n.created_at)))
      )
    limit 1
  ) live_session on true
  left join lateral (
    select c.*
    from public.auth_session_audit_context c
    where c.user_id = n.user_id
      and (
        (n.auth_session_id is not null and c.auth_session_id = n.auth_session_id)
        or (
          n.auth_session_id is null
          and c.first_seen_at <= n.created_at + interval '5 minutes'
          and c.last_seen_at between n.created_at - interval '7 days' and n.created_at + interval '7 days'
        )
      )
    order by
      case when n.auth_session_id is not null and c.auth_session_id = n.auth_session_id then 0 else 1 end,
      abs(extract(epoch from (c.last_seen_at - n.created_at)))
    limit 1
  ) snapshot on true
  where (p_from is null or n.created_at >= p_from)
    and (p_user_id is null or n.user_id = p_user_id)
    and (not coalesce(p_exclude_admins, false) or ur.role is distinct from 'admin')
    and (p_action is null or case when p_action = 'audit_failed_login'
      then private.is_failed_audit_login(n.payload)
      else coalesce(n.payload ->> 'action', n.payload ->> 'action_type', 'unknown') = p_action end)
  order by n.created_at desc, n.id desc
  limit greatest(1, least(coalesce(p_limit, 50), 100))
  offset greatest(0, coalesce(p_offset, 0));
end;
$function$
;

commit;
