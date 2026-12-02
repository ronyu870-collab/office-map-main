begin;

do $$begin
  execute replace(pg_get_functiondef('private.pitch_inventory_read(uuid,uuid,jsonb)'::regprocedure),
    'FUNCTION private.pitch_inventory_read(', 'FUNCTION private.pitch_inventory_read_before_relations(');
end$$;
create or replace function private.pitch_inventory_read(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  authorized jsonb:=private.pitch_inventory_read_before_relations(p_actor,p_session,p_input);
  annotated jsonb;
begin
  if authorized->'rows'='[]'::jsonb then return authorized; end if;

  -- The original read locks the exact eligible source materials FOR SHARE.
  -- Only project additional fields from its authorized material/row receipts.
  select jsonb_agg(r.receipt||jsonb_build_object(
    'inventoryRelation',case
      when not (detail.entry ? 'inventory_relation') then null
      when jsonb_typeof(detail.relation)='object' then case
        when detail.relation-array['kind','group_key']='{}'::jsonb
          and jsonb_typeof(detail.relation->'group_key')='string'
          and length(btrim(detail.relation->>'group_key')) between 1 and 100
          and detail.relation->>'kind' in ('component','combined_option') then
            jsonb_build_object('kind',detail.relation->>'kind','groupKey',detail.relation->>'group_key')
        else jsonb_build_object('kind','unverified') end
      else jsonb_build_object('kind','unverified') end,
    'deliveryCondition',case when jsonb_typeof(detail.entry->'delivery_condition')='string'
      then nullif(left(btrim(detail.entry->>'delivery_condition'),100),'') end
  ) order by r.position) into annotated
  from jsonb_array_elements(authorized->'rows') with ordinality r(receipt,position)
  join public.building_sales_materials m on m.id=(r.receipt->>'materialId')::uuid
    and m.building_id=(r.receipt->>'buildingId')::uuid
  cross join lateral (
    select src.entry,src.entry->'inventory_relation' relation
    from (select m.details->((r.receipt->>'rowIndex')::integer-1) entry) src
    where jsonb_typeof(src.entry)='object'
  ) detail;

  if jsonb_array_length(annotated) is distinct from jsonb_array_length(authorized->'rows') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  return authorized||jsonb_build_object('rows',annotated);
end $$;

revoke all on function private.pitch_inventory_read_before_relations(uuid,uuid,jsonb),
  private.pitch_inventory_read(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

commit;
