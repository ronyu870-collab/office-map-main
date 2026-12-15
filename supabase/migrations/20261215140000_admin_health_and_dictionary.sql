begin;

drop function if exists public.verify_backup_password(text);

-- Include owner and revision in the receipt, so a newly changed assignment or
-- autosaved draft cannot silently join a cleanup that was already reviewed.
create or replace function private.inactive_building_items_v1()
returns jsonb language sql stable security definer set search_path = '' as $$
  with items as (
    select b.id, b.name, a.id::text as item, 'assignment' as kind, a.user_id, null::bigint as revision
      from public.buildings b join public.building_assignments a on a.building_id=b.id where b.is_active is false
    union all
    select b.id, b.name, d.id::text, 'draft', d.user_id::text, d.revision
      from public.update_drafts d
      cross join lateral jsonb_object_keys(case when jsonb_typeof(d.draft_data)='object' then d.draft_data else '{}'::jsonb end) k(key)
      join public.buildings b on b.id::text=k.key and b.is_active is false
  )
  select coalesce(jsonb_agg(to_jsonb(items) order by id, kind, item),'[]') from items
$$;
revoke all on function private.inactive_building_items_v1() from public,anon,authenticated,service_role;

create or replace function public.admin_health_v1(p_confirm text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  items jsonb; scope jsonb; affected text[]; snapshot text; gaps jsonb; dormant integer;
begin
  perform private.require_assignment_admin_v1();
  if p_confirm is not null then
    lock table public.buildings, public.building_assignments, public.update_drafts in share row exclusive mode nowait;
  end if;
  items := private.inactive_building_items_v1();
  snapshot := md5(items::text);
  select coalesce(jsonb_agg(to_jsonb(s) order by s.name,s.id),'[]'), array_agg(s.id) into scope, affected
  from (
    select item->>'id' as id, item->>'name' as name,
      count(*) filter (where item->>'kind'='assignment') as assignments,
      count(*) filter (where item->>'kind'='draft') as drafts
    from jsonb_array_elements(items) item group by 1,2
  ) s;
  if p_confirm is not null then
    if p_confirm <> snapshot or affected is null then raise exception 'SCOPE_CHANGED' using errcode='40001'; end if;
    delete from public.building_assignments where building_id::text=any(affected);
    update public.update_drafts d set
      draft_data=jsonb_set(d.draft_data - affected,'{__quarterly_meta__,revision}',to_jsonb(d.revision+1)),
      revision=d.revision+1, updated_at=clock_timestamp()
      where jsonb_typeof(d.draft_data)='object' and d.draft_data ?| affected;
    insert into public.audit_logs(user_id,action_type,request_source,module,target_table,details)
      values(auth.uid()::text,'ADMIN_DATA_OPERATION','server','admin','buildings',
        jsonb_build_object('operation','clear_inactive_assignments_and_drafts','scope',scope,'items',items));
    return jsonb_build_object('cleared',jsonb_array_length(items));
  end if;
  select count(*) into dormant from public.user_roles r join auth.users u on u.id=r.user_id
    where not r.is_offboarded and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and coalesce(u.last_sign_in_at,u.created_at,r.created_at) < now() - interval '180 days';
  with projects as (
    select b.id,b.name,
      (coalesce(abs(b.location_lng),0) not between 0.000001 and 180 or coalesce(abs(b.location_lat),0) not between 0.000001 and 90) as coordinates,
      (coalesce(b.leasable_area,0)<=0 or coalesce(m.total_area,0)<=0) as area,
      not exists(select from public.building_assignments a join public.user_roles r on r.user_id::text=a.user_id
        join auth.users u on u.id=r.user_id where a.building_id=b.id and r.role in ('admin','editor')
        and not r.is_offboarded and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())) as unassigned
    from public.buildings b left join lateral (
      select total_area from public.building_metrics where building_id=b.id and is_draft is not true
        order by record_year desc,record_quarter desc,id desc limit 1
    ) m on true
    where b.is_active and b.project_type='stock' and b.tracking_scope='tracked'
  )
  select jsonb_build_object(
    'coordinates',coalesce(jsonb_agg(to_jsonb(p) order by name) filter(where coordinates),'[]'),
    'area',coalesce(jsonb_agg(to_jsonb(p) order by name) filter(where area),'[]'),
    'unassigned',count(*) filter(where unassigned),'dormant',dormant,
    'inactive',scope,'snapshot',snapshot
  ) into gaps from projects p;
  return gaps;
end $$;
revoke all on function public.admin_health_v1(text) from public,anon,service_role;
grant execute on function public.admin_health_v1(text) to authenticated;

-- The caller sees only the dictionary fields used by the lease form.
create or replace function private.industry_snapshot_v1() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by sort_order,industry_level1,sub_industry,id),'[]')
  from (select id,industry_level1,sub_industry,aliases,sort_order,is_active from public.industry_classification) x
$$;
revoke all on function private.industry_snapshot_v1() from public,anon,authenticated,service_role;

create or replace function public.admin_industry_v1(p_rows jsonb default null,p_config jsonb default null,p_expected text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  previous jsonb; current_config jsonb; saved jsonb; entry jsonb;
begin
  perform private.require_assignment_admin_v1();
  if p_rows is not null then
    lock table public.industry_classification in share row exclusive mode nowait;
    perform 1 from public.site_system_config where key='industry_dictionary' for update;
  end if;
  previous:=private.industry_snapshot_v1();
  select value into current_config from public.site_system_config where key='industry_dictionary';
  if p_rows is not null then
    if p_expected is distinct from md5(previous::text || current_config::text) then
      raise exception 'DICTIONARY_CHANGED' using errcode='40001'; end if;
    if p_config->>'use_table' is distinct from 'industry_classification' or jsonb_typeof(p_rows)<>'array'
      or exists(select from jsonb_array_elements(previous) oldrow where not exists
        (select from jsonb_array_elements(p_rows) proposed where proposed->>'id'=oldrow->>'id'))
      then raise exception 'INVALID_DICTIONARY'; end if;
    for entry in select * from jsonb_array_elements(p_rows) loop
      insert into public.industry_classification(id,industry_level1,sub_industry,aliases,sort_order,is_active)
      values((entry->>'id')::uuid,entry->>'industry_level1',entry->>'sub_industry',
        array(select jsonb_array_elements_text(entry->'aliases')),(entry->>'sort_order')::integer,(entry->>'is_active')::boolean)
      on conflict(id) do update set industry_level1=excluded.industry_level1,sub_industry=excluded.sub_industry,
        aliases=excluded.aliases,sort_order=excluded.sort_order,is_active=excluded.is_active;
    end loop;
    -- Even row-only changes must invalidate the cached transaction form dictionary.
    p_config:=p_config || jsonb_build_object('revision',gen_random_uuid());
    update public.site_system_config set value=p_config where key='industry_dictionary';
    if not found then raise exception 'DICTIONARY_UNAVAILABLE'; end if;
    current_config:=p_config;
    saved:=private.industry_snapshot_v1();
    insert into public.audit_logs(user_id,action_type,request_source,module,target_table,old_values,new_values,details)
      values(auth.uid()::text,'SYSTEM_CONFIG_UPDATE','server','system-config','industry_classification',
        jsonb_build_object('rows',previous),jsonb_build_object('rows',saved),jsonb_build_object('operation','save_industry_dictionary'));
  else saved:=previous; end if;
  return jsonb_build_object('rows',saved,'config',current_config,'snapshot',md5(saved::text || current_config::text));
end $$;
revoke all on function public.admin_industry_v1(jsonb,jsonb,text) from public,anon,service_role;
grant execute on function public.admin_industry_v1(jsonb,jsonb,text) to authenticated;

-- Service only. Restrict discovery to the explicit business backup list,
-- never include auth, private keys, or infrastructure schemas.
create or replace function public.admin_backup_catalog_v1(p_tables text[])
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(c.relname order by c.relname),'[]') from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') and c.relname=any(p_tables)
$$;
create or replace function public.admin_backup_page_v1(p_table text,p_offset bigint,p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ordering text; result jsonb;
begin
  if p_limit not between 1 and 500 or p_offset<0 or p_limit is null or p_offset is null then
    raise exception 'INVALID_PAGE'; end if;
  select string_agg(format('%I',a.attname),',' order by k.ordinality) into ordering
  from pg_catalog.pg_index i
    cross join lateral unnest(i.indkey) with ordinality k(num,ordinality)
    join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.num
  where i.indrelid=to_regclass(format('public.%I',p_table)) and i.indisprimary;
  if ordering is null then raise exception 'MISSING_STABLE_ORDER'; end if;
  execute format('select jsonb_build_object(''total'', (select count(*) from public.%1$I),
      ''rows'', coalesce(jsonb_agg(row_to_json(t)::text),''[]'')) from
      (select * from public.%1$I order by %2$s limit $1 offset $2) t',p_table,ordering)
    into result using p_limit,p_offset;
  return result;
end $$;
revoke all on function public.admin_backup_catalog_v1(text[]),public.admin_backup_page_v1(text,bigint,integer) from public,anon,authenticated;
grant execute on function public.admin_backup_catalog_v1(text[]),public.admin_backup_page_v1(text,bigint,integer) to service_role;

commit;
