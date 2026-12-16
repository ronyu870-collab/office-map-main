begin;
-- The submission-period transaction remains exclusively in app_settings.
create table if not exists public.site_system_config (
  key text primary key, value jsonb not null, schema_version integer not null default 1,
  description text, updated_by uuid references auth.users(id), updated_at timestamptz not null default now()
);
alter table public.site_system_config enable row level security;
revoke all on public.site_system_config from public,anon,authenticated,service_role;
grant select on public.site_system_config to authenticated,service_role;
grant insert, update, delete on public.site_system_config to authenticated;
drop policy if exists site_config_read on public.site_system_config;
create policy site_config_read on public.site_system_config for select to authenticated using (auth.uid() is not null);
drop policy if exists site_config_write on public.site_system_config;
create policy site_config_write on public.site_system_config for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

alter table public.industry_classification
  add column if not exists sort_order integer not null default 0,
  add column if not exists is_active boolean not null default true,
  add column if not exists aliases text[] not null default '{}';

drop trigger if exists site_config_stamp on public.site_system_config;
drop trigger if exists site_config_audit on public.site_system_config;
insert into public.site_system_config(key,value) values
  ('submarket_order','{"P":["CBD","东城商务区","金融街","燕莎","中关村","望京-酒仙桥","亚奥","丽泽","其他","通州"],"A":["CBD","东城商务区","金融街","燕莎","中关村","望京-酒仙桥","亚奥","丽泽","其他","通州"],"B":["CBD","东城商务区","金融街","燕莎","中关村","望京-酒仙桥","亚奥","其他"],"BP":["望京-酒仙桥","丰台科技园","上地","亦庄","北清路","通惠河传媒走廊","其他"]}'::jsonb),
  ('anomaly_thresholds','{"rent_qoq_pct":15,"vacancy_pp_delta":10,"vacancy_area_mismatch_pp":0.011}'::jsonb),
  ('module_flags','{"ppt_studio":"admin_only","lease_expiry":"admin_only","ai_entry":"admin_only","building_photo_previews":"role_based","company_lookup":"admin_only"}'::jsonb),
  ('industry_dictionary','{"use_table":"industry_classification","custom_sub_industry_allowed":true,"aliases":{}}'::jsonb),
  ('team_monitor_exclusions','{"user_ids":[],"display_names":["演示账号","Demo User","测试账号","Hannah Wang","王楚涵"]}'::jsonb),
  ('role_ai_policy','{"viewer":{"business_read":true,"business_write":false,"building_library":true,"knowledge":false,"ai_chat":false,"ppt_studio":false,"lease_expiry":false,"building_photo_previews":true,"company_lookup":false,"manage":false},"editor":{"business_read":true,"business_write":true,"building_library":true,"knowledge":true,"ai_chat":false,"ppt_studio":false,"lease_expiry":true,"building_photo_previews":true,"company_lookup":true,"manage":false},"admin":{"business_read":true,"business_write":true,"building_library":true,"knowledge":true,"ai_chat":true,"ppt_studio":true,"lease_expiry":true,"building_photo_previews":true,"company_lookup":true,"manage":true}}'::jsonb)
on conflict (key) do nothing;

create or replace function private.site_config_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); entry jsonb; tier text;
begin
  if actor is null or not private.is_admin() or
    coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user'
    or not exists(select 1 from auth.users u where u.id=actor and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp()))
    then raise exception 'CONFIG_DENIED' using errcode='42501'; end if;
  if tg_when='BEFORE' then
    if tg_op='DELETE' then
      if old.key in ('role_ai_policy','module_flags') then raise exception 'REQUIRED_CONFIG' using errcode='22023'; end if;
      return old;
    end if;
    new.updated_by:=actor;
    new.updated_at:=clock_timestamp();
    if new.schema_version<>1 or jsonb_typeof(new.value)<>'object' or (tg_op='UPDATE' and new.key<>old.key)
      or new.key not in ('role_ai_policy','module_flags','anomaly_thresholds','submarket_order','industry_dictionary','team_monitor_exclusions')
      then raise exception 'INVALID_CONFIG' using errcode='22023'; end if;
    if new.key='role_ai_policy' then
      if new.value-array['viewer','editor','admin']<>'{}' then raise exception 'INVALID_ROLE'; end if;
      foreach tier in array array['viewer','editor','admin'] loop
        entry:=new.value->tier;
        if jsonb_typeof(entry) is distinct from 'object'
          or not (entry ?& array['business_read','business_write','building_library','knowledge','ai_chat','ppt_studio','lease_expiry','building_photo_previews','company_lookup','manage']) or entry-array['business_read','business_write','building_library','knowledge','ai_chat','ppt_studio','lease_expiry','building_photo_previews','company_lookup','manage']<>'{}'
          or exists(select 1 from jsonb_each(entry) e where jsonb_typeof(e.value)<>'boolean'
            or (tier='admin' and e.value<>'true') or (tier<>'admin' and e.key='manage' and e.value='true')
            or (tier='viewer' and e.key in ('business_write','ai_chat','ppt_studio','knowledge') and e.value='true'))
          then raise exception 'INVALID_POLICY' using errcode='22023'; end if;
      end loop;
    elsif new.key='module_flags' then
      if not (new.value ?& array['ppt_studio','lease_expiry','ai_entry','building_photo_previews','company_lookup']) or new.value-array['ppt_studio','lease_expiry','ai_entry','building_photo_previews','company_lookup']<>'{}'
        or exists(select 1 from jsonb_each_text(new.value) e where e.value is null or e.value not in ('admin_only','role_based','off'))
        then raise exception 'INVALID_MODULES' using errcode='22023'; end if;
    elsif new.key='anomaly_thresholds' then
      if not (new.value ?& array['rent_qoq_pct','vacancy_pp_delta','vacancy_area_mismatch_pp'])
        or exists(select 1 from jsonb_each(new.value) e where jsonb_typeof(e.value)<>'number' or e.value::numeric<=0 or e.value::numeric>100)
        then raise exception 'INVALID_THRESHOLDS' using errcode='22023'; end if;
    end if;
    return new;
  end if;
  insert into public.audit_logs(user_id,action_type,request_source,module,target_table,target_id,old_values,new_values,details)
  values(actor::text,'SYSTEM_CONFIG_UPDATE','server','system-config',tg_table_name,coalesce(new.key,old.key),
    to_jsonb(old),to_jsonb(new),jsonb_build_object('operation',tg_op));
  return null;
end $$;
revoke all on function private.site_config_change() from public,anon,authenticated,service_role;
create trigger site_config_stamp before insert or update or delete on public.site_system_config
  for each row execute function private.site_config_change();
create trigger site_config_audit after insert or update or delete on public.site_system_config
  for each row execute function private.site_config_change();

-- Exclude authorization and Markdown sidecar metadata from the immutable source hash.
-- Backfill once, so a migration replay never re-enables a document deliberately disabled later.
drop trigger if exists ai_document_source_changed on public.building_sales_materials;
do $$
declare first_install boolean := not exists(select 1 from pg_attribute where attrelid='public.building_sales_materials'::regclass
  and attname='ai_enabled' and not attisdropped);
begin
  alter table public.building_sales_materials
    add column if not exists ai_enabled boolean not null default false,
    add column if not exists ai_visibility text not null default 'all' check(ai_visibility in ('admin_only','all')),
    add column if not exists markdown_storage_path text,
    add column if not exists markdown_synced_at timestamptz;
  if first_install then
    update public.building_sales_materials m set ai_enabled=true where exists(
      select from private.ai_knowledge_grants g where g.enabled and g.valid_until>clock_timestamp() and m.id=any(g.document_ids));
  end if;
end $$;
create or replace function private.ai_document_version(m public.building_sales_materials) returns text
language sql immutable set search_path='' as $$
  select encode(sha256(convert_to((to_jsonb(m)-array['ai_enabled','ai_visibility','markdown_storage_path','markdown_synced_at'])::text,'UTF8')),'hex')
$$;
create trigger ai_document_source_changed after update on public.building_sales_materials for each row
  when (private.ai_document_version(old) is distinct from private.ai_document_version(new))
  execute function private.ai_document_invalidate();

-- Never accept a role, control state or budget from the client.
-- Login session markers and employment are independent of JWT expiry.
alter table public.user_roles add column if not exists is_offboarded boolean not null default false;

create or replace function private.unified_context(p_actor uuid,p_session uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare tier text; departed boolean; cfg jsonb; paused_now boolean; budget jsonb; exhausted boolean:=false;
  today date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
begin
  select r.role,r.is_offboarded into tier,departed from public.user_roles r join auth.users u on u.id=r.user_id
    join auth.sessions s on s.user_id=u.id and s.id=p_session
    where r.user_id=p_actor and r.is_offboarded is not true and r.session_id is not null
      and r.role in ('viewer','editor','admin') and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and (s.not_after is null or s.not_after>clock_timestamp())
      and coalesce(to_jsonb(u)->'raw_app_meta_data'->>'must_change_password','false')<>'true';
  if not found then return null; end if;
  select jsonb_object_agg(key,value) into cfg from public.site_system_config
    where key in ('role_ai_policy','module_flags') and schema_version=1;
  if (cfg ?& array['role_ai_policy','module_flags']) is distinct from true then return null; end if;
  select s.paused,v.config->'budget' into paused_now,budget from private.ai_control_state s
    left join private.ai_control_versions v on v.version=s.version where s.singleton;
  if budget->>'kind'='hard' then
    select exists(select from (values ('day',today,'dailyUsd'),('month',date_trunc('month',today)::date,'monthlyUsd')) period(id,starts,cap)
      left join private.ai_model_budget_totals b on b.scope='global' and b.period=period.id and b.starts_on=period.starts
      where coalesce(b.held_nanos,0)>=floor((budget->>period.cap)::numeric*1000000000)) into exhausted;
  end if;
  return jsonb_build_object('role',tier,'active',true,'is_offboarded',departed,'aiPaused',coalesce(paused_now,true) or not exists(select from private.ai_query_control where singleton and enabled),'budgetExhausted',exhausted,'config',cfg);
end $$;

create or replace function private.unified_allowed(ctx jsonb,p_capability text) returns boolean
language plpgsql immutable set search_path='' as $$
declare tier text:=ctx->>'role'; cap text:=p_capability; module text; flag text; policy jsonb;
begin
  if ctx is null or ctx->>'is_offboarded'='true' or ctx->>'active' is distinct from 'true' or tier is null or tier not in ('admin','editor','viewer')
    or cap is null or cap not in ('business_read','business_write','building_library','knowledge','ai_chat','ppt_studio','lease_expiry','building_photo_previews','company_lookup','manage','ai_model','ppt_model','draft_write','draft_delete') then return false; end if;
  if (tier='viewer' or ctx->>'isImpersonating'='true') and cap not in ('business_read','building_library','building_photo_previews')
    then return false; end if;
  if cap='manage' and tier<>'admin' then return false; end if;
  policy:=ctx->'config'->'role_ai_policy'->tier;
  if cap in ('ppt_model','draft_write','draft_delete') then cap:='ppt_studio'; end if;
  if cap='ai_model' then cap:='ai_chat'; end if;
  if cap='knowledge' then
    if policy->'knowledge' is distinct from 'true'::jsonb then return false; end if;
    cap:='ai_chat';
  end if;
  if cap in ('ai_chat','ppt_studio') and (ctx->'aiPaused' is distinct from 'false'::jsonb
    or ctx->'budgetExhausted' is distinct from 'false'::jsonb) then return false; end if;
  if policy->cap is distinct from 'true'::jsonb then return false; end if;
  module:=case when cap='ai_chat' then 'ai_entry' when cap in ('ppt_studio','lease_expiry','ai_entry','building_photo_previews','company_lookup') then cap end;
  if module is null then return true; end if;
  flag:=ctx->'config'->'module_flags'->>module;
  return coalesce(flag='role_based' or (flag='admin_only' and tier='admin'),false);
end $$;

create or replace function public.unified_permission_context() returns jsonb
language sql stable security definer set search_path='' as $$
  select private.unified_context(auth.uid(),private.pitch_session())
$$;
create or replace function private.resolve_unified_role_permission(p_capability text) returns boolean
language sql stable security definer set search_path='' as $$
  select private.unified_allowed(public.unified_permission_context() || jsonb_build_object('isImpersonating',
    coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user'),p_capability)
$$;
create or replace function private.has_unified_permission(p_capability text) returns boolean
language sql stable security definer set search_path='' as $$
  select private.resolve_unified_role_permission(p_capability)
$$;
revoke all on function private.unified_context(uuid,uuid),private.unified_allowed(jsonb,text),
  public.unified_permission_context(),private.resolve_unified_role_permission(text),private.has_unified_permission(text)
  from public,anon,authenticated,service_role;
grant execute on function public.unified_permission_context(),private.resolve_unified_role_permission(text),
  private.has_unified_permission(text) to authenticated;

-- Session-bearing browser writes and trusted, service-only transfers use the
-- same policy. A service JWT has no user session, so lock its verified actor.
create or replace function private.can_write_business_data() returns boolean
language sql stable security definer set search_path='' as $$
  select private.has_unified_permission('business_write')
$$;
revoke all on function private.can_write_business_data() from public,anon,service_role;
grant execute on function private.can_write_business_data() to authenticated;

create or replace function private.service_business_write(p_actor uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare tier text; policy jsonb;
begin
  select r.role into tier from public.user_roles r join auth.users u on u.id=r.user_id
    where r.user_id=p_actor and r.is_offboarded is not true and r.session_id is not null
      and r.role in ('editor','admin') and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and coalesce(to_jsonb(u)->'raw_app_meta_data'->>'must_change_password','false')<>'true'
    for share of r,u;
  select value into policy from public.site_system_config where key='role_ai_policy' and schema_version=1 for share;
  return private.unified_allowed(jsonb_build_object('role',tier,'active',true,
    'isImpersonating',coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user',
    'config',jsonb_build_object('role_ai_policy',policy)),'business_write');
end $$;
revoke all on function private.service_business_write(uuid) from public,anon,authenticated,service_role;

-- Keep the existing transfer's deterministic lock order and check before replay.
do $$
declare proc regprocedure:=to_regprocedure('public.transfer_lease_submission_v1(uuid,uuid,uuid,uuid,text,timestamptz)');
  body text:=pg_get_functiondef(proc);
begin
  if proc is not null and position('private.service_business_write' in body)=0 then
    body:=replace(body,'if not v_actor_found or','if not private.service_business_write(p_actor_id) or not v_actor_found or');
    if position('private.service_business_write' in body)=0 then raise exception 'TRANSFER_GUARD_MISSING'; end if;
    execute body;
  end if;
end $$;

-- Source-bound drafts persist payload.draftAccessRevision, including packed
-- documents. Hash only the actual source scope; unrelated UI flags are mutable.
-- A change of role changes the scope. Live authorization is always required.
create or replace function private.unified_source_revision(actor uuid,pitch boolean,tier text)
returns text language sql immutable set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array('unified-role/1',actor,pitch,tier,
    'all-buildings','all-submarkets','catalog-quarter-brochure-export/1')::text,'UTF8')),'hex')
$$;
revoke all on function private.unified_source_revision(uuid,boolean,text) from public,anon,authenticated,service_role;

-- Recompute both old signatures before replacing the legacy grant resolver.
-- No active session is required to migrate an offline owner. Do not restamp
-- stale/revoked grants, personal drafts, or documents on a migration replay.
do $$
begin
  if to_regprocedure('private.unified_data_authority(uuid,uuid,uuid,boolean)') is null then
    with owners as (
      select distinct d.owner_id from public.pitch_v2_drafts d
      join public.user_roles r on r.user_id=d.owner_id and r.role='admin'
      join auth.users u on u.id=r.user_id and u.deleted_at is null
      where d.payload->>'draftAccessRevision' ~ '^[0-9a-f]{64}$'
        and (u.banned_until is null or u.banned_until<=clock_timestamp())
        and coalesce(to_jsonb(u)->'raw_app_meta_data'->>'must_change_password','false')<>'true'
    ), legacy as (
      select o.owner_id,encode(sha256(convert_to((case when a.user_id is not null then
          jsonb_build_array('admin-only/1',c.revision,a.revision,a.revision,'admin','admin')
        else jsonb_build_array('pitch-admin-default/1',c.revision,c.policy_version,o.owner_id,
          pc.enabled,pc.revision,g.grants) end)::text,'UTF8')),'hex') revision
      from owners o cross join private.ai_query_control c cross join private.pitch_control pc
      left join private.ai_query_grants a on a.user_id=o.owner_id
      cross join lateral (
        select jsonb_agg(jsonb_build_array(to_jsonb(p),p.valid_until>clock_timestamp()) order by p.id) grants,
          bool_or(p.enabled and p.valid_until>clock_timestamp() and p.can_search and p.can_generate
            and (a.user_id is not null or p.city is null or p.city='北京')) enabled
        from private.pitch_effective_grants(o.owner_id) p
      ) g
      where c.singleton and c.enabled and pc.singleton and pc.enabled and g.enabled
        and (a.user_id is null or (a.enabled and a.valid_until>clock_timestamp() and 'query:catalog'=any(a.capabilities)
          and (a.all_submarkets or cardinality(a.submarkets)>0) and (a.all_buildings or cardinality(a.building_ids)>0)))
    )
    update public.pitch_v2_drafts d set payload=jsonb_set(d.payload,'{draftAccessRevision}',
      to_jsonb(private.unified_source_revision(d.owner_id,true,'admin')))
    from legacy l where d.owner_id=l.owner_id and d.payload->>'draftAccessRevision'=l.revision;
  end if;
end $$;

create or replace function private.unified_data_authority(p_actor uuid,p_effective uuid,p_session uuid,p_pitch boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb; caps text[]:=array['query:catalog','query:quarter','query:brochure','export:internal'];
begin
  if p_actor is null or p_actor is distinct from p_effective then return '{"allowed":false}'; end if;
  perform 1 from auth.users u join public.user_roles r on r.user_id=u.id where u.id=p_actor for share of u,r;
  perform 1 from auth.sessions s where s.id=p_session and s.user_id=p_actor
    and (s.not_after is null or s.not_after>clock_timestamp()) for share;
  if not found then return '{"allowed":false,"reason":"session"}'; end if;
  perform 1 from private.ai_query_control where singleton for share;
  perform 1 from public.site_system_config where key in ('module_flags','role_ai_policy') order by key for share;
  perform 1 from private.ai_control_state where singleton for share;
  ctx:=private.unified_context(p_actor,p_session);
  if not private.unified_allowed(ctx,case when p_pitch then 'ppt_studio' else 'ai_chat' end)
    or not private.unified_allowed(ctx,'building_library') or not private.unified_allowed(ctx,'business_read')
    then return '{"allowed":false}'; end if;
  return jsonb_build_object('allowed',true,'access_policy','unified-role/1','permission_context',ctx,
    'actor_id',p_actor,'effective_user_id',p_effective,'session_id',p_session,'policy_version','unified-role/1',
    'permission_revision',case when p_pitch then private.unified_source_revision(p_actor,true,ctx->>'role')
      else encode(sha256(convert_to(jsonb_build_array('unified-role/1',p_actor,p_pitch,ctx->>'role',
        ctx->'config'->'role_ai_policy'->(ctx->>'role'),ctx->'config'->'module_flags')::text,'UTF8')),'hex') end,
    'capabilities',caps,'fields',array['height','floors','parking','totalArea','vacantArea','netEffectiveRent'],
    'all_submarkets',true,'submarkets','[]'::jsonb,'all_buildings',true,'building_ids','[]'::jsonb);
end $$;
revoke all on function private.unified_data_authority(uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;
create or replace function private.ai_query_authority(p_actor uuid,p_effective uuid,p_session uuid)
returns jsonb language sql security definer set search_path='' as $$
  select private.unified_data_authority(p_actor,p_effective,p_session,false)
$$;
create or replace function private.pitch_query_authority(p_actor uuid,p_effective uuid,p_session uuid)
returns jsonb language sql security definer set search_path='' as $$
  select private.unified_data_authority(p_actor,p_effective,p_session,true)
$$;

-- Organization is a data boundary, never an authorization override.
create or replace function private.pitch_effective_grants(p_user uuid)
returns setof private.pitch_grants language sql stable security definer set search_path='' as $$
  select null::uuid,p_user,'colliers-china',null::text,null::text,null::text,
    r.role='admin',true,true,r.role='admin',true,true,'infinity'::timestamptz,null::uuid,null::timestamptz
  from public.user_roles r where r.user_id=p_user and r.role in ('admin','editor')
$$;
create or replace function private.pitch_access(p_user uuid,p_session uuid,p_org text default null,p_region text default null,
  p_city text default null,p_line text default null,p_cap text default 'read')
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((p_org is null or p_org='colliers-china') and private.unified_allowed(ctx,'ppt_studio')
    and case when p_cap in ('read','generate','ai') then true
      when p_cap in ('admin','maintain','client') then private.unified_allowed(ctx,'manage') else false end,false)
  from (select private.unified_context(p_user,p_session) ctx) t
$$;
create or replace function private.pitch_personal_org(p_actor uuid,p_session uuid)
returns text language sql stable security definer set search_path='' as $$ select null::text $$;
drop policy if exists pitch_personal_draft_read on public.pitch_v2_drafts;
drop policy if exists pitch_personal_draft_guard on public.pitch_v2_drafts;
-- Preserve the full old namespace for an existing owner, without granting any team access there.
create or replace function public.pitch_v2_draft_scope(p_actor uuid,p_session uuid)
returns text language sql security definer set search_path='' as $$
  select case when private.pitch_access(p_actor,p_session) then coalesce((
    select d.organization_id from public.pitch_v2_drafts d where d.owner_id=p_actor
    order by (d.organization_id='colliers-china') desc,d.updated_at desc limit 1),'colliers-china') end
$$;
create or replace function private.unified_draft_org() returns text language sql stable security definer set search_path='' as $$
  select public.pitch_v2_draft_scope(auth.uid(),private.pitch_session())
$$;
revoke all on function private.unified_draft_org() from public,anon,authenticated,service_role;
grant execute on function private.unified_draft_org() to authenticated;
drop policy if exists pitch_v2_draft_read on public.pitch_v2_drafts;
create policy pitch_v2_draft_read on public.pitch_v2_drafts for select to authenticated using (
  owner_id=(select auth.uid()) and organization_id=(select private.unified_draft_org())
  and (select private.has_unified_permission('ppt_studio')));

create or replace function private.pitch_v2_draft_write(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer,p_payload jsonb,p_owner uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text := case when p_payload is null then 'delete' else 'save' end;
  fingerprint bytea;
  receipt private.pitch_v2_draft_operations;
  prior_revision integer;
  next_revision integer;
begin
  if p_org is null or p_owner is null or (p_owner is distinct from p_actor and
    (op<>'delete' or not private.unified_allowed(private.unified_context(p_actor,p_session),'manage'))) then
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
    jsonb_build_array('pitch-v2-draft',p_org,p_owner)::text,0));
  if (private.pitch_query_authority(p_actor,p_actor,p_session)->>'allowed') is distinct from 'true'
    or (p_owner=p_actor and p_org is distinct from public.pitch_v2_draft_scope(p_actor,p_session)
      and not exists(select from private.pitch_v2_draft_operations where owner_id=p_owner and organization_id=p_org and operation_id=p_operation))
    or (p_owner<>p_actor and not private.unified_allowed(private.unified_context(p_actor,p_session),'manage')) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;

  fingerprint := pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_array(op,p_id,p_expected,p_payload)::text,'UTF8'));
  select * into receipt from private.pitch_v2_draft_operations
    where owner_id=p_owner and organization_id=p_org and operation_id=p_operation;
  if found then
    if receipt.request_fingerprint is distinct from fingerprint then
      raise exception 'PITCH_DRAFT_REPLAY_MISMATCH' using errcode='23505';
    end if;
    return jsonb_build_object('id',receipt.draft_id,'revision',receipt.response_revision);
  end if;

  select revision into prior_revision from public.pitch_v2_drafts
    where owner_id=p_owner and organization_id=p_org and draft_id=p_id;
  if coalesce(prior_revision,0)<>p_expected or (op='delete' and prior_revision is null)
    or (prior_revision is null and exists (
      select 1 from private.pitch_v2_draft_operations where owner_id=p_owner and organization_id=p_org
        and draft_id=p_id and action='delete'
    )) then
    raise exception 'PITCH_DRAFT_CONFLICT' using errcode='23505';
  end if;

  next_revision := coalesce(prior_revision,0)+1;
  if op='delete' then
    delete from public.pitch_v2_drafts where owner_id=p_owner and organization_id=p_org and draft_id=p_id;
  elsif prior_revision is null then
    if (select count(*) from public.pitch_v2_drafts where owner_id=p_owner and organization_id=p_org)>=100 then
      raise exception 'PITCH_DRAFT_LIMIT' using errcode='P0001';
    end if;
    insert into public.pitch_v2_drafts (draft_id,owner_id,organization_id,title,revision,payload)
      values (p_id,p_owner,p_org,p_payload->>'title',next_revision,p_payload);
  else
    update public.pitch_v2_drafts
      set title=p_payload->>'title',revision=next_revision,payload=p_payload,updated_at=clock_timestamp()
      where owner_id=p_owner and organization_id=p_org and draft_id=p_id;
  end if;

  insert into private.pitch_v2_draft_operations
    (owner_id,organization_id,operation_id,draft_id,action,request_fingerprint,response_revision)
    values (p_owner,p_org,p_operation,p_id,op,fingerprint,next_revision);
  insert into private.pitch_events (actor_id,session_id,action,target_id,before_value,after_value)
    values (p_actor,p_session,'v2_draft_'||op,p_id,
      case when prior_revision is not null then jsonb_build_object('organizationId',p_org,'ownerId',p_owner,'revision',prior_revision) end,
      case when op='save' then jsonb_build_object('organizationId',p_org,'revision',next_revision) end);
  return jsonb_build_object('id',p_id,'revision',next_revision);
end
$$;

revoke all on function private.pitch_v2_draft_write(uuid,uuid,text,text,uuid,integer,jsonb,uuid)
  from public,anon,authenticated,service_role;
create or replace function private.pitch_v2_draft_write(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer,p_payload jsonb
) returns jsonb language sql security definer set search_path='' as $$
  select private.pitch_v2_draft_write(p_actor,p_session,p_org,p_id,p_operation,p_expected,p_payload,p_actor)
$$;
create or replace function public.pitch_v2_admin_draft_remove(
  p_actor uuid,p_session uuid,p_org text,p_id text,p_operation uuid,p_expected integer,p_owner uuid
) returns jsonb language sql security definer set search_path='' as $$
  select private.pitch_v2_draft_write(p_actor,p_session,p_org,p_id,p_operation,p_expected,null,p_owner)
$$;
revoke all on function public.pitch_v2_admin_draft_remove(uuid,uuid,text,text,uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.pitch_v2_admin_draft_remove(uuid,uuid,text,text,uuid,integer,uuid) to service_role;


create or replace function private.ai_control_runtime(p_actor uuid,p_session uuid) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='3s' as $$
declare s private.ai_control_state; v private.ai_control_versions; disabled text[];
begin
  if not (private.unified_allowed(private.unified_context(p_actor,p_session),'ai_chat')
    or private.unified_allowed(private.unified_context(p_actor,p_session),'ppt_studio')
    or private.unified_allowed(private.unified_context(p_actor,p_session),'manage')) then return '{"allowed":false}'; end if;
  select * into s from private.ai_control_state where singleton for share;
  select * into v from private.ai_control_versions where version=s.version;
  select coalesce(array_agg(id),'{}') into disabled from private.ai_model_catalog
    where definition->>'enabled'<>'true' or definition->>'verification'='unverified';
  return jsonb_build_object('allowed',true,'permission_context',private.unified_context(p_actor,p_session),'version',s.version,'revision',s.revision,'paused',s.paused,
    'disabledProviders',s.disabled_providers,'disabledModels',s.disabled_models||disabled,
    'config',v.config,'models',v.models);
end $$;

-- Lease review RPCs are service-only and carry the verified actor, not a session.
-- Keep the original row locks and re-read the current module policy at execution.
create or replace function private.lease_expiry_assert_admin(p_actor uuid)
returns void language plpgsql security definer set search_path='' as $$
declare tier text; cfg jsonb;
begin
  select r.role into tier from public.user_roles r join auth.users u on u.id=r.user_id
    where r.user_id=p_actor and r.is_offboarded is not true and r.session_id is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=clock_timestamp())
    and coalesce(to_jsonb(u)->'raw_app_meta_data'->>'must_change_password','false')<>'true' for share of r,u;
  perform 1 from public.site_system_config where key in ('module_flags','role_ai_policy') order by key for share;
  select jsonb_object_agg(key,value) into cfg from public.site_system_config
    where key in ('module_flags','role_ai_policy') and schema_version=1;
  if coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user'
    or not private.unified_allowed(jsonb_build_object('role',tier,'active',true,'config',cfg),'lease_expiry')
    or not private.unified_allowed(jsonb_build_object('role',tier,'active',true,'config',cfg),'business_read')
    then raise exception using errcode='42501',message='F6_ACCESS_DENIED'; end if;
end $$;
revoke all on function private.lease_expiry_assert_admin(uuid) from public,anon,authenticated;

-- Both list wrappers use list_v2. Restrict the source before counting, paging
-- and deriving later-name clues. Deny history before looking up save receipts.
do $$
declare list_proc regprocedure:=to_regprocedure('private.lease_expiry_list_v2(uuid,date,integer,text,text)');
  save_proc regprocedure:=to_regprocedure('private.lease_expiry_save_v2(uuid,uuid,integer,text,uuid,text,text,text,text)');
  body text;
begin
  if list_proc is null and save_proc is null then return; end if;
  if list_proc is null or save_proc is null then raise exception 'EXPIRY_RPC_MISSING'; end if;
  body:=pg_get_functiondef(list_proc);
  if position('allow_history' in body)=0 then
    body:=replace(body,'declare result jsonb;', 'declare result jsonb; allow_history boolean;');
    body:=replace(body,'perform private.lease_expiry_assert_admin(p_actor);',
      $sql$perform private.lease_expiry_assert_admin(p_actor);
      select role='admin' into allow_history from public.user_roles where user_id=p_actor;$sql$);
    body:=replace(body,$sql$v.record_source in ('history','live')$sql$,
      $sql$(v.record_source='live' or (allow_history and v.record_source='history'))$sql$);
    body:=replace(body,'where nullif(trim(p.company)', $sql$where (allow_history or v.record_source='live') and nullif(trim(p.company)$sql$);
    if position('into allow_history' in body)=0 or position('allow_history and' in body)=0 or position('allow_history or' in body)=0
      then raise exception 'EXPIRY_LIST_GUARD_MISSING'; end if;
    execute body;
  end if;
  body:=pg_get_functiondef(save_proc);
  if position('EXPIRY_SOURCE_DENIED' in body)=0 then
    body:=replace(body,'perform private.lease_expiry_assert_admin(p_actor);',
      $sql$perform private.lease_expiry_assert_admin(p_actor);
      if not private.service_business_write(p_actor) or (p_source_kind='history' and not exists(
        select from public.user_roles where user_id=p_actor and role='admin'))
        then raise exception 'EXPIRY_SOURCE_DENIED' using errcode='42501'; end if;$sql$);
    if position('EXPIRY_SOURCE_DENIED' in body)=0 then raise exception 'EXPIRY_SAVE_GUARD_MISSING'; end if;
    execute body;
  end if;
end $$;


-- The management UI no longer has a per-account policy editor.
create or replace function private.ai_management_authority(p_actor uuid,p_session uuid) returns text[]
language sql security definer set search_path='' as $$
  select case when private.unified_allowed(private.unified_context(p_actor,p_session),'manage')
    then array['operations:read','models:write','budgets:write','tests:run','emergency:write'] end
$$;
create or replace function private.ai_audit_console_authority(p_actor uuid,p_effective uuid,p_session uuid) returns uuid
language sql security definer set search_path='' as $$
  select case when p_actor=p_effective and private.unified_allowed(ctx,'manage')
    then md5((ctx->'config'->'role_ai_policy'->'admin')::text)::uuid end
  from (select private.unified_context(p_actor,p_session) ctx) t
$$;
create or replace function private.ai_audit_export_authority(p_actor uuid,p_effective uuid,p_session uuid) returns jsonb
language sql security definer set search_path='' as $$
  select case when rev is not null then jsonb_build_object('read_revision',rev,'export_revision',rev) end
  from (select private.ai_audit_console_authority(p_actor,p_effective,p_session) rev) t
$$;


-- document_ids is now derived exclusively from live metadata. It remains an
-- internal compatibility field for index writers, never an operator-maintained list.
create or replace function private.ai_hybrid_authority(p_actor uuid,p_effective uuid,p_session uuid) returns jsonb
language plpgsql set search_path='' as $$
declare a jsonb; ids jsonb;
begin
  a:=private.ai_query_authority(p_actor,p_effective,p_session);
  if not private.unified_allowed(a->'permission_context','knowledge') then return null; end if;
  select coalesce(jsonb_agg(m.id order by m.id),'[]') into ids from public.building_sales_materials m
    where m.ai_enabled and (m.ai_visibility='all' or a->'permission_context'->>'role'='admin')
      and m.status='ready' and m.association_status='confirmed' and m.archived_at is null;
  return a || jsonb_build_object('document_ids',ids,'permission_revision',
    encode(sha256(convert_to(jsonb_build_array(a->>'permission_revision',ids)::text,'UTF8')),'hex'));
end $$;

create or replace function private.ai_hybrid_live_documents(p_authority jsonb, p_filters jsonb)
returns table (material public.building_sales_materials, building_name text, submarket text, aliases text, classification text)
language sql rows 100 set search_path='' as $$
  select m,b.name,b.submarket,coalesce(b.former_names::text,''),coalesce(p.classification,'internal')
  from (select distinct id::uuid from jsonb_array_elements_text(p_authority->'document_ids') ids(id)) d
  join public.building_sales_materials m on m.id=d.id
  join public.buildings b on b.id=m.building_id
  -- Keep the reviewed hash for provenance. Restrictive classifications remain a floor
  -- for the same record until a reviewer explicitly classifies the replacement.
  left join private.ai_knowledge_document_classifications p on p.document_id=m.id
    and (p.source_sha256=m.source_sha256 or p.classification in ('confidential','restricted'))
  where private.unified_allowed(p_authority->'permission_context','knowledge') and m.ai_enabled
    and (m.ai_visibility='all' or p_authority->'permission_context'->>'role'='admin')
    and m.status='ready' and m.association_status='confirmed' and m.archived_at is null
    and m.original_location='cloud' and m.storage_path is not null
    and b.is_active and b.tracking_scope='tracked' and b.merged_into_id is null
    and ((p_authority->>'all_buildings')::boolean or p_authority->'building_ids' ? b.id::text)
    and ((p_authority->>'all_submarkets')::boolean or p_authority->'submarkets' ? b.submarket)
    and (not (p_filters ? 'documentIds') or p_filters->'documentIds' ? m.id::text)
    and (not (p_filters ? 'buildingIds') or p_filters->'buildingIds' ? b.id::text)
    and (not (p_filters ? 'submarkets') or p_filters->'submarkets' ? b.submarket)
  order by m.id
  for share of m,b
$$;

create or replace function private.ai_knowledge_access(p_actor uuid,p_effective uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='10s' as $$
declare a jsonb;visible_ids uuid[];ids uuid[];bids uuid[];act text;revision text;result jsonb;doc public.building_sales_materials;counted int;
begin
 a:=private.ai_hybrid_authority(p_actor,p_effective,p_session);
 if a is null then return '{"allowed":false}'; end if;
 visible_ids:=array(select jsonb_array_elements_text(a->'document_ids')::uuid);
 revision:=a->>'permission_revision';
 act:=p_input->>'action';
 if act='public_subject' then
  if not private.unified_allowed(a->'permission_context','company_lookup') then return jsonb_build_object('allowed',false);end if;
  select jsonb_build_object('buildingId',s.building_id,'name',s.public_name,'city',s.public_city,'version',s.revision) into result
  from private.ai_public_research_subjects s join public.buildings b on b.id=s.building_id
  where s.building_id=(p_input->>'buildingId')::uuid and s.enabled and b.is_active and b.tracking_scope='tracked' and b.merged_into_id is null
   and ((a->>'all_buildings')::boolean or a->'building_ids' ? b.id::text)
   and ((a->>'all_submarkets')::boolean or a->'submarkets' ? b.submarket);
  if result is null then return jsonb_build_object('allowed',false);end if;
  return jsonb_build_object('allowed',true,'revision',revision,'subject',result);
 end if;
 if act='catalog' then
  select array_agg(v::uuid) into bids from jsonb_array_elements_text(p_input->'buildingIds') v;
  if cardinality(bids) not between 1 and 8 then return jsonb_build_object('allowed',false);end if;
  select coalesce(array_agg(m.id),'{}') into ids from public.building_sales_materials m where m.building_id=any(bids) and m.id=any(visible_ids);
 else
  select coalesce(array_agg(v::uuid),'{}') into ids from jsonb_array_elements_text(p_input->'documentIds') v;
  if cardinality(ids) not between 0 and 100 or not (ids <@ visible_ids) then return jsonb_build_object('allowed',false);end if;
 end if;
 perform 1 from public.building_sales_materials where id=any(ids) order by id for share;
 if exists(select 1 from unnest(ids) as requested(id) where not exists(select 1 from public.building_sales_materials m join public.buildings b on b.id=m.building_id
  where m.id=requested.id and m.ai_enabled and m.archived_at is null
  and (m.ai_visibility='all' or a->'permission_context'->>'role'='admin') and m.status='ready' and m.association_status='confirmed' and b.is_active and b.tracking_scope='tracked' and b.merged_into_id is null
  and ((a->>'all_buildings')::boolean or a->'building_ids' ? b.id::text) and ((a->>'all_submarkets')::boolean or a->'submarkets' ? b.submarket)))
 then return jsonb_build_object('allowed',false);end if;
 if act='store' then
  if cardinality(ids)<>1 then return jsonb_build_object('allowed',false);end if;
  select * into doc from public.building_sales_materials where id=ids[1] for share;
  if private.ai_document_version(doc) is distinct from p_input->>'version' or jsonb_typeof(p_input->'chunks')<>'array' or jsonb_array_length(p_input->'chunks')>2000 then return jsonb_build_object('allowed',false);end if;
  delete from private.ai_document_indexes where document_id=doc.id;
  counted:=jsonb_array_length(p_input->'chunks');
  insert into private.ai_document_indexes(document_id,source_version,parser_version,chunk_count) values(doc.id,p_input->>'version','local-text/1',counted);
  insert into private.ai_document_chunks(document_id,ordinal,text,location,page,tokens)
   select doc.id,(v->>'ordinal')::int,v->>'text',v->>'location',(v->>'page')::int,array(select jsonb_array_elements_text(v->'tokens'))
   from jsonb_array_elements(p_input->'chunks') v;
  if exists(select 1 from generate_series(0,counted-1) n where not exists(select 1 from private.ai_document_chunks c where c.document_id=doc.id and c.ordinal=n)) then raise exception 'INVALID_DOCUMENT_INDEX';end if;
  return jsonb_build_object('allowed',true,'revision',revision);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'buildingId',m.building_id,'title',m.title,'version',private.ai_document_version(m),'sha256',m.source_sha256,
  'mime',m.mime_type,'size',m.file_size,'date',m.document_date,'updatedAt',m.created_at,'online',m.original_location='cloud' and m.storage_path is not null,
  'indexed',exists(select 1 from private.ai_document_indexes i where i.document_id=m.id and i.source_version=private.ai_document_version(m) and i.parser_version='local-text/1'))
  ||case when act='prepare' then jsonb_build_object('storagePath',m.storage_path) else '{}'::jsonb end order by m.id),'[]') into result from public.building_sales_materials m where m.id=any(ids);
 if act='search' then
  -- Tokens and literal terms are parameter data. No dynamic SQL, wildcard or query-language execution.
  if jsonb_array_length(p_input->'terms') not between 1 and 6 or jsonb_array_length(p_input->'tokens')>240 then return jsonb_build_object('allowed',false);end if;
  select jsonb_build_object('documents',result,'total',count(*),'matches',coalesce(jsonb_agg(x.body order by x.document_id,x.ordinal) filter(where x.rn<=least(20,greatest(1,(p_input->>'limit')::int))),'[]')) into result from (
   select c.document_id,c.ordinal,row_number()over(order by c.document_id,c.ordinal) rn,
    jsonb_build_object('documentId',c.document_id,'ordinal',c.ordinal,'text',c.text,'location',c.location,'page',c.page) body
   from private.ai_document_chunks c join private.ai_document_indexes i on i.document_id=c.document_id
    join public.building_sales_materials m on m.id=c.document_id
   where c.document_id=any(ids) and i.source_version=private.ai_document_version(m) and i.parser_version='local-text/1'
    and c.tokens @> array(select jsonb_array_elements_text(p_input->'tokens'))
    and not exists(select 1 from jsonb_array_elements_text(p_input->'terms') t where strpos(lower(c.text),lower(t))=0)
  ) x;
  return jsonb_build_object('allowed',true,'revision',revision,'search',result);
 end if;
 if act not in ('catalog','metadata','prepare') then return jsonb_build_object('allowed',false);end if;
 return jsonb_build_object('allowed',true,'revision',revision,'documents',result);
end $$;

create or replace function private.ai_business_research_snapshot(p_actor uuid,p_effective uuid,p_session uuid,p_plan jsonb)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='15s' as $$
declare a jsonb;g private.ai_business_research_grants;tool text;module text;ids uuid[];markets text[];fields text[];rows jsonb;old_sub text;old_claims text;
begin
 a:=public.ai_query_authority(p_actor,p_effective,p_session);
 if a->>'allowed' is distinct from 'true' or p_actor is distinct from p_effective or not (a->'capabilities' ? 'query:catalog')
 then return jsonb_build_object('allowed',false);end if;
 if not private.unified_allowed(a->'permission_context','business_read') then return '{"allowed":false}'; end if;
 g.modules:=array['profile','submarket','supply'];
 if private.unified_allowed(a->'permission_context','manage') then
   g.modules:=array_append(g.modules,'stacking');
 end if;
 g.profile_fields:=array['district','submarket','grade','completionYear','leasableArea','address','brochureDistrict','completionDate','gfaTotal','gfaOffice','standardFloorArea','height','floors','floorsAbove','floorsBelow','parking','metro','leed','well','greenStandard','propertyManagement','delivery','elevators','telecom','hvac','availablePeriods','nameEn','brochureNameCn','brochureSubmarket','brochureGrade'];
 g.allow_submissions:=private.unified_allowed(a->'permission_context','manage');
 g.allow_export:=true; g.all_submarkets:=true; g.all_buildings:=true;
 g.revision:=md5(a->>'permission_revision')::uuid;
 if p_plan=jsonb_build_object('tool','capabilities') then return jsonb_build_object('allowed',true,'modules',g.modules,'profileFields',array(select f from unnest(g.profile_fields) f where a->'capabilities' ? 'query:brochure' and (f not in ('height','floors','parking') or a->'fields' ? f) and (f<>'availablePeriods' or a->'capabilities' ? 'query:quarter')),'submissions',g.allow_submissions,'export',g.allow_export);end if;
 tool:=p_plan->>'tool';module:=case tool when 'query_building_dossier' then 'profile' when 'query_submarket_profile' then 'submarket' when 'query_future_supply' then 'supply' when 'query_stacking_plan' then 'stacking' when 'query_building_towers' then 'stacking' end;
 if module is null or not(module=any(g.modules))
   or (module='stacking' and private.unified_allowed(a->'permission_context','manage') is not true)
 then return jsonb_build_object('allowed',false);end if;
 if jsonb_typeof(p_plan) is distinct from 'object' or p_plan-array['tool','buildingIds','submarkets','fields','source','period']<>'{}'::jsonb then raise exception 'INVALID_BUSINESS_PLAN';end if;
 ids:=array(select jsonb_array_elements_text(coalesce(p_plan->'buildingIds','[]'))::uuid);
 markets:=array(select jsonb_array_elements_text(coalesce(p_plan->'submarkets','[]')));
 fields:=array(select jsonb_array_elements_text(coalesce(p_plan->'fields','[]')));
 if (module in ('profile','stacking') and (cardinality(ids)<1 or cardinality(ids)>20))
 or (module in ('submarket','supply') and (cardinality(markets)<1 or cardinality(markets)>8))
 or cardinality(fields)>29 then raise exception 'INVALID_BUSINESS_SCOPE';end if;
 if not (g.all_submarkets or markets<@g.submarkets) or not ((a->>'all_submarkets')::boolean or to_jsonb(markets)<@(a->'submarkets'))
 or not(g.all_buildings or ids<@g.building_ids) or not((a->>'all_buildings')::boolean or to_jsonb(ids)<@(a->'building_ids'))
 then return jsonb_build_object('allowed',false);end if;
 -- A market brief or supply universe cannot be inferred from a single-building grant.
 if module in ('submarket','supply') and (not g.all_buildings or not (a->>'all_buildings')::boolean) then return jsonb_build_object('allowed',false);end if;
 if module='profile' and (not fields<@g.profile_fields or not(a->'capabilities' ? 'query:brochure')
 or ('height'=any(fields) and not(a->'fields' ? 'height')) or ('floors'=any(fields) and not(a->'fields' ? 'floors'))
 or ('parking'=any(fields) and not(a->'fields' ? 'parking'))
 or ('availablePeriods'=any(fields) and not(a->'capabilities' ? 'query:quarter'))) then return jsonb_build_object('allowed',false);end if;
 if module='supply' and (coalesce(p_plan->>'source','') not in ('catalog','submitted_quarter','latest_submitted')
 or ((p_plan->>'source'='submitted_quarter') is distinct from (p_plan ? 'period'))) then raise exception 'INVALID_SUPPLY_SOURCE';end if;
 if module='supply' and p_plan->>'source'<>'catalog' and (not g.allow_submissions or not(a->'capabilities' ? 'query:quarter')) then return jsonb_build_object('allowed',false);end if;
 if p_plan ? 'period' and (jsonb_typeof(p_plan->'period') is distinct from 'object' or (p_plan->'period')-array['year','quarter']<>'{}'::jsonb
 or coalesce((p_plan->'period'->>'year')::int,0) not between 1900 and 2200 or coalesce((p_plan->'period'->>'quarter')::int,0) not between 1 and 4) then raise exception 'INVALID_SUPPLY_PERIOD';end if;
 old_sub:=current_setting('request.jwt.claim.sub',true);old_claims:=current_setting('request.jwt.claims',true);
 perform set_config('request.jwt.claim.sub',p_effective::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',p_effective,'role','authenticated')::text,true);
 if module in ('profile','stacking') and exists(select 1 from unnest(ids) i where not exists(select 1 from public.buildings b
  where b.id=i and b.merged_into_id is null and private.map_building_visible(b.id)
  and (g.all_submarkets or b.submarket=any(g.submarkets)) and ((a->>'all_submarkets')::boolean or a->'submarkets' ? b.submarket)))
 then
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 return jsonb_build_object('allowed',false);end if;
 if module='profile' then
 select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'buildingId',b.id,'data',
  jsonb_build_array(private.ai_business_evidence('buildings',b.id::text,
   (select jsonb_object_agg(key,value) from jsonb_each(jsonb_build_object('district',b.district::text,'submarket',b.submarket::text,'grade',b.grade::text,'completionYear',b.completion_year::text,'leasableArea',b.leasable_area::text)||jsonb_build_object('name',b.name)) where key='name' or key=any(fields)),
   to_jsonb(b)-array['contact_phone','owner','notes','former_names']))
  ||coalesce((select jsonb_agg(private.ai_business_evidence('building_brochure_data',d.id::text,
   coalesce((select jsonb_object_agg(key,value) from jsonb_each(jsonb_build_object('nameEn',d.name_en::text,'brochureNameCn',d.name_cn::text,'brochureSubmarket',d.submarket::text,'brochureGrade',d.grade::text,'address',d.address::text,'brochureDistrict',d.district::text,'completionDate',d.completion_date::text,'gfaTotal',d.gfa_total::text,'gfaOffice',d.gfa_office::text,'standardFloorArea',d.standard_floor_area::text,'height',d.building_height::text,'floors',d.building_floors::text,'floorsAbove',d.floors_above::text,'floorsBelow',d.floors_below::text,'parking',d.parking_total::text,'metro',d.metro_access::text,'leed',d.leed_certification::text,'well',d.well_certification::text,'greenStandard',d.green_building_standard::text,'propertyManagement',d.property_management::text,'delivery',d.delivery_standard::text,'elevators',d.elevator_passenger::text,'telecom',d.telecom_provider::text,'hvac',d.hvac_system::text)) where key=any(fields)),'{}'),to_jsonb(d),d.updated_at::text) order by d.id)
   from public.building_brochure_data d where d.building_id=b.id and fields && array['nameEn','brochureNameCn','brochureSubmarket','brochureGrade','address','brochureDistrict','completionDate','gfaTotal','gfaOffice','standardFloorArea','height','floors','floorsAbove','floorsBelow','parking','metro','leed','well','greenStandard','propertyManagement','delivery','elevators','telecom','hvac']),'[]')
  ||case when 'availablePeriods'=any(fields) then coalesce((select jsonb_agg(private.ai_business_evidence('building_metrics',m.id::text,
   jsonb_build_object('availablePeriods',m.record_year::text||'Q'||m.record_quarter::text),
   jsonb_build_array(m.id,m.record_year,m.record_quarter,m.is_draft),null,null,jsonb_build_object('year',m.record_year,'quarter',m.record_quarter))
   order by m.record_year,m.record_quarter,m.id) from public.building_metrics m where m.building_id=b.id and m.is_draft is not true),'[]') else '[]'::jsonb end
 ) order by b.id),'[]') into rows from public.buildings b where b.id=any(ids);
 elsif module='submarket' then
 select coalesce(jsonb_agg(jsonb_build_object('id',p.submarket,'name',p.submarket,'buildingId',null,'editorial',jsonb_build_object('headline',p.headline,'overview',p.overview,'industries',p.industries,'transport',p.transport,'demographics',p.demographics,'policies',p.policies,'insights',p.insights),'data',jsonb_build_array(
  private.ai_business_evidence('map_submarket_profiles',p.submarket,jsonb_build_object('name',p.submarket,'headline',p.headline,'overview',p.overview,
  'industries',p.industries,'transport',p.transport,'published',p.is_published::text),to_jsonb(p)-array['updated_by','published_by'],p.updated_at::text))) order by p.submarket),'[]')
 into rows from public.map_submarket_profiles p where p.submarket=any(markets);
 elsif module='supply' then
 select coalesce(jsonb_agg(body order by id),'[]') into rows from (
  select f.id,jsonb_build_object('id',f.id,'name',f.name,'buildingId',null,'data',jsonb_build_array(
   private.ai_business_evidence('future_supplies',f.id::text,jsonb_build_object('name',f.name,'submarket',f.submarket,'district',f.district,'grade',f.grade,
   'launchYear',f.launch_year,'launchQuarter',f.launch_quarter,'catalogArea',f.total_area::text,'status',f.status,'entered',f.is_entered_market::text,
   'linkedBuilding',case when f.building_id is not null and exists(select 1 from public.buildings b where b.id=f.building_id and b.merged_into_id is null and private.map_building_visible(b.id)
   and (g.all_submarkets or b.submarket=any(g.submarkets)) and ((a->>'all_submarkets')::boolean or a->'submarkets' ? b.submarket)) then f.building_id::text end),
   to_jsonb(f)-array['owner','contact_phone','assigned_to','notes'],f.created_at::text))
   ||case when p_plan->>'source'='catalog' then '[]'::jsonb else coalesce((select jsonb_agg(private.ai_business_evidence('future_supply_submissions',s.id::text,
    jsonb_build_object('submittedArea',s.total_area::text,'submissionPeriod',s.record_year::text||'Q'||s.record_quarter::text),
    jsonb_build_array(s.id,s.record_year,s.record_quarter,s.total_area,s.updated_at),s.updated_at::text,null,jsonb_build_object('year',s.record_year,'quarter',s.record_quarter)) order by s.id)
    from public.future_supply_submissions s where s.future_supply_id=f.id and
    (case when p_plan->>'source'='submitted_quarter' then s.record_year=(p_plan->'period'->>'year')::int and s.record_quarter=(p_plan->'period'->>'quarter')::int
     else (s.record_year,s.record_quarter)=(select x.record_year,x.record_quarter from public.future_supply_submissions x where x.future_supply_id=f.id order by x.record_year desc,x.record_quarter desc limit 1) end)),'[]') end) body
  from public.future_supplies f where f.submarket=any(markets) order by f.id limit 5001
 ) r;
 elsif tool='query_building_towers' then
  -- Identity-only read under the existing stacking permission, including towers without units.
  select coalesce(jsonb_agg(body order by id),'[]') into rows from (
    select t.id, jsonb_build_object('id',t.id,'name',t.display_name,'buildingId',t.building_id,'data',jsonb_build_array(
      private.ai_business_evidence('stacking_plan_towers',t.id::text,
        jsonb_build_object('tower',t.display_name,'towerCode',t.code),
        jsonb_build_array(t.id,t.building_id,t.code,t.display_name)))) body
    from public.stacking_plan_towers t where t.building_id=any(ids)
    order by t.id limit 5001
  ) tower_rows;
 else
 if exists(select 1 from public.stacking_plan_towers t join public.stacking_plan_floors f on f.tower_id=t.id
  join public.stacking_plan_spaces s on s.floor_id=f.id join public.stacking_plan_sources ss on ss.id=s.source_id
  join public.stacking_plan_sources fs on fs.id=f.source_id where t.building_id=any(ids) and (ss.building_id<>t.building_id or fs.building_id<>t.building_id))
 then raise exception 'STACKING_IDENTITY_MISMATCH';end if;
 select coalesce(jsonb_agg(body order by id),'[]') into rows from (
 select s.id,jsonb_build_object('id',s.id,'name',b.name,'buildingId',b.id,'data',jsonb_build_array(
  private.ai_business_evidence('buildings',b.id::text,jsonb_build_object('building',b.name),to_jsonb(b)-array['contact_phone','owner','notes']),
  private.ai_business_evidence('stacking_plan_towers',t.id::text,jsonb_build_object('tower',t.display_name,'towerCode',t.code),to_jsonb(t)),
  private.ai_business_evidence('stacking_plan_floors',fl.id::text,jsonb_build_object('floor',fl.floor_code,'floorArea',fl.floor_area_sqm::text,'use',fl.use_type),to_jsonb(fl)),
  private.ai_business_evidence('stacking_plan_spaces',s.id::text,jsonb_build_object('unit',s.unit_code,'status',s.occupancy_status,'unitArea',s.area_sqm::text,'verification',s.verification_status),
   jsonb_build_array(s.id,s.unit_code,s.occupancy_status,s.area_sqm,s.verification_status,s.source_id,s.revision,s.updated_at),s.updated_at::text),
  private.ai_business_evidence('stacking_plan_sources',ss.id,jsonb_build_object('sourceDate',ss.source_as_of::text,'dateKind',ss.as_of_kind,'review',ss.review_state),
   jsonb_build_array(ss.id,ss.building_id,ss.source_as_of,ss.as_of_kind,ss.review_state),null,case when ss.review_state='verified' and ss.as_of_kind<>'unknown' then ss.source_as_of::text end),
  private.ai_business_evidence('stacking_plan_sources',fs.id,jsonb_build_object('floorSourceDate',fs.source_as_of::text,'floorDateKind',fs.as_of_kind,'floorReview',fs.review_state),
   jsonb_build_array(fs.id,fs.building_id,fs.source_as_of,fs.as_of_kind,fs.review_state),null,case when fs.review_state='verified' and fs.as_of_kind<>'unknown' then fs.source_as_of::text end))) body
 from public.buildings b join public.stacking_plan_towers t on t.building_id=b.id
 join public.stacking_plan_floors fl on fl.tower_id=t.id join public.stacking_plan_spaces s on s.floor_id=fl.id
 join public.stacking_plan_sources ss on ss.id=s.source_id and ss.building_id=b.id
 join public.stacking_plan_sources fs on fs.id=fl.source_id and fs.building_id=b.id
 where b.id=any(ids) order by s.id limit 5001) r;
 end if;
 perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
 if jsonb_array_length(rows)>5000 or exists(select 1 from jsonb_array_elements(rows) r where jsonb_array_length(r->'data')>1000) or (select count(*) from jsonb_array_elements(rows) r cross join lateral jsonb_array_elements(r->'data') d)>20000
 then return jsonb_build_object('allowed',true,'over_limit',true);end if;
 return jsonb_build_object('allowed',true,'version','business-research/1','permission_revision',
  encode(sha256(convert_to(jsonb_build_array(a->>'permission_revision',to_jsonb(g))::text,'UTF8')),'hex'),'export',g.allow_export,'records',rows);
end $$;

create or replace function private.ai_lease_research_snapshot(p_actor uuid,p_effective uuid,p_session uuid,p_source text)
returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare a jsonb; g private.ai_lease_research_grants; requested_sources text[]; result_rows jsonb; links jsonb:='[]';
begin
  a:=public.ai_query_authority(p_actor,p_effective,p_session);
  if a->>'allowed' is distinct from 'true' or p_actor<>p_effective
    or not (a->'capabilities' ? 'query:catalog') then return jsonb_build_object('allowed',false); end if;
  if not private.unified_allowed(a->'permission_context','business_read') then return '{"allowed":false}'; end if;
  g.allow_details:=private.unified_allowed(a->'permission_context','manage');
  -- Match resolveLeaseReadAccess: ordinary editors cannot inspect archived transactions through AI.
  g.sources:=case when g.allow_details then array['live','history'] else array['live'] end;
  requested_sources:=case p_source
    when 'live' then array['live']
    when 'history' then array['history']
    when 'combined' then array['live','history']
  end;
  if requested_sources is null or not (requested_sources <@ g.sources)
    then return '{"allowed":false}'; end if;
  g.all_submarkets:=true; g.all_buildings:=true;
  g.allow_financials:=g.allow_details; g.allow_export:=true; g.min_group_size:=3;
  g.revision:=md5(a->>'permission_revision')::uuid;
  with scoped as (
    select v.*,encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex') as fingerprint,b.name as canonical_name
    from public.lease_transactions_read_v1 v left join public.buildings b on b.id=v.building_id
    -- Each UNION branch has a constant source. Filter before the cap so
    -- PostgreSQL skips unrequested branches, including the historical table.
    where v.record_source=any(requested_sources)
      and (g.all_submarkets or v.sub_market=any(g.submarkets))
      and ((a->>'all_submarkets')::boolean or a->'submarkets' ? v.sub_market)
      and (g.all_buildings or (v.building_match_scope in ('exact','reference') and v.building_id=any(g.building_ids)))
      and ((a->>'all_buildings')::boolean or (v.building_match_scope in ('exact','reference') and a->'building_ids' ? v.building_id::text))
    order by v.record_source,v.source_record_id limit 20001
  ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',record_source||':'||source_record_id,'source',record_source,'fingerprint',fingerprint,
      'buildingId',building_id,'building',coalesce(canonical_name,new_building),'alias',new_building,
      'match',building_match_scope,'submarket',sub_market,'industry',industry,
      'start',transaction_period_start,'end',transaction_period_end,'precision',transaction_time_precision,
      'area',area_sqm::text,'quality',quality_status,
      'financials',case when g.allow_financials then jsonb_build_object('faceRent',face_rent::text,
        'effectiveRent',effective_rent::text,'managementFee',management_fee::text,
        'leaseMonths',lease_term_months::text,'fitOutMonths',fit_out_months::text,'freeMonths',rent_free_months::text) else '{}'::jsonb end
    ) order by record_source,source_record_id),'[]'::jsonb) into result_rows from scoped;
  if jsonb_array_length(result_rows)>20000 then
    return jsonb_build_object('allowed',true,'over_limit',true); end if;
  if p_source='combined' then
    select coalesce(jsonb_agg(jsonb_build_object('live','live:'||d.live_id,'history','history:'||d.history_id,
      'liveFingerprint',d.live_fingerprint,'historyFingerprint',d.history_fingerprint,'revision',d.revision)
      order by d.live_id),'[]'::jsonb) into links from private.ai_lease_verified_duplicates d
      where exists (select 1 from public.lease_transactions_read_v1 live
        where live.record_source='live' and live.source_record_id=d.live_id);
  end if;
  return jsonb_build_object('allowed',true,'version','lease-research/1',
    'permission_revision',encode(sha256(convert_to(jsonb_build_array(a->>'permission_revision',to_jsonb(g))::text,'UTF8')),'hex'),
    'sources',to_jsonb(requested_sources),'details',g.allow_details,'financials',g.allow_financials,'export',g.allow_export,
    'minGroupSize',g.min_group_size,'rows',result_rows,'links',links);
end $$;

-- Keep existing callers working with the safe live default. The explicit
-- overload requires p_source so PostgREST can distinguish the two signatures.
create or replace function private.ai_lease_research_snapshot(p_actor uuid,p_effective uuid,p_session uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.ai_lease_research_snapshot(p_actor,p_effective,p_session,'live');
$$;
create or replace function public.ai_lease_research_snapshot(p_actor uuid,p_effective uuid,p_session uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.ai_lease_research_snapshot(p_actor,p_effective,p_session);
$$;
create or replace function public.ai_lease_research_snapshot(p_actor uuid,p_effective uuid,p_session uuid,p_source text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.ai_lease_research_snapshot(p_actor,p_effective,p_session,p_source);
$$;
revoke all on function private.ai_lease_research_snapshot(uuid,uuid,uuid,text),
  public.ai_lease_research_snapshot(uuid,uuid,uuid,text),
  private.ai_lease_research_snapshot(uuid,uuid,uuid),
  public.ai_lease_research_snapshot(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.ai_lease_research_snapshot(uuid,uuid,uuid,text),
  public.ai_lease_research_snapshot(uuid,uuid,uuid,text),
  private.ai_lease_research_snapshot(uuid,uuid,uuid),
  public.ai_lease_research_snapshot(uuid,uuid,uuid) to service_role;
comment on function public.ai_lease_research_snapshot(uuid,uuid,uuid)
  is 'Service-only AI lease research on active live transactions; supply p_source to request history or combined.';
comment on function public.ai_lease_research_snapshot(uuid,uuid,uuid,text)
  is 'Service-only AI lease research with explicit live, history or combined scope and current permissions.';

create or replace function private.ai_lease_expiry_leads(
  p_actor uuid, p_effective uuid, p_session uuid, p_as_of date, p_months integer,
  p_submarkets text[], p_industries text[], p_building_ids uuid[],
  p_min_area numeric, p_max_area numeric, p_limit integer
) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='5s' as $$
declare a jsonb; g private.ai_lease_research_grants; window_end date; items jsonb;
begin
  a:=public.ai_query_authority(p_actor,p_effective,p_session);
  if a->>'allowed' is distinct from 'true' or p_actor<>p_effective
    or not (a->'capabilities' ? 'query:catalog') then return jsonb_build_object('allowed',false); end if;
  if not private.unified_allowed(a->'permission_context','lease_expiry')
    or not private.unified_allowed(a->'permission_context','business_read') then return '{"allowed":false}'; end if;
  g.allow_details:=private.unified_allowed(a->'permission_context','manage');
  -- Operational leads are bound to current deals. The history workspace uses an explicit source.
  g.sources:=array['live'];
  g.all_submarkets:=true; g.all_buildings:=true;
  g.allow_financials:=g.allow_details; g.allow_export:=true; g.min_group_size:=3;
  g.revision:=md5(a->>'permission_revision')::uuid;
  if p_as_of is null or p_as_of not between date '2000-01-01' and date '2100-12-31'
    or p_months is null or p_months not between 1 and 12 or p_limit is null or p_limit not between 1 and 50
    or coalesce(cardinality(p_submarkets),0)>20 or coalesce(cardinality(p_industries),0)>20
    or coalesce(cardinality(p_building_ids),0)>20 or p_min_area<0 or p_max_area<0
    or p_min_area>p_max_area then raise exception using errcode='22023',message='invalid lease expiry search'; end if;
  if exists(select 1 from unnest(p_submarkets) name where (not g.all_submarkets and not name=any(g.submarkets))
      or (not (a->>'all_submarkets')::boolean and not (a->'submarkets' ? name)))
    or exists(select 1 from unnest(p_building_ids) id where (not g.all_buildings and not id=any(g.building_ids))
      or (not (a->>'all_buildings')::boolean and not (a->'building_ids' ? id::text)))
    then return jsonb_build_object('allowed',false); end if;

  window_end:=(p_as_of+make_interval(months=>p_months))::date;
  with scoped as (
    select v.record_source, v.source_record_id, v.sub_market, v.industry, v.sub_industry,
      v.building_id, v.area_sqm,
      case when v.lease_term_months between 1 and 120 and v.lease_term_months=trunc(v.lease_term_months)
        then (v.transaction_period_start+make_interval(months=>v.lease_term_months::int))::date end as expiry_start,
      case when v.lease_term_months between 1 and 120 and v.lease_term_months=trunc(v.lease_term_months)
        then (v.transaction_period_end+make_interval(months=>v.lease_term_months::int))::date end as expiry_end
    from public.lease_transactions_read_v1 v
    where v.record_source=any(g.sources)
      and (g.all_submarkets or v.sub_market=any(g.submarkets))
      and ((a->>'all_submarkets')::boolean or a->'submarkets' ? v.sub_market)
      and (g.all_buildings or (v.building_match_scope in ('exact','reference') and v.building_id=any(g.building_ids)))
      and ((a->>'all_buildings')::boolean or (v.building_match_scope in ('exact','reference') and a->'building_ids' ? v.building_id::text))
      and (p_submarkets is null or v.sub_market=any(p_submarkets))
      and (p_industries is null or v.industry=any(p_industries) or v.sub_industry=any(p_industries))
      and (p_building_ids is null or (v.building_match_scope in ('exact','reference') and v.building_id=any(p_building_ids)))
      and (p_min_area is null or v.area_sqm>=p_min_area)
      and (p_max_area is null or v.area_sqm<=p_max_area)
      and v.lease_term_months between 1 and 120 and v.lease_term_months=trunc(v.lease_term_months)
      and v.transaction_time_precision in ('date','quarter')
  ), selected as (
    select * from scoped
    where expiry_start<window_end and expiry_end>=p_as_of
    order by expiry_start,record_source,source_record_id limit p_limit+1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'sourceKind',s.record_source,'sourceId',s.source_record_id,
    'fingerprint',encode(sha256(convert_to(jsonb_build_array(origin.snapshot,s.sub_market,s.industry,s.sub_industry,s.area_sqm,s.building_id)::text,'UTF8')),'hex'),
    'tenant',origin.snapshot->>'company','building',origin.snapshot->>'building',
    'buildingId',s.building_id,'submarket',s.sub_market,'industry',coalesce(s.industry,s.sub_industry),
    'area',s.area_sqm::text,'expiryStart',s.expiry_start,'expiryEnd',s.expiry_end,
    'sourceDate',origin.snapshot->>'source_info_date','sourceFile',origin.snapshot->>'source_file',
    'sourceSheet',origin.snapshot->>'source_sheet','sourceRow',origin.snapshot->'source_row'
  ) order by s.expiry_start,s.record_source,s.source_record_id),'[]'::jsonb) into items
  from selected s cross join lateral (select private.lease_expiry_source_v2(s.record_source,s.source_record_id) snapshot) origin;
  return jsonb_build_object('allowed',true,'items',items,'windowEnd',window_end,
    'leaseRevision',encode(sha256(convert_to(jsonb_build_array(a->>'permission_revision',to_jsonb(g))::text,'UTF8')),'hex'));
end $$;

commit;
