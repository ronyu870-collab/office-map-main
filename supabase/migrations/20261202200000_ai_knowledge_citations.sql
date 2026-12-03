begin;

-- Resolve a document-only request to its first indexed passage, or bind an exact
-- chunk to the current version. Never return a storage path from this lookup.
create function private.ai_knowledge_reference(
  p_actor uuid, p_effective uuid, p_session uuid, p_document_id uuid, p_chunk_id uuid, p_expected_source_sha256 text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare a jsonb; result jsonb;
begin
  a:=private.ai_hybrid_authority(p_actor,p_effective,p_session);
  if a is null then return jsonb_build_object('allowed',false); end if;
  select jsonb_build_object('allowed',true,'reference',jsonb_build_object(
    'documentId',(d.material).id,'chunkId',c.id,'expectedSourceSha256',(d.material).source_sha256,
    'expectedSourceVersion',i.source_version,'expectedChunkSha256',private.ai_hybrid_chunk_sha256(c.text),
    'expectedPermissionRevision',a->>'permission_revision')) into result
  from private.ai_hybrid_live_documents(a,jsonb_build_object('documentIds',jsonb_build_array(p_document_id))) d
  join private.ai_document_indexes i on i.document_id=(d.material).id
    and i.source_version=private.ai_document_version(d.material) and i.parser_version='local-text/1'
  join private.ai_document_chunks c on c.document_id=i.document_id
  where (p_chunk_id is null or c.id=p_chunk_id)
    and (p_expected_source_sha256 is null or (d.material).source_sha256=p_expected_source_sha256)
  order by c.ordinal limit 1;
  return coalesce(result,jsonb_build_object('allowed',false));
end $$;

create function public.ai_knowledge_reference(
  p_actor uuid, p_effective uuid, p_session uuid, p_document_id uuid, p_chunk_id uuid, p_expected_source_sha256 text
) returns jsonb language sql security invoker set search_path=''
return private.ai_knowledge_reference(p_actor,p_effective,p_session,p_document_id,p_chunk_id,p_expected_source_sha256);

revoke all on function private.ai_knowledge_reference(uuid,uuid,uuid,uuid,uuid,text),
  public.ai_knowledge_reference(uuid,uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.ai_knowledge_reference(uuid,uuid,uuid,uuid,uuid,text),
  public.ai_knowledge_reference(uuid,uuid,uuid,uuid,uuid,text) to service_role;

commit;
