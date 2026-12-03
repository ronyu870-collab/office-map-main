begin;

create function private.ai_knowledge_pending_sync_documents(
  p_actor uuid, p_effective uuid, p_session uuid, p_parser_version text,
  p_embedding_model text, p_filters jsonb, p_limit int
) returns jsonb language plpgsql security definer set search_path='' as $$
declare a jsonb;
begin
  a:=private.ai_hybrid_authority(p_actor,p_effective,p_session);
  if a is null or p_parser_version is distinct from 'local-text/1'
    or (p_embedding_model ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$') is distinct from true
    or jsonb_typeof(p_filters) is distinct from 'object'
    or p_limit is null or p_limit not between 1 and 20 then return jsonb_build_object('allowed',false); end if;
  if exists (select 1 from jsonb_each(p_filters) kv where kv.key not in ('documentIds','buildingIds','submarkets','documentTypes')
    or jsonb_typeof(kv.value) is distinct from 'array') then return jsonb_build_object('allowed',false); end if;
  if exists (select 1 from jsonb_each(p_filters) kv where jsonb_array_length(kv.value) not between 1 and 100)
    then return jsonb_build_object('allowed',false); end if;

  return jsonb_build_object('allowed',true,'documents',(
    select coalesce(jsonb_agg(jsonb_build_object('documentId',d.id,'expectedSourceSha256',d.source_sha256,
      'expectedSourceVersion',d.source_version) order by d.id),'[]'::jsonb)
    from (
      select (d.material).id,(d.material).source_sha256,private.ai_document_version(d.material) as source_version
      from private.ai_hybrid_live_documents(a,p_filters) d
      where (not (p_filters ? 'documentTypes') or p_filters->'documentTypes' ? (d.material).mime_type)
        and not exists (
          select 1 from private.ai_document_indexes i
          join private.ai_knowledge_chunk_embeddings e on e.document_id=i.document_id
            and e.source_sha256=(d.material).source_sha256 and e.embedding_model=p_embedding_model
          where i.document_id=(d.material).id and i.source_version=private.ai_document_version(d.material)
            and i.parser_version=p_parser_version
        )
      order by (d.material).id limit p_limit
    ) d
  ));
end $$;

create function public.ai_knowledge_pending_sync_documents(
  p_actor uuid, p_effective uuid, p_session uuid, p_parser_version text,
  p_embedding_model text, p_filters jsonb, p_limit int
) returns jsonb language sql security invoker set search_path=''
return private.ai_knowledge_pending_sync_documents(p_actor,p_effective,p_session,p_parser_version,p_embedding_model,p_filters,p_limit);

revoke all on function private.ai_knowledge_pending_sync_documents(uuid,uuid,uuid,text,text,jsonb,int),
  public.ai_knowledge_pending_sync_documents(uuid,uuid,uuid,text,text,jsonb,int)
from public,anon,authenticated,service_role;
grant execute on function private.ai_knowledge_pending_sync_documents(uuid,uuid,uuid,text,text,jsonb,int),
  public.ai_knowledge_pending_sync_documents(uuid,uuid,uuid,text,text,jsonb,int)
to service_role;

commit;
