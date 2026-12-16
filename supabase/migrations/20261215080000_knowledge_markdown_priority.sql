begin;
-- Retain the current hash for originals without a Markdown rendition. A changed
-- rendition must invalidate the old chunks and all in-flight source bindings.
alter table public.building_sales_materials add column if not exists markdown_body text;
create or replace function private.ai_document_version(m public.building_sales_materials) returns text
language sql immutable set search_path='' as $$
  select encode(sha256(convert_to((
    case when m.markdown_body is null and m.markdown_storage_path is null then
      to_jsonb(m)-array['ai_enabled','ai_visibility','markdown_storage_path','markdown_synced_at','markdown_body']
    else to_jsonb(m)-array['ai_enabled','ai_visibility'] end
  )::text,'UTF8')),'hex')
$$;

-- Extend only the private, service-role prepare response after the existing
-- identity, visibility, scope and row-lock checks. Never add source text to catalog.
create or replace function public.ai_knowledge_access(p_actor uuid,p_effective uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb; material public.building_sales_materials;
begin
  result:=private.ai_knowledge_access(p_actor,p_effective,p_session,p_input);
  if result->>'allowed'='true' and p_input->>'action'='prepare' and jsonb_array_length(result->'documents')=1 then
    select * into strict material from public.building_sales_materials where id=(result#>>'{documents,0,id}')::uuid;
    result:=jsonb_set(result,'{documents,0}',(result#>'{documents,0}') || jsonb_build_object(
      'markdownStoragePath',material.markdown_storage_path,'markdownBody',material.markdown_body));
  end if;
  return result;
end $$;
revoke all on function public.ai_knowledge_access(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ai_knowledge_access(uuid,uuid,uuid,jsonb) to service_role;
commit;
