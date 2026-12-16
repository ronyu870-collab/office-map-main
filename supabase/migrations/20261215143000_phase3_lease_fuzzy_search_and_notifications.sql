begin;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
grant usage on schema extensions to authenticated;
set local search_path = pg_catalog, extensions, public;

-- Keep the original text, version numbers and timestamps completely untouched.
create or replace function private.normalize_lease_search_text(input text)
returns text language sql immutable parallel safe set search_path='' as $$
  select regexp_replace(
    regexp_replace(lower(coalesce(input,'')), '[[:space:]　()（）［］【】%_\\]|\[|\]', '', 'g'),
    '北京市?|股份有限公司|有限责任公司|有限公司|集团|科技|发展|有限|公司|co\.|ltd\.?', '', 'g')
$$;

create or replace function private.lease_search_document(c text,b text,m text,d text,r text)
returns text language sql immutable parallel safe set search_path='' as $$
  select private.normalize_lease_search_text(coalesce(c,'')||'|'||coalesce(b,'')||'|'||
    coalesce(m,'')||'|'||coalesce(d,'')||'|'||coalesce(r,''))
$$;

-- Unanchored one- and two-character Chinese queries have no full trigram.
create or replace function private.lease_short_keys(t text) returns text[]
language sql immutable parallel safe set search_path='' as $$
  select array(select distinct substr(t,i,n) from generate_series(1,length(t)) i
    cross join generate_series(1,2) n where i+n-1<=length(t))
$$;

create or replace function private.lease_building_names(n text,f jsonb) returns text[]
language sql immutable parallel safe set search_path='' as $$
  select array_remove(array[private.normalize_lease_search_text(n)] || array(
    select private.normalize_lease_search_text(v) from jsonb_array_elements_text(
      case when jsonb_typeof(f)='array' then f else '[]'::jsonb end) v), '')
$$;
revoke all on function private.normalize_lease_search_text(text),
  private.lease_search_document(text,text,text,text,text),private.lease_short_keys(text),
  private.lease_building_names(text,jsonb) from public,anon;
grant execute on function private.normalize_lease_search_text(text),
  private.lease_search_document(text,text,text,text,text),private.lease_short_keys(text),
  private.lease_building_names(text,jsonb) to authenticated,service_role;

create index if not exists buildings_lease_name_trgm on public.buildings using gin
  (private.normalize_lease_search_text(name) gin_trgm_ops);
create index if not exists buildings_lease_former_trgm on public.buildings using gin
  (private.normalize_lease_search_text(former_names::text) gin_trgm_ops);
create index if not exists buildings_lease_alias_keys on public.buildings using gin
  (private.lease_building_names(name,former_names));

do $$
declare rel text;
begin
  foreach rel in array array['lease_transactions','lease_transactions_history'] loop
    if to_regclass('public.'||rel) is null then continue; end if;
    execute format('create index if not exists %I on public.%I using gin
      (private.normalize_lease_search_text(company) gin_trgm_ops)',rel||'_company_trgm',rel);
    execute format('create index if not exists %I on public.%I using gin
      (private.normalize_lease_search_text(new_building) gin_trgm_ops)',rel||'_building_trgm',rel);
    execute format('create index if not exists %I on public.%I using gin
      (private.lease_search_document(company,new_building,sub_market,district,remarks) gin_trgm_ops)',rel||'_document_trgm',rel);
    execute format('create index if not exists %I on public.%I using gin
      (private.lease_short_keys(private.lease_search_document(company,new_building,sub_market,district,remarks)))',rel||'_short_keys',rel);
    -- Do not estimate common Chinese keys as a reason to rebuild every key array.
    -- The inverted list already contains exact matches, including frequent terms.
    execute format('alter index public.%I alter column 1 set statistics 0',rel||'_short_keys');
    execute format('create index if not exists %I on public.%I
      (private.normalize_lease_search_text(new_building),transaction_year,transaction_quarter,area_sqm)',rel||'_building_period',rel);
  end loop;
end $$;

-- Narrow views keep expression predicates below the UNION and lateral identity joins.
-- Expand the active view definition here so the owner can use GIN before the final
-- invoker-checked projection. These views do not expose inactive versions or raw history grants.
do $keys$
begin
  execute format('create or replace view private.lease_live_keys as
    select id,company,new_building,sub_market,district,remarks,submitter_id,transaction_year,transaction_quarter,id::text as sort_key from (%s) a
    where (select private.has_unified_permission(''business_read''))',
    rtrim(pg_get_viewdef('public.lease_transactions_active_v1'::regclass,true),'; '));
  if to_regclass('public.lease_transactions_history') is not null then
    create or replace view private.lease_history_keys as
      select id,company,new_building,sub_market,district,remarks,submitter_id,transaction_year,transaction_quarter,source_uid as sort_key from public.lease_transactions_history
      where (select private.has_unified_permission('business_read')) and (select private.is_admin());
    revoke all on private.lease_history_keys from public,anon,authenticated,service_role;
    grant select on private.lease_history_keys to authenticated;
  end if;
end $keys$;
revoke all on private.lease_live_keys from public,anon,authenticated,service_role;
grant select on private.lease_live_keys to authenticated;

-- The existing service-only read model already binds live rows to lease_transactions_active_v1.
-- Expose only its display columns, with source authorization inside the view as well as the RPC.
-- No grants on the history import, raw identity maps or service view.
-- Embed the installed projection so its invoker-only mapping tables need no browser grants.
do $view$
begin
  execute format($sql$create or replace view private.lease_search_rows_v1 with (security_barrier=true) as
  select source_record_id as id, read_id,record_source,building_id,building_match_scope,related_building_ids,
    company,industry,sub_industry,demand_type,new_building,sub_market,district,area_sqm,face_rent,effective_rent,
    lease_term_months,transaction_year,transaction_quarter,transaction_period,transaction_time_precision,
    remarks,agency_company,agency_person,quality_status,submitter_id
  from (%s) as projected
  where (select private.has_unified_permission('business_read'))
    and (record_source='live' or (record_source='history' and (select private.is_admin())))$sql$,
      rtrim(pg_get_viewdef('public.lease_transactions_read_v1'::regclass,true),'; '));
end $view$;
revoke all on private.lease_search_rows_v1 from public,anon,authenticated,service_role;
grant select on private.lease_search_rows_v1 to authenticated;

-- Ensure pg_trgm shared library is loaded in this session before setting its GUC on non-superuser PG17.
do $$ begin perform extensions.similarity('',''); end $$;

create or replace function public.search_lease_transactions_fuzzy_v1(
  p_query text,p_scope text default 'live',p_submitter_id uuid default null,p_limit integer default 50
) returns setof private.lease_search_rows_v1
language plpgsql stable security invoker set search_path=pg_catalog,extensions,public
set pg_trgm.similarity_threshold='0.38' as $$
declare
  branch text; ids uuid[]; live_ids uuid[]; history_ids uuid[]; term text; names text[]; conditions text:=''; clause text; patterns text[];
  doc constant text:='private.lease_search_document(company,new_building,sub_market,district,remarks)';
begin
  if p_scope is null or p_scope not in ('live','history','all') or not private.has_unified_permission('business_read')
    or (p_scope<>'live' and not private.is_admin()) then
    raise exception 'LEASE_READ_DENIED' using errcode='42501';
  end if;
  if length(p_query)>400 or cardinality(regexp_split_to_array(btrim(p_query),'[[:space:]　]+'))>32 then raise exception 'INVALID_QUERY' using errcode='22023'; end if;
  -- Replan for the actual text and scope. All user values are quoted literals, never SQL.
  for term in select distinct private.normalize_lease_search_text(w)
    from regexp_split_to_table(p_query,'[[:space:]　]+') w
  loop
    if term='' then continue; end if;
    select array_agg(distinct a) into names from public.buildings b
      cross join lateral unnest(private.lease_building_names(b.name,b.former_names)) a
      where private.normalize_lease_search_text(b.name) like '%'||term||'%'
         or private.normalize_lease_search_text(b.former_names::text) like '%'||term||'%';
    if length(term)<3 then
      clause:=format('private.lease_short_keys(%s) @> array[%L]',doc,term);
    else
      clause:=format('(%s like %L or private.normalize_lease_search_text(company) %% %L
        or private.normalize_lease_search_text(new_building) %% %L)',doc,'%'||term||'%',term,term);
      -- A single substitution in a short Chinese name can destroy most trigrams.
      if length(term) between 3 and 7 then
        select array_agg(overlay(term placing '_' from i for 1)) into patterns from generate_series(1,length(term)) i;
        clause:=clause||format(' or (private.lease_short_keys(%s) && %L::text[] and
          (private.normalize_lease_search_text(company) like any(%L::text[]) or
           private.normalize_lease_search_text(new_building) like any(%L::text[])))',
          doc,array[left(term,least(2,length(term)/2)),right(term,least(2,length(term)/2))],patterns,patterns);
      end if;
    end if;
    if names is not null then
      clause:=clause||format(' or private.normalize_lease_search_text(new_building)=any(%L::text[])',names);
    end if;
    conditions:=conditions||' and ('||clause||')';
  end loop;
  if conditions='' then return; end if;
  foreach branch in array array['live','history'] loop
    if p_scope not in ('all',branch) or to_regclass('private.lease_'||branch||'_keys') is null then continue; end if;
    execute 'select array_agg(id) from (select id from private.lease_'||branch||'_keys
      where ($1 is null or submitter_id::text=$1::text)'||conditions||
      ' order by transaction_year desc,transaction_quarter desc,sort_key limit $2) hits'
      into ids using p_submitter_id,greatest(0,p_limit);
    if branch='live' then live_ids:=ids; else history_ids:=ids; end if;
  end loop;
  -- Bind candidate IDs, even for an unbounded count/export request. A UUID may
  -- legitimately occur in both sources, so never join on the UUID alone.
  return query execute 'select * from private.lease_search_rows_v1
    where (record_source=''live'' and id=any($1)) or (record_source=''history'' and id=any($2))
    order by transaction_year desc,transaction_quarter desc,read_id limit $3'
    using live_ids,history_ids,greatest(0,p_limit);
end $$;

create or replace function public.check_lease_fuzzy_duplicates_v1(
  p_company text,p_building text,p_year int,p_quarter text,p_area numeric,p_exclude_family_id uuid default null
) returns table(id uuid, family_id uuid,company text,new_building text,area_sqm numeric,
  transaction_year integer,transaction_quarter text,submitter_name text,created_at timestamptz,reasons text[])
language plpgsql stable security invoker set search_path=pg_catalog,extensions,public as $$
declare
  core text:=private.normalize_lease_search_text(p_company);
  building text:=private.normalize_lease_search_text(p_building);
  period int; aliases text[];
begin
  if not private.has_unified_permission('business_read') then raise exception 'LEASE_READ_DENIED' using errcode='42501'; end if;
  if core='' or building='' or p_quarter !~ '^Q[1-4]$' or p_area<=0 or p_year not between 1 and 9999 then return; end if;
  period:=p_year*4+right(p_quarter,1)::int;
  select array[building]||array_agg(distinct a) into aliases from public.buildings b
    cross join lateral unnest(private.lease_building_names(b.name,b.former_names)) a
    where private.lease_building_names(b.name,b.former_names) @> array[building];
  return query
    with nearby as materialized (
      select k.id,k.transaction_year*4+substring(k.transaction_quarter from '^Q([1-4])$')::int as q
      from private.lease_live_keys k
      where private.normalize_lease_search_text(k.new_building)=any(aliases)
        and k.transaction_year between p_year-1 and p_year+1
    ), candidates as materialized (
      select t.id,t.family_id,t.company,t.new_building,t.area_sqm,t.transaction_year,t.transaction_quarter,
        t.submitter_name,t.created_at,private.normalize_lease_search_text(t.company) as k,n.q
      from nearby n join public.lease_transactions_active_v1 t on t.id=n.id
      where abs(n.q-period)<=1 and t.area_sqm between p_area*0.45 and p_area*2.2
        and t.family_id is distinct from p_exclude_family_id
    ), scored as (
      select c.*, (least(length(core),length(c.k))>=2 and
        (strpos(c.k,core)>0 or strpos(core,c.k)>0 or left(c.k,2)=left(core,2))) as overlap,
        similarity(c.k,core) as score
      from candidates c where c.k<>''
    )
    select s.id,s.family_id,s.company::text,s.new_building::text,s.area_sqm::numeric,s.transaction_year,
      s.transaction_quarter::text,s.submitter_name::text,s.created_at,
      array['同楼宇（含曾用名）',case when s.q=period then '同一季度' else '相邻季度' end,
        case when s.overlap then '企业核心词重合' else '企业名称相似' end,'面积接近']
    from scored s where s.overlap or s.score>=0.38
    order by abs(s.q-period),s.score desc,abs(s.area_sqm-p_area),s.id;
end $$;

revoke all on function public.search_lease_transactions_fuzzy_v1(text,text,uuid,integer),
  public.check_lease_fuzzy_duplicates_v1(text,text,integer,text,numeric,uuid) from public,anon,service_role;
grant execute on function public.search_lease_transactions_fuzzy_v1(text,text,uuid,integer),
  public.check_lease_fuzzy_duplicates_v1(text,text,integer,text,numeric,uuid) to authenticated;

create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check(category in ('quarter_open','admin_override','lease_transfer_mention','admin_feedback','tour_request')),
  title text not null,summary text,target_href text not null,dedupe_key text,
  is_read boolean not null default false,read_at timestamptz,created_at timestamptz not null default now(),
  check (is_read=(read_at is not null))
);
alter table public.user_notifications add column if not exists source_scope text not null default 'shared'
  check (source_scope in ('shared','admin_history'));

create index if not exists user_notifications_inbox on public.user_notifications(user_id,is_read,created_at desc);
create unique index if not exists user_notifications_dedupe on public.user_notifications(user_id,dedupe_key);
alter table public.user_notifications enable row level security;
revoke all on public.user_notifications from public,anon,authenticated,service_role;
grant select,update(is_read,read_at) on public.user_notifications to authenticated;
drop policy if exists personal_inbox on public.user_notifications;
create policy personal_inbox on public.user_notifications for all to authenticated using (
  user_id=(select auth.uid()) and (select private.has_unified_permission('business_read'))
  and (category<>'lease_expiry_assignment' or (select private.has_unified_permission('lease_expiry')))
  and ((category<>'admin_feedback' and source_scope='shared') or (select private.has_unified_permission('manage')))
) with check(user_id=(select auth.uid()) and is_read and read_at is not null);

-- Trusted producers only. Do not copy appointment contacts, message text or feedback attachments.
create or replace function public.enqueue_user_notification_v1(p_user_id uuid,p_category text,p_title text,
  p_summary text,p_target_href text,p_dedupe_key text) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  if p_target_href !~ '^/[^/\\]' or p_target_href ~ '[[:cntrl:]]' or nullif(btrim(p_dedupe_key),'') is null
    then raise exception 'INVALID_NOTIFICATION' using errcode='22023'; end if;
  insert into public.user_notifications(user_id,category,title,summary,target_href,dedupe_key)
    select r.user_id,p_category,p_title,p_summary,p_target_href,p_dedupe_key
    from public.user_roles r join auth.users u on u.id=r.user_id
    where r.user_id=p_user_id and not r.is_offboarded and r.role in ('viewer','editor','admin')
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
      and (p_category<>'admin_feedback' or r.role='admin')
    on conflict(user_id,dedupe_key) do nothing returning id into result;
  return result;
end $$;
revoke all on function public.enqueue_user_notification_v1(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.enqueue_user_notification_v1(uuid,text,text,text,text,text) to service_role;

create or replace function private.notify_business_event_v1() returns trigger
language plpgsql security definer set search_path='' as $$
declare recipient uuid; label text; event_key text;
begin
  if tg_table_name='lease_transactions' then
    select user_id into recipient from public.user_roles where user_id::text=new.submitter_id;
    if recipient is null then return new; end if;
    label:=concat_ws(' · ',new.company,new.new_building);
    if tg_op='UPDATE' and old.submitter_id is distinct from new.submitter_id then
      perform public.enqueue_user_notification_v1(recipient,'lease_transfer_mention','有成交转交给你',label,
        '/lease-submission','transfer:'||new.id||':'||new.updated_at);
    elsif tg_op='INSERT' and new.supersedes_id is not null and new.modified_by<>recipient
      and exists(select from public.user_roles where user_id=new.modified_by and role='admin') then
      perform public.enqueue_user_notification_v1(recipient,'admin_override','管理员修改了你的成交',label,
        '/lease-submission','revision:'||new.id);
    elsif tg_op='UPDATE' and old.record_status='active' and new.record_status='voided' and new.voided_by<>recipient then
      perform public.enqueue_user_notification_v1(recipient,'admin_override','管理员作废了你的成交',
        concat_ws(' · ',label,new.void_reason),'/lease-submission','void:'||new.id||':'||new.voided_at);
    end if;
  elsif tg_table_name in ('quarterly_submissions','future_supply_submissions') then
    if new.submission_source='admin_override' and new.owner_user_id<>new.actual_operator_id then
      if tg_table_name='quarterly_submissions' then
        select name into label from public.buildings where id=new.building_id;
      else
        select name into label from public.future_supplies where id=new.future_supply_id;
      end if;
      perform public.enqueue_user_notification_v1(new.owner_user_id,'admin_override','管理员更新了你的季度填报',
        concat(new.record_year,' Q',new.record_quarter,' · ',label),'/update',tg_table_name||':'||new.id);
    end if;
  elsif tg_table_name='message_notifications' then
    event_key:='mention:'||new.message_id;
    if tg_op='INSERT' then
      perform public.enqueue_user_notification_v1(new.recipient_user_id,'lease_transfer_mention','有人在首页动态中提到了你',
        null,'/?message='||new.message_id,event_key);
    elsif new.read_at is not null then
      update public.user_notifications set is_read=true,read_at=new.read_at
        where user_id=new.recipient_user_id and dedupe_key=event_key and not is_read;
    end if;
  elsif tg_table_name='admin_issues' then
    if new.source='user_feedback' then
      perform public.enqueue_user_notification_v1(r.user_id,'admin_feedback','收到新的用户反馈',left(new.title,160),
        '/admin?section=operations&tab=feedback','feedback:'||new.id) from public.user_roles r where r.role='admin';
    end if;
  elsif tg_table_name='pitch_v2_share_tour_requests' then
    if new.assigned_to is not null then
      perform public.enqueue_user_notification_v1(new.assigned_to,'tour_request','收到客户看房预约',null,
        '/intelligence/pitch','tour:'||new.id);
    end if;
  elsif tg_table_name='pitch_workspace_v2_tour_requests' then
    select owner_id into recipient from private.pitch_workspace_v2_shares where id=new.share_id;
    perform public.enqueue_user_notification_v1(recipient,'tour_request','收到客户看房预约',
      array_to_string(new.buildings,'、'),'/intelligence/pitch','tour:'||new.share_id||':'||new.request_id);
  end if;
  return new;
end $$;
revoke all on function private.notify_business_event_v1() from public,anon,authenticated,service_role;
create or replace trigger notify_lease after insert or update of submitter_id,record_status on public.lease_transactions
  for each row execute function private.notify_business_event_v1();
create or replace trigger notify_quarterly after insert on public.quarterly_submissions
  for each row execute function private.notify_business_event_v1();
create or replace trigger notify_future after insert on public.future_supply_submissions
  for each row execute function private.notify_business_event_v1();
create or replace trigger notify_mention after insert or update of read_at on public.message_notifications
  for each row execute function private.notify_business_event_v1();
create or replace trigger notify_feedback after insert on public.admin_issues
  for each row execute function private.notify_business_event_v1();
create or replace trigger notify_tour after insert or update of assigned_to on public.pitch_v2_share_tour_requests
  for each row execute function private.notify_business_event_v1();
do $$ begin
  if to_regclass('private.pitch_workspace_v2_tour_requests') is not null then
    create or replace trigger notify_tour after insert on private.pitch_workspace_v2_tour_requests
      for each row execute function private.notify_business_event_v1();
  end if;
end $$;

-- Materialize one changing summary per user/period. A refresh must never resurrect a read badge.
create or replace function private.refresh_quarter_notification_v1() returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); y int; q int; pending int:=0; k text;
begin
  if private.has_unified_permission('business_write') then
    select max(value::int) filter(where key='current_submission_year'),
      max(value::int) filter(where key='current_submission_quarter') into y,q
      from public.app_settings where key in ('current_submission_year','current_submission_quarter')
        and value ~ '^[0-9]{1,4}$';
    if y is not null and q between 1 and 4 and private.is_current_submission_period(y,q) then
      select count(*) into pending from (
        select distinct a.building_id from public.building_assignments a join public.buildings b on b.id=a.building_id
          where a.user_id=actor::text and b.is_active and b.tracking_scope='tracked' and b.project_type='stock'
            and not exists(select from public.quarterly_submissions s where s.building_id=a.building_id
              and s.record_year=y and s.record_quarter=q)
        union all
        select distinct a.future_supply_id from public.future_supply_assignments a
          join public.future_supplies f on f.id=a.future_supply_id
          where a.user_id=actor and a.record_year=y and a.record_quarter=q and f.is_entered_market is not true
            and not exists(select from public.future_supply_submissions s where s.future_supply_id=a.future_supply_id
              and s.record_year=y and s.record_quarter=q)
      ) remaining;
      k:='quarter:'||y||':'||q;
    end if;
  end if;
  update public.user_notifications set is_read=true,read_at=now()
    where user_id=actor and category='quarter_open' and not is_read and (pending=0 or dedupe_key is distinct from k);
  if pending=0 and k is not null then
    update public.user_notifications set summary='本季度已无待交楼宇'
      where user_id=actor and dedupe_key=k and summary is distinct from '本季度已无待交楼宇';
  end if;
  if pending>0 then
    insert into public.user_notifications(user_id,category,title,summary,target_href,dedupe_key)
      values(actor,'quarter_open',concat(y,' Q',q,' 季度填报已开放'),concat('名下还有 ',pending,' 栋楼宇待提交'),'/update',k)
      on conflict(user_id,dedupe_key) do update set summary=excluded.summary
        where user_notifications.summary is distinct from excluded.summary;
  end if;
end $$;
revoke all on function private.refresh_quarter_notification_v1() from public,anon,authenticated,service_role;

create or replace function public.user_inbox_v1(p_id uuid default null,p_all boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  admin boolean:=private.has_unified_permission('manage');
  can_read_expiry boolean:=private.has_unified_permission('lease_expiry');
  changed int:=0;
begin
  if actor is null or not private.has_unified_permission('business_read') or
    coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}') ? 'x-colliers-impersonate-user'
    then raise exception 'INBOX_DENIED' using errcode='42501'; end if;
  if p_all and p_id is not null then raise exception 'INVALID_INBOX_ACTION' using errcode='22023'; end if;
  perform private.refresh_quarter_notification_v1();
  if p_id is not null and not exists(select from public.user_notifications
    where user_id=actor and id=p_id and (admin or (category<>'admin_feedback' and source_scope='shared'))
      and (category<>'lease_expiry_assignment' or can_read_expiry)) then
    raise exception 'NOTIFICATION_NOT_FOUND' using errcode='P0002';
  end if;
  if p_all or p_id is not null then
    with marked as (
      update public.user_notifications set is_read=true,read_at=now()
        where user_id=actor and not is_read and (admin or (category<>'admin_feedback' and source_scope='shared'))
          and (category<>'lease_expiry_assignment' or can_read_expiry) and (p_all or id=p_id)
        returning dedupe_key
    ), mentions as (
      update public.message_notifications m set read_at=now() from marked
        where m.recipient_user_id=actor and m.read_at is null and marked.dedupe_key='mention:'||m.message_id
    ) select count(*) into changed from marked;
    if changed>0 then
      insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
        values(actor::text,'NOTIFICATIONS_READ','notifications','server_rpc','user_notifications',p_id::text,
          jsonb_build_object('all',p_all,'count',changed));
    end if;
  end if;
  return jsonb_build_object('unreadCount',(select count(*) from public.user_notifications
      where user_id=actor and not is_read and (admin or (category<>'admin_feedback' and source_scope='shared'))
      and (category<>'lease_expiry_assignment' or can_read_expiry)),
    'notifications',coalesce((select jsonb_agg(to_jsonb(n) order by n.is_read,n.created_at desc,n.id)
      from (select id,category,title,summary,target_href,is_read,read_at,created_at from public.user_notifications
        where user_id=actor and (admin or (category<>'admin_feedback' and source_scope='shared'))
          and (category<>'lease_expiry_assignment' or can_read_expiry)
        order by is_read,created_at desc,id limit 30) n),'[]'::jsonb));
end $$;
revoke all on function public.user_inbox_v1(uuid,boolean) from public,anon,service_role;
grant execute on function public.user_inbox_v1(uuid,boolean) to authenticated;
commit;
