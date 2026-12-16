begin;

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
set local search_path = pg_catalog, extensions;

create or replace function private.clean_standard_company_name(p_name text) returns text
language sql immutable parallel safe set search_path='' as $$
  select nullif(btrim(regexp_replace(regexp_replace(regexp_replace(
    normalize(coalesce(p_name, ''), NFKC), U&'[\200B\200C\200D\FEFF]', '', 'g'),
    '^[[:blank:]]*(企业名称|企业全称|公司名称|客户名称|客户全称)[[:blank:]]*:[[:blank:]]*|[[:blank:]]*\((疑似|待核实|待确认|原名)\)[[:blank:]]*$', '', 'g'),
    '[[:blank:]]+', ' ', 'g')), '')
$$;

create or replace function private.normalize_standard_company_name(p_name text) returns text
language sql immutable parallel safe set search_path='' as $$
  select regexp_replace(lower(coalesce(private.clean_standard_company_name(p_name), '')), '[[:space:]]+', '', 'g')
$$;

create or replace function private.standard_company_name_valid(p_name text) returns boolean
language sql immutable parallel safe set search_path='' as $$
  select coalesce(length(p_name) between 2 and 160
    and p_name collate "C" ~ '^[A-Za-zÀ-ÖØ-öø-ÿ0-9㐀-䶿一-鿿𠀀-𪛟 .&·(),''’_-]+$'
    and p_name collate "C" ~ '[A-Za-zÀ-ÖØ-öø-ÿ㐀-䶿一-鿿𠀀-𪛟]'
    and p_name !~* '^(未知(企业|公司|客户)?|不详|待定|待确认|保密(企业|公司|客户)?|暂未透露|未披露|未提供|测试(企业|公司|客户)?|某(企业|公司|客户)|个人客户|个人|无|空|暂无|N/?A|null|none|TBD|未填写|集团|公司|有限公司|有限责任公司)$', false)
$$;

create or replace function private.standard_company_legal_name(p_name text) returns boolean
language sql immutable parallel safe set search_path='' as $$
  select private.standard_company_name_valid(p_name) and p_name ~* '(有限公司|有限责任公司|公司|事务所|研究院|研究所|银行|大学|基金会|协会|合作社|中心|分行|分公司|分所|支行|(^|[ .,(])(inc|ltd|llc|llp|plc|corp|gmbh|limited|corporation|holdings)\.?)$'
$$;

create table if not exists public.standard_company_registry (
  id uuid primary key default gen_random_uuid(),
  canonical_name text not null unique check (private.standard_company_name_valid(canonical_name)),
  normalized_name text not null unique check (normalized_name = private.normalize_standard_company_name(canonical_name)),
  tax_id text check (tax_id is null or tax_id ~ '^[A-Z0-9]{15,20}$'),
  aliases text[] not null default '{}',
  brand_keywords text[] not null default '{}',
  source text not null check (source in ('historical_seed','aliyun_invoice','manual_verified')),
  hit_count bigint not null default 0 check (hit_count >= 0),
  visibility_scope text not null default 'shared' check (visibility_scope in ('shared','admin_history')),
  last_verified_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.standard_company_registry add column if not exists visibility_scope text not null default 'shared'
  check (visibility_scope in ('shared','admin_history'));
alter table public.standard_company_registry enable row level security;
revoke all on public.standard_company_registry from public, anon, authenticated, service_role;
-- The service-bound entry points control both column disclosure and provenance.

create or replace function private.standard_company_search_document(p_name text, p_aliases text[], p_brands text[])
returns text language sql immutable parallel safe set search_path='' as $$
  select p_name || ' | ' || coalesce(string_agg(private.normalize_standard_company_name(v), ' | '), '')
  from unnest(p_aliases || p_brands) v
$$;

create index if not exists standard_company_registry_search_trgm
  on public.standard_company_registry using gin
  (private.standard_company_search_document(normalized_name, aliases, brand_keywords) extensions.gin_trgm_ops);

create or replace function private.standard_company_merge_keywords(p_left text[], p_right text[]) returns text[]
language sql immutable parallel safe set search_path='' as $$
  select coalesce(array_agg(v order by k), '{}') from (
    select distinct on (k) v,k
    from unnest(p_left || p_right) with ordinality n(v, i)
    cross join lateral (select private.normalize_standard_company_name(v) as k) key
    where private.standard_company_name_valid(v)
    order by k,i
  ) distinct_keywords
$$;

-- Preview and apply run the same candidate selection. Historical rows are only read.
create or replace function private.standard_company_seed_candidates(p_include_history boolean)
returns table(normalized text, canonical text, aliases text[], hits bigint, visibility_scope text)
language sql stable set search_path='' as $$
  with source_rows as (
    select suspected_company_fullname as full_name, company, false as history from public.lease_transactions_active_v1
    union all
    select suspected_company_fullname, company, true from public.lease_transactions_history where p_include_history
  ),
  cleaned as (
    select private.clean_standard_company_name(full_name) as full_name,
      private.clean_standard_company_name(company) as company, history from source_rows
  ),
  names as (
    select case when private.standard_company_legal_name(full_name) then full_name else company end as canonical,
      case when private.standard_company_legal_name(full_name) and private.standard_company_name_valid(company)
        and not private.standard_company_legal_name(company) then company end as alias, history
    from cleaned
    where private.standard_company_legal_name(full_name) or private.standard_company_legal_name(company)

  )
  select private.normalize_standard_company_name(canonical) as normalized,
    coalesce(min(canonical collate "C") filter (where not history), min(canonical collate "C")) as canonical,
    private.standard_company_merge_keywords('{}', array_agg(alias) filter (where alias is not null)) as aliases,
    count(*) as hits,
    case when bool_and(history) then 'admin_history' else 'shared' end as visibility_scope
  from names group by private.normalize_standard_company_name(canonical)
$$;

create or replace function public.seed_standard_company_registry_from_leases_v1(p_dry_run boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare summary jsonb;
begin
  if p_dry_run is not false then
    select jsonb_build_object('dryRun',true,'candidates',count(*),'newCandidates',count(*) filter (where r.id is null),'inserted',0)
    into summary
    from private.standard_company_seed_candidates(true) c
    left join public.standard_company_registry r on r.normalized_name=c.normalized;
    return summary;
  end if;
  with live as materialized (
    select * from private.standard_company_seed_candidates(false)
  ), candidates as materialized (
    select h.normalized, coalesce(l.canonical,h.canonical) canonical,
      coalesce(l.aliases,h.aliases) aliases, coalesce(l.hits,h.hits) hits,
      coalesce(l.visibility_scope,h.visibility_scope) visibility_scope
    from private.standard_company_seed_candidates(true) h
    left join live l using (normalized)
  ),
  eligible as materialized (
    select c.* from candidates c where not exists (
      select 1 from public.standard_company_registry r where r.normalized_name = c.normalized
    )
  ),
  inserted as (
    insert into public.standard_company_registry(canonical_name,normalized_name,aliases,source,hit_count,visibility_scope)
    select e.canonical,e.normalized,e.aliases,'historical_seed',e.hits,e.visibility_scope
    from eligible e
    on conflict (normalized_name) do nothing returning 1
  ), refreshed as (
    update public.standard_company_registry r
    set canonical_name=c.canonical, aliases=c.aliases, hit_count=c.hits, visibility_scope=c.visibility_scope
    from candidates c where r.normalized_name=c.normalized and r.source='historical_seed'
      and (r.canonical_name,r.aliases,r.hit_count,r.visibility_scope) is distinct from
        (c.canonical,c.aliases,c.hits,c.visibility_scope)
  ), retired as (
    update public.standard_company_registry r
    set visibility_scope='admin_history'
    where r.source='historical_seed' and r.visibility_scope='shared'
      and not exists(select from candidates c where c.normalized=r.normalized_name)
  )
  select jsonb_build_object('dryRun',false,
    'candidates',(select count(*) from candidates),'newCandidates',(select count(*) from eligible),
    'inserted',(select count(*) from inserted))
  into summary;
  return summary;
end $$;

create or replace function public.seed_standard_company_registry_from_leases_v1()
returns jsonb language sql security definer set search_path='' as $$
  select public.seed_standard_company_registry_from_leases_v1(false)
$$;

-- Ensure pg_trgm shared library is loaded in this session before setting its GUC on non-superuser PG17.
do $$ begin perform extensions.similarity('',''); end $$;

drop function if exists public.search_standard_company_registry_v1(text,integer);
create or replace function public.search_standard_company_registry_v1(
  p_query text,p_limit integer default 8,p_include_history boolean default false,p_actor uuid default null,p_session uuid default null
) returns table(canonical_name text)
language plpgsql stable security definer set search_path=pg_catalog,extensions
set pg_trgm.word_similarity_threshold='0.43' as $$
declare can_history boolean:=p_include_history is true
  and private.unified_allowed(private.unified_context(p_actor,p_session),'manage');
begin
  return query
  with query as (
    select private.normalize_standard_company_name(p_query) as term
    where private.standard_company_name_valid(private.clean_standard_company_name(p_query))
  ),
  patterns as (
    select term, array(select replace(left(term,i-1),'_','\_') || '_' || replace(substr(term,i+1),'_','\_') || '%'
        from generate_series(1,length(term)) i where length(term) between 3 and 8) as typo_prefixes
    from query
  ), lease_companies as (
    -- Read current deal names and ranking counts from the active projection. A
    -- voided deal or an alias corrected since the seed must stop appearing now.
    select * from private.standard_company_seed_candidates(can_history)
  ), verified as (
    select r.* from public.standard_company_registry r
    where r.source in ('manual_verified','aliyun_invoice') and r.visibility_scope='shared'
  ), searchable as (
    select coalesce(v.canonical_name,l.canonical) canonical_name,
      coalesce(v.normalized_name,l.normalized) normalized_name,
      private.standard_company_merge_keywords(coalesce(v.aliases,'{}'),coalesce(l.aliases,'{}')) aliases,
      coalesce(v.brand_keywords,'{}') brand_keywords,
      coalesce(v.hit_count,0)+coalesce(l.hits,0) hit_count
    from verified v full join lease_companies l on v.normalized_name=l.normalized
  )
  select r.canonical_name
  from patterns q
  join searchable r on
    (private.standard_company_search_document(r.normalized_name,r.aliases,r.brand_keywords) like '%'||replace(q.term,'_','\_')||'%'
      or (length(q.term)>=4 and q.term operator(extensions.<%) private.standard_company_search_document(r.normalized_name,r.aliases,r.brand_keywords))
      or (cardinality(q.typo_prefixes)>0 and exists (
        select 1 from unnest(array[r.normalized_name] || r.aliases || r.brand_keywords) key
        where private.normalize_standard_company_name(key) like any(q.typo_prefixes)
      )))
  cross join lateral (
    select max(case
      when key=q.term and n=1 then 6
      when key=q.term then 5
      when starts_with(key,q.term) and n=1 then 4
      when starts_with(key,q.term) then 3
      when strpos(key,q.term)>0 then 2
      when key like any(q.typo_prefixes) or (length(q.term)>=4 and extensions.word_similarity(q.term,key)>=0.43) then 1
      else 0 end) as rank,
      max(extensions.word_similarity(q.term,key)) as strength
    from unnest(array[r.normalized_name] || r.aliases || r.brand_keywords) with ordinality k(name,n)
    cross join lateral (select private.normalize_standard_company_name(name) as key) normal
  ) score
  where score.rank>0
  order by score.rank desc, case when score.rank=1 then score.strength else 0 end desc, r.hit_count desc, r.canonical_name
  limit least(greatest(coalesce(p_limit,8),1),12);
end $$;

-- Role and session come from a verified request. The server validates official
-- candidate signatures before passing official provenance to this service-only RPC.
create or replace function public.confirm_standard_company_registry_v1(
  p_actor uuid, p_session uuid, p_canonical_name text, p_tax_id text, p_alias text, p_brand_keyword text, p_source text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  access_context jsonb := private.unified_context(p_actor,p_session);
  name_clean text := private.clean_standard_company_name(p_canonical_name);
  name_key text := private.normalize_standard_company_name(p_canonical_name);
  alias_clean text := private.clean_standard_company_name(p_alias);
  brand_clean text := private.clean_standard_company_name(p_brand_keyword);
  saved public.standard_company_registry;
begin
  if not coalesce(private.unified_allowed(access_context,'business_write'),false)
     or (p_source='aliyun_invoice' and not coalesce(private.unified_allowed(access_context,'company_lookup'),false)) then
    raise exception 'COMPANY_REGISTRY_DENIED' using errcode='42501';
  end if;
  if not private.standard_company_name_valid(name_clean)
    or p_source is null or p_source not in ('manual_verified','aliyun_invoice')
    or (alias_clean is not null and not private.standard_company_name_valid(alias_clean))
    or (brand_clean is not null and not private.standard_company_name_valid(brand_clean)) then
    raise exception 'COMPANY_REGISTRY_INVALID' using errcode='22023';
  end if;
  if alias_clean is not null and private.normalize_standard_company_name(alias_clean)=name_key then
    alias_clean := null;
  end if;

  insert into public.standard_company_registry as registry
    (canonical_name,normalized_name,tax_id,aliases,brand_keywords,source,hit_count,last_verified_at,created_by)
  values (name_clean,name_key,p_tax_id,array_remove(array[alias_clean],null),array_remove(array[brand_clean],null),
    p_source,1,statement_timestamp(),p_actor)
  on conflict (normalized_name) do update set
    tax_id=case when excluded.source='aliyun_invoice' then coalesce(excluded.tax_id,registry.tax_id) else coalesce(registry.tax_id,excluded.tax_id) end,
    canonical_name=case when excluded.source='aliyun_invoice' or registry.source='historical_seed'
      then excluded.canonical_name else registry.canonical_name end,
    aliases=private.standard_company_merge_keywords(
      case when registry.source='historical_seed' then '{}' else registry.aliases end,excluded.aliases),
    brand_keywords=private.standard_company_merge_keywords(registry.brand_keywords,excluded.brand_keywords),
    source=case when registry.source='aliyun_invoice' then registry.source else excluded.source end,
    hit_count=case when registry.source='historical_seed' then 1 else registry.hit_count+1 end,
    visibility_scope='shared',
    last_verified_at=statement_timestamp(),updated_at=statement_timestamp()
  returning * into saved;

  insert into public.audit_logs(user_id,auth_session_id,action_type,request_source,module,target_table,target_id,target_name,details)
  values(p_actor::text,p_session,'COMPANY_REGISTRY_CONFIRM','server','lease','standard_company_registry',saved.id::text,
    '企业名称',jsonb_build_object('outcome','success','source',saved.source));
  return jsonb_build_object('canonicalName',saved.canonical_name);
end $$;

revoke all on function private.clean_standard_company_name(text),private.normalize_standard_company_name(text),
  private.standard_company_name_valid(text),private.standard_company_legal_name(text),
  private.standard_company_search_document(text,text[],text[]),private.standard_company_merge_keywords(text[],text[]),private.standard_company_seed_candidates(boolean),
  public.seed_standard_company_registry_from_leases_v1(),public.seed_standard_company_registry_from_leases_v1(boolean),
  public.search_standard_company_registry_v1(text,integer,boolean,uuid,uuid),
  public.confirm_standard_company_registry_v1(uuid,uuid,text,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.seed_standard_company_registry_from_leases_v1(),
  public.seed_standard_company_registry_from_leases_v1(boolean),
  public.search_standard_company_registry_v1(text,integer,boolean,uuid,uuid),
  public.confirm_standard_company_registry_v1(uuid,uuid,text,text,text,text,text) to service_role;

select public.seed_standard_company_registry_from_leases_v1();

commit;
