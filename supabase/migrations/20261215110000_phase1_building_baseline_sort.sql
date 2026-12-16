begin;

-- The quarterly inventory is active tracked stock. A future project joins on conversion.
create or replace function private.baseline_grade_v1(g text)
returns text language sql immutable set search_path = '' as $$
  select case upper(btrim(g)) when 'P' then 'A' when 'A' then 'A'
    when 'B' then 'B' when 'BP' then 'BP' end
$$;
revoke all on function private.baseline_grade_v1(text) from public, anon, authenticated;

create or replace view private.building_baseline_v1 as
  select b.id, private.baseline_grade_v1(b.grade) grade_group, coalesce(btrim(b.submarket),'') submarket,
    b.sort_order, coalesce(to_jsonb(b)->>'name_cn', b.name) name_cn
  from public.buildings b
  where b.is_active and b.tracking_scope='tracked' and b.project_type='stock'
    and private.baseline_grade_v1(b.grade) is not null;
revoke all on private.building_baseline_v1 from public, anon, authenticated;

-- Serialize membership changes before taking row locks, including concurrent first inserts.
create or replace function private.lock_baseline_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(71415,1);
  return null;
end $$;
create or replace trigger lock_baseline before insert or delete or update of grade,submarket,
  project_type,is_active,tracking_scope,sort_order on public.buildings
  for each statement execute function private.lock_baseline_v1();

create or replace function private.append_baseline_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  g text := private.baseline_grade_v1(new.grade);
  market text := coalesce(btrim(new.submarket),'');
begin
  if current_setting('colliers.baseline_reorder',true)='on' or g is null or
     (new.is_active and new.tracking_scope='tracked' and new.project_type='stock') is not true then
    return new;
  end if;
  if tg_op='UPDATE' and old.is_active and old.tracking_scope='tracked' and old.project_type='stock'
      and old.grade is not distinct from new.grade and coalesce(btrim(old.submarket),'')=market then
    if new.sort_order is distinct from old.sort_order then
      raise exception 'USE_BUILDING_SORT_RPC' using errcode='42501';
    end if;
    return new;
  end if;
  select coalesce(max(sort_order),0)+1 into new.sort_order
    from private.building_baseline_v1 where grade_group=g and submarket=market and id<>new.id;
  return new;
end $$;
create or replace trigger append_baseline before insert or update on public.buildings
  for each row execute function private.append_baseline_v1();

-- Recompact the old groups after a bulk move, deactivation or deletion.
create or replace function private.compact_baseline_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
declare previous text := current_setting('colliers.baseline_reorder',true);
begin
  if previous='on' then return null; end if;
  perform set_config('colliers.baseline_reorder','on',true);
  with departed as (
    select distinct private.baseline_grade_v1(o.grade) as grade_group,coalesce(btrim(o.submarket),'') as submarket
    from old_buildings o
    where o.is_active and o.tracking_scope='tracked' and o.project_type='stock'
      and not exists (select from public.buildings b where b.id=o.id
        and b.is_active and b.project_type='stock' and b.tracking_scope='tracked'
        and b.grade is not distinct from o.grade and coalesce(btrim(b.submarket),'')=coalesce(btrim(o.submarket),''))
  ), ranked as (
    select b.id,row_number() over(partition by grade_group,submarket order by sort_order nulls last,name_cn,id) as pos
    from private.building_baseline_v1 b join departed using(grade_group,submarket)
  )
  update public.buildings b set sort_order=r.pos from ranked r where r.id=b.id and b.sort_order is distinct from r.pos;
  perform set_config('colliers.baseline_reorder',coalesce(previous,''),true);
  return null;
end $$;
create or replace trigger compact_baseline_update after update on public.buildings
  referencing old table as old_buildings for each statement execute function private.compact_baseline_v1();
create or replace trigger compact_baseline_delete after delete on public.buildings
  referencing old table as old_buildings for each statement execute function private.compact_baseline_v1();
revoke all on function private.lock_baseline_v1(),private.append_baseline_v1(),private.compact_baseline_v1()
  from public,anon,authenticated;

set local colliers.baseline_reorder='on';
with ranked as (
  select id,row_number() over(partition by grade_group,submarket order by sort_order nulls last,name_cn asc,id asc) pos
  from private.building_baseline_v1
)
update public.buildings b set sort_order=r.pos from ranked r where r.id=b.id and b.sort_order is distinct from r.pos;
set local colliers.baseline_reorder='off';

create table if not exists private.building_sort_receipts_v1(
  actor uuid not null, request_id text not null, payload jsonb not null, result jsonb not null,
  created_at timestamptz not null default now(), primary key(actor,request_id)
);
revoke all on private.building_sort_receipts_v1 from public,anon,authenticated;

create or replace function private.write_building_sort_v1(groups_json jsonb, importing boolean, request_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  payload jsonb := jsonb_build_object('groups',groups_json,'import',importing);
  receipt private.building_sort_receipts_v1%rowtype;
  previous text := current_setting('colliers.baseline_reorder',true);
  item jsonb; g text; market text; ids uuid[]; existing uuid[]; ordered uuid[];
  seen jsonb := '[]'; result jsonb; changes jsonb := '[]';
begin
  perform private.require_assignment_admin_v1();
  if jsonb_typeof(groups_json) is distinct from 'array' or jsonb_array_length(groups_json) not between 1 and 1000
    or (request_key is not null and length(btrim(request_key)) not between 1 and 128) then
    raise exception 'INVALID_SORT_REQUEST' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(71415,1);
  if request_key is not null then
    select * into receipt from private.building_sort_receipts_v1 where actor=auth.uid() and request_id=request_key;
    if found then
      if receipt.payload<>payload then raise exception 'REQUEST_PAYLOAD_MISMATCH' using errcode='22023'; end if;
      return receipt.result;
    end if;
  end if;
  perform set_config('colliers.baseline_reorder','on',true);
  for item in select value from jsonb_array_elements(groups_json) loop
    g:=item->>'grade_group';
    market:=btrim(item->>'submarket');
    if g is null or g not in ('A','B','BP') or market is null
      or jsonb_typeof(item->'ordered_building_ids') is distinct from 'array'
      or seen @> jsonb_build_array(jsonb_build_array(g,market)) then
      raise exception 'INVALID_SORT_GROUP' using errcode='22023';
    end if;
    seen:=seen||jsonb_build_array(jsonb_build_array(g,market));
    ids:=array(select value::uuid from jsonb_array_elements_text(item->'ordered_building_ids') with ordinality t(value,pos) order by pos);
    if cardinality(ids)=0 or cardinality(ids)<>(select count(distinct id) from unnest(ids) t(id)) then
      raise exception 'INVALID_SORT_IDS' using errcode='22023';
    end if;
    perform id from private.building_baseline_v1 where grade_group=g and submarket=market order by id for update;
    existing:=array(select id from private.building_baseline_v1 where grade_group=g and submarket=market
      order by sort_order nulls last,name_cn,id);
    -- Imports may specify a partial target, but must match the full preview order.
    if item->'expected_ordered_ids' is distinct from to_jsonb(existing) then
      raise exception 'SORT_ORDER_CHANGED' using errcode='40001';
    end if;
    if not ids <@ existing or (not importing and cardinality(ids)<>cardinality(existing)) then
      raise exception 'SORT_GROUP_CHANGED' using errcode='40001';
    end if;
    ordered:=ids||array(select id from unnest(existing) with ordinality t(id,pos) where not id=any(ids) order by pos);
    update public.buildings b set sort_order=t.pos from unnest(ordered) with ordinality t(id,pos)
      where b.id=t.id and b.sort_order is distinct from t.pos;
    changes:=changes||jsonb_build_array(jsonb_build_object('grade_group',g,'submarket',market,'before',existing,'after',ordered));
  end loop;
  perform set_config('colliers.baseline_reorder',coalesce(previous,''),true);
  result:=jsonb_build_object('requestId',request_key,'count',jsonb_array_length(changes));
  insert into public.audit_logs(user_id,action_type,module,request_source,target_table,target_id,details)
    values(auth.uid()::text,case when importing then 'BUILDING_SORT_IMPORT' else 'BUILDING_SORT_REORDER' end,
      'admin','server','buildings',coalesce(request_key,gen_random_uuid()::text),
      jsonb_build_object('request_id',request_key,'groups',changes));
  if request_key is not null then
    insert into private.building_sort_receipts_v1(actor,request_id,payload,result) values(auth.uid(),request_key,payload,result);
  end if;
  return result;
end $$;
revoke all on function private.write_building_sort_v1(jsonb,boolean,text) from public,anon,authenticated;

drop function if exists public.save_building_sort_group_v1(text,text,uuid[],text);
create or replace function public.save_building_sort_group_v1(p_grade_group text,p_submarket text,
  p_ordered_building_ids uuid[],p_expected_ordered_ids uuid[],p_request_id text default null)
returns jsonb language sql security definer set search_path='' as $$
  select private.write_building_sort_v1(jsonb_build_array(jsonb_build_object('grade_group',p_grade_group,
    'submarket',p_submarket,'ordered_building_ids',p_ordered_building_ids,
    'expected_ordered_ids',p_expected_ordered_ids)),false,p_request_id)
$$;
create or replace function public.import_building_baseline_sort_v1(p_groups jsonb,p_request_id text default null)
returns jsonb language sql security definer set search_path='' as $$
  select private.write_building_sort_v1(p_groups,true,p_request_id)
$$;
revoke all on function public.save_building_sort_group_v1(text,text,uuid[],uuid[],text),
  public.import_building_baseline_sort_v1(jsonb,text) from public,anon;
grant execute on function public.save_building_sort_group_v1(text,text,uuid[],uuid[],text),
  public.import_building_baseline_sort_v1(jsonb,text) to authenticated;
commit;
