begin;

-- The existing private classification ACL is the authority for per-document
-- disclosure. A source replacement must not silently lift an explicit ban.
alter table private.ai_knowledge_document_classifications
  add column if not exists external_model text not null default 'requires_disclosure_check'
    check (external_model in ('prohibited','requires_disclosure_check'));

create or replace function private.ai_document_invalidate() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from private.ai_document_indexes where document_id=old.id;
  delete from private.ai_knowledge_document_classifications where document_id=old.id
    and external_model <> 'prohibited'
    and (classification='public' or (classification='internal' and source_sha256 is distinct from new.source_sha256));
  update private.ai_knowledge_document_classifications set classification='internal'
    where document_id=old.id and external_model='prohibited' and classification='public';
  return new;
end $$;

create or replace function private.ai_knowledge_local_only(doc_id uuid, level_name text)
returns boolean language sql stable security invoker set search_path='' as $$
  select level_name in ('restricted','confidential') or exists (
    select from private.ai_knowledge_document_classifications where document_id=doc_id and external_model='prohibited'
  )
$$;
revoke all on function private.ai_knowledge_local_only(uuid,text) from public,anon,authenticated,service_role;

-- Retain the existing RPC ACL, scoped joins, grants and audit implementation.
-- Refuse to publish if a prerequisite function no longer matches the contract.
do $migration$
declare
  definition text;
  prior text;
begin
  definition := pg_get_functiondef('private.ai_business_research_snapshot(uuid,uuid,uuid,jsonb)'::regprocedure);
  prior := definition;
  definition := replace(definition, 'm.building_id=b.id and m.is_draft is not true',
    'm.building_id=b.id and m.is_locked is true and m.is_draft is not true');
  if definition = prior and position('m.building_id=b.id and m.is_locked is true and m.is_draft is not true' in definition)=0
    then raise exception 'Missing quarterly profile predicate'; end if;
  definition := replace(definition, 'cardinality(fields)>29', 'cardinality(fields)>31');
  definition := replace(definition, 'm.record_quarter,m.is_draft)', 'm.record_quarter,m.is_draft,m.is_locked)');
  definition := replace(definition, '''height'',''floors'',''floorsAbove''', '''height'',''clearHeight'',''floors'',''floorsAbove''');
  definition := replace(definition, '''height'',d.building_height::text', '''height'',d.building_height::text,''clearHeight'',d.clear_height::text');
  if position('d.clear_height::text' in definition)=0 then raise exception 'Missing brochure fields'; end if;
  execute definition;

  definition := pg_get_functiondef('private.ai_knowledge_pending_sync_documents(uuid,uuid,uuid,text,text,jsonb,integer)'::regprocedure);
  prior := definition;
  -- Local-only documents have completed indexing when their *local* vector exists.
  -- Otherwise they would repeatedly consume the head of a remote worker's queue.
  definition := replace(definition,'e.embedding_model=p_embedding_model',
    $model$e.embedding_model=case when private.ai_knowledge_local_only((d.material).id,d.classification)
      then 'local-deterministic-1024-v4' else p_embedding_model end$model$);
  if position('private.ai_knowledge_local_only' in definition)=0 then raise exception 'Missing knowledge backlog policy'; end if;
  prior := definition;
  -- Automatic backlog selection excludes original PDFs. The ledger owns explicit raw jobs.
  definition := replace(definition,'order by (d.material).id limit p_limit',
    $pending$and (d.material).ai_job_id is null
      and ((d.material).mime_type <> 'application/pdf'
        or coalesce((d.material).markdown_body,(d.material).markdown_storage_path) is not null)
      order by (coalesce((d.material).markdown_body,(d.material).markdown_storage_path) is not null) desc,
      (d.material).id limit p_limit$pending$);
  if definition=prior and position('(d.material).ai_job_id is null' in definition)=0 then raise exception 'Missing pending document order'; end if;
  execute definition;

  -- Preserve the same prohibition in excerpts subsequently selected for reranking or model answers.
  definition := pg_get_functiondef('private.ai_hybrid_passage'::regproc);
  definition := replace(definition,$needle$'classification',p_classification)$needle$,
    $body$'classification',p_classification,'externalModel',
      case when private.ai_knowledge_local_only(m.id,p_classification) then 'prohibited' else 'requires_disclosure_check' end)$body$);
  if position('''externalModel''' in definition)=0 then raise exception 'Missing knowledge passage policy'; end if;
  execute definition;

  definition := pg_get_functiondef('private.ai_knowledge_hybrid_search'::regproc);
  definition := replace(definition,'p_embedding_model is null or e.embedding_model=p_embedding_model',
    $model$p_embedding_model is null or e.embedding_model=case when private.ai_knowledge_local_only((d.material).id,d.classification)
      then 'local-deterministic-1024-v4' else p_embedding_model end$model$);
  if position('private.ai_knowledge_local_only' in definition)=0 then raise exception 'Missing knowledge search index policy'; end if;
  execute definition;

  definition := pg_get_functiondef('private.ai_knowledge_upsert_chunk_embeddings(uuid,uuid,uuid,uuid,text,text,text,text,jsonb,text,text)'::regprocedure);
  prior := definition;
  definition := replace(definition,$needle$'classification',d.classification,'permission_revision'$needle$,
    $body$'classification',d.classification,'indexed_count',(
      select i.chunk_count from private.knowledge_ledger_index_v1 i
      join private.ai_document_indexes idx on idx.document_id=i.document_id
      where i.document_id=p_document_id and i.source_version=p_source_version and idx.parser_version=p_parser_version
        and i.chunk_count=(select count(*) from private.ai_knowledge_chunk_embeddings e
          where e.document_id=i.document_id and e.source_sha256=p_source_sha256 and e.embedding_model=p_embedding_model)
    ),'permission_revision'$body$);
  if definition=prior and position('''indexed_count''' in definition)=0 then raise exception 'Missing knowledge preflight'; end if;
  prior := definition;
  definition := replace(definition,$needle$'classification',d.classification,'indexed_count'$needle$,
    $body$'classification',d.classification,'externalModel',
      case when private.ai_knowledge_local_only(p_document_id,d.classification) then 'prohibited' else 'requires_disclosure_check' end,
      'indexed_count'$body$);
  if position('''externalModel''' in definition)=0 then raise exception 'Missing knowledge disclosure preflight'; end if;
  prior := definition;
  if position('set ai_index_status=' in definition)=0 then
    definition := replace(definition,$needle$return jsonb_build_object('allowed',true,'count',matched_count$needle$, $body$
    update public.building_sales_materials m
    set ai_index_status='indexed', ai_index_source=i.source, ai_chunk_count=i.chunk_count,
        ai_last_synced_at=i.indexed_at, ai_last_error=null
    from private.knowledge_ledger_index_v1 i
    where m.id=p_document_id and i.document_id=m.id and i.source_version=p_source_version
      and m.ai_enabled and m.ai_job_id is null;
    return jsonb_build_object('allowed',true,'count',matched_count$body$);
    if definition=prior then raise exception 'Missing auditable index writer'; end if;
  end if;
  execute definition;
  -- Explicit admin requests already take an exclusive, version-bound job lease.
  definition := pg_get_functiondef('public.admin_ledger_write_v1(text,uuid,jsonb)'::regprocedure);
  prior := definition;
  definition := replace(definition,'or coalesce(m.markdown_body,m.markdown_storage_path) is null',
    $body$or (coalesce(m.markdown_body,m.markdown_storage_path) is null and m.mime_type is distinct from 'application/pdf')$body$);
  if definition=prior and position('or (coalesce(m.markdown_body,m.markdown_storage_path) is null and m.mime_type is distinct from ''application/pdf'')' in definition)=0 then raise exception 'Missing ledger job guard'; end if;
  prior := definition;
  definition := replace(definition,$needle$or idx.source='raw_document'$needle$,
    $body$or (idx.source='raw_document' and m.mime_type is distinct from 'application/pdf')$body$);
  if definition=prior and position('(idx.source=''raw_document'' and m.mime_type is distinct from ''application/pdf'')' in definition)=0 then raise exception 'Missing ledger finish guard'; end if;
  execute definition;
end $migration$;
commit;
