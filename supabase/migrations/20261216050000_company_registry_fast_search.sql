begin;

-- Keep lease-derived terms independent of verified names. In particular a
-- confirmation of a history-only company must never publish its old aliases.
lock table public.lease_transactions, public.lease_transactions_history in share row exclusive mode;
alter table public.standard_company_registry
  add column if not exists live_aliases text[] not null default '{}',
  add column if not exists history_aliases text[] not null default '{}',
  add column if not exists live_hits bigint not null default 0,
  add column if not exists history_hits bigint not null default 0,
  add column if not exists search_keys text not null default '',
  add column if not exists history_keys text not null default '';

create table if not exists private.registry_lease_terms (
  history boolean not null,
  lease_id uuid not null,
  normalized text not null,
  canonical text not null,
  alias text,
  primary key (history, lease_id)
);
alter table private.registry_lease_terms enable row level security;
revoke all on private.registry_lease_terms from public, anon, authenticated, service_role;
create index if not exists registry_lease_terms_name on private.registry_lease_terms(normalized);

create or replace function private.registry_lease_name(company text, full_name text)
returns table(normalized text, canonical text, alias text)
language sql immutable set search_path='' as $$
  with cleaned as (
    select private.clean_standard_company_name(company) as short_name,
           private.clean_standard_company_name(full_name) as legal
  ), names as (
    select case when private.standard_company_legal_name(legal) then legal
                when private.standard_company_legal_name(short_name) then short_name end as name,
           case when private.standard_company_name_valid(short_name)
                  and not private.standard_company_legal_name(short_name) then short_name end as nickname
    from cleaned
  )
  select private.normalize_standard_company_name(name), name, nickname from names where name is not null
$$;

-- Delimiters cannot occur in valid company names. Pre-normalize at write time,
-- including manual confirmations and official brand keywords.
create or replace function private.registry_search_keys_v1()
returns trigger language plpgsql set search_path='' as $$
begin
  new.search_keys := '|' || new.normalized_name || '|' || coalesce((
    select string_agg(distinct private.normalize_standard_company_name(k) || '|', '')
    from unnest(new.live_aliases || new.brand_keywords ||
      case when new.source='historical_seed' then '{}'::text[] else new.aliases end) k
  ), '');
  new.history_keys := coalesce((
    select '|' || string_agg(distinct private.normalize_standard_company_name(k) || '|', '')
    from unnest(new.history_aliases) k
  ), '');
  return new;
end $$;
drop trigger if exists registry_search_keys on public.standard_company_registry;
create trigger registry_search_keys before insert or update on public.standard_company_registry
  for each row execute function private.registry_search_keys_v1();

create or replace function private.refresh_registry_terms_v1(keys text[])
returns void language plpgsql set search_path='' as $$
begin
  if cardinality(keys)=0 then return; end if;
  -- Serialize competing updates to the same name, even before it has a
  -- registry row. Bounded lock stripes also work for large import statements.
  perform pg_advisory_xact_lock(71405, stripe) from (
    select distinct hashtext(k) & 255 as stripe from unnest(keys) k order by stripe
  ) locks;
  with grouped as (
    select normalized,
      coalesce(min(canonical collate "C") filter (where not history),min(canonical collate "C")) as canonical,
      private.standard_company_merge_keywords('{}',array_agg(alias) filter (where not history and alias is not null)) as live,
      private.standard_company_merge_keywords('{}',array_agg(alias) filter (where history and alias is not null)) as archived,
      count(*) filter (where not history) as l, count(*) filter (where history) as h
    from private.registry_lease_terms where normalized=any(keys)
    group by normalized
  )
  insert into public.standard_company_registry as r
    (normalized_name,canonical_name,source,aliases,visibility_scope,hit_count,live_aliases,history_aliases,live_hits,history_hits)
  select normalized,canonical,'historical_seed',case when l>0 then live else archived end,
    case when l>0 then 'shared' else 'admin_history' end,case when l>0 then l else h end,live,archived,l,h
  from grouped order by normalized
  on conflict(normalized_name) do update set
    canonical_name=case when r.source='historical_seed' then excluded.canonical_name else r.canonical_name end,
    aliases=case when r.source='historical_seed' then excluded.aliases else r.aliases end,
    visibility_scope=case when r.source='historical_seed' then excluded.visibility_scope else r.visibility_scope end,
    hit_count=case when r.source='historical_seed' then excluded.hit_count else r.hit_count end,
    live_aliases=excluded.live_aliases, history_aliases=excluded.history_aliases,
    live_hits=excluded.live_hits, history_hits=excluded.history_hits;

  -- A void, rename or deletion must immediately withdraw the last live alias.
  -- Keep the ID and any manually verified data, just as the original seed did.
  update public.standard_company_registry r set
    live_aliases='{}',history_aliases='{}',live_hits=0,history_hits=0,
    visibility_scope=case when source='historical_seed' then 'admin_history' else visibility_scope end,
    aliases=case when source='historical_seed' then '{}' else aliases end,
    hit_count=case when source='historical_seed' then 0 else hit_count end
  where normalized_name=any(keys)
    and not exists (select from private.registry_lease_terms t where t.normalized=r.normalized_name);
end $$;

create or replace function private.sync_registry_leases_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  archived boolean := tg_table_name='lease_transactions_history';
  removed text[] := '{}';
  added text[] := '{}';
begin
  if tg_op='TRUNCATE' then
    with gone as (delete from private.registry_lease_terms where history=archived returning normalized)
      select array_agg(distinct normalized) into removed from gone;
  elsif tg_op in ('DELETE','UPDATE') then
    with gone as (
      delete from private.registry_lease_terms t using old_leases o
        where t.history=archived and t.lease_id=o.id returning t.normalized
    ) select array_agg(distinct normalized) into removed from gone;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    -- History has no record_status column. Only the live branch uses the
    -- active projection's predicate. Neither branch touches unchanged leases.
    if archived then
      with saved as (
        insert into private.registry_lease_terms
        select true,n.id,k.* from new_leases n
          cross join lateral private.registry_lease_name(n.company,n.suspected_company_fullname) k
        returning normalized
      ) select array_agg(distinct normalized) into added from saved;
    else
      with saved as (
        insert into private.registry_lease_terms
        select false,n.id,k.* from new_leases n
          cross join lateral private.registry_lease_name(n.company,n.suspected_company_fullname) k
        where n.record_status='active' returning normalized
      ) select array_agg(distinct normalized) into added from saved;
    end if;
  end if;
  perform private.refresh_registry_terms_v1(coalesce(removed,'{}') || coalesce(added,'{}'));
  return null;
end $$;

do $$
declare rel text; op text; refs text;
begin
  foreach rel in array array['lease_transactions','lease_transactions_history'] loop
    foreach op in array array['insert','update','delete','truncate'] loop
      refs := case op when 'insert' then 'referencing new table as new_leases'
                      when 'update' then 'referencing old table as old_leases new table as new_leases'
                      when 'delete' then 'referencing old table as old_leases' else '' end;
      execute format('drop trigger if exists registry_%s on public.%I',op,rel);
      execute format('create trigger registry_%s after %s on public.%I %s
        for each statement execute function private.sync_registry_leases_v1()',op,op,rel,refs);
    end loop;
  end loop;
end $$;

-- Backfill once per migration replay, under the same lock as trigger setup.
truncate private.registry_lease_terms;
insert into private.registry_lease_terms
  select false,n.id,k.* from public.lease_transactions_active_v1 n
    cross join lateral private.registry_lease_name(n.company,n.suspected_company_fullname) k
  union all
  select true,n.id,k.* from public.lease_transactions_history n
    cross join lateral private.registry_lease_name(n.company,n.suspected_company_fullname) k;
select private.refresh_registry_terms_v1(array(
  select normalized from private.registry_lease_terms union select normalized_name from public.standard_company_registry
));

-- Keep the existing maintenance RPC and its read-only preview. Rebuilding a
-- missing registry entry must also restore both scopes and their ranking.
create or replace function public.seed_standard_company_registry_from_leases_v1(p_dry_run boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare names text[]; missing bigint;
begin
  if p_dry_run is false then
    lock table public.lease_transactions,public.lease_transactions_history in share row exclusive mode;
    lock table public.standard_company_registry in share row exclusive mode;
  end if;
  select coalesce(array_agg(t.normalized),'{}'),count(*) filter (where r.id is null)
    into names,missing from (select distinct normalized from private.registry_lease_terms) t
    left join public.standard_company_registry r on r.normalized_name=t.normalized;
  if p_dry_run is false then perform private.refresh_registry_terms_v1(names); end if;
  return jsonb_build_object('dryRun',p_dry_run is not false,'candidates',cardinality(names),
    'newCandidates',missing,'inserted',case when p_dry_run is false then missing else 0 end);
end $$;

drop index if exists public.standard_company_registry_search_trgm;
create index if not exists registry_keys_trgm on public.standard_company_registry using gin (search_keys extensions.gin_trgm_ops);
create index if not exists registry_history_keys_trgm on public.standard_company_registry using gin (history_keys extensions.gin_trgm_ops)
  where history_hits>0;

-- Ensure pg_trgm shared library is loaded in this session before setting its GUC on non-superuser PG17.
do $$ begin perform extensions.similarity('',''); end $$;

create or replace function public.search_standard_company_registry_v1(
  p_query text,p_limit integer default 8,p_include_history boolean default false,p_actor uuid default null,p_session uuid default null
) returns table(canonical_name text)
language plpgsql stable security definer set search_path=pg_catalog,extensions
set pg_trgm.word_similarity_threshold='0.43' set plan_cache_mode='force_custom_plan' as $$
declare
  can_history boolean := p_include_history is true and
    coalesce(private.unified_allowed(private.unified_context(p_actor,p_session),'manage'),false);
  term text := private.normalize_standard_company_name(p_query);
  pattern text := '%' || replace(term,'_','\_') || '%';
  max_rows integer := least(greatest(coalesce(p_limit,8),1),12);
  got integer;
  typos text[] := '{}';
begin
  if not private.standard_company_name_valid(private.clean_standard_company_name(p_query)) then return; end if;
  return query
    select r.canonical_name from public.standard_company_registry r
    where (r.visibility_scope='shared' or (can_history and r.history_hits>0))
      and (r.search_keys like pattern or (can_history and r.history_hits>0 and r.history_keys like pattern))
    order by case
      when r.normalized_name=term then 6
      when strpos(r.search_keys,'|'||term||'|')>0 or (can_history and strpos(r.history_keys,'|'||term||'|')>0) then 5
      when starts_with(r.normalized_name,term) then 4
      when strpos(r.search_keys,'|'||term)>0 or (can_history and strpos(r.history_keys,'|'||term)>0) then 3
      else 2 end desc,
      (case when r.source='historical_seed' then 0 else r.hit_count end +
        r.live_hits + case when can_history then r.history_hits else 0 end) desc,r.canonical_name
    limit max_rows;
  get diagnostics got=row_count;
  if got>=max_rows or length(term)<3 then return; end if;

  -- A typo always ranks below a literal match. Defer this second index probe
  -- until needed, without expanding every company's aliases on each keystroke.
  if length(term)<=8 then
    typos := array(select '%|' || replace(left(term,i-1),'_','\_') || '_' ||
      replace(substr(term,i+1),'_','\_') || '%' from generate_series(1,length(term)) i);
  end if;
  return query
    select r.canonical_name from public.standard_company_registry r
    where (r.visibility_scope='shared' or (can_history and r.history_hits>0))
      and not (r.search_keys like pattern or (can_history and r.history_hits>0 and r.history_keys like pattern))
      and (r.search_keys like any(typos) or (length(term)>=4 and term operator(extensions.<%) r.search_keys)
        or (can_history and r.history_hits>0 and
          (r.history_keys like any(typos) or (length(term)>=4 and term operator(extensions.<%) r.history_keys))))
    order by (select max(extensions.word_similarity(term,k))
      from unnest(string_to_array(r.search_keys || case when can_history then r.history_keys else '' end,'|')) k
      where k<>'') desc,
      (case when r.source='historical_seed' then 0 else r.hit_count end +
        r.live_hits + case when can_history then r.history_hits else 0 end) desc,r.canonical_name
    limit max_rows-got;
end $$;

revoke all on function private.registry_lease_name(text,text),private.registry_search_keys_v1(),
  private.refresh_registry_terms_v1(text[]),private.sync_registry_leases_v1(),
  public.seed_standard_company_registry_from_leases_v1(boolean),
  public.search_standard_company_registry_v1(text,integer,boolean,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.seed_standard_company_registry_from_leases_v1(boolean) to service_role;
grant execute on function public.search_standard_company_registry_v1(text,integer,boolean,uuid,uuid) to service_role;
commit;
