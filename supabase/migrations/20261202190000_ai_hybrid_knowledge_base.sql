begin;

create schema if not exists extensions;
create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;
grant usage on schema extensions to service_role;

-- Resolve extension types, operators and operator classes at migration time.
-- SQL-standard bodies below bind object identities before the empty runtime search_path.
select pg_catalog.set_config('search_path', 'pg_catalog, ' || string_agg(distinct quote_ident(n.nspname), ', '), true)
from pg_catalog.pg_extension e join pg_catalog.pg_namespace n on n.oid=e.extnamespace
where e.extname in ('vector','pg_trgm');

-- These are the existing knowledge documents and chunks. Keep their keys,
-- parser protocol, invalidation trigger and legacy RPC intact.
alter table private.ai_document_chunks
  add column id uuid not null default gen_random_uuid(),
  add constraint ai_document_chunks_id_document_key unique (id, document_id),
  add constraint ai_document_chunks_id_unique unique (id);

create table private.ai_knowledge_chunk_embeddings (
  chunk_id uuid not null,
  document_id uuid not null,
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  parser_version text not null check (parser_version='local-text/1'),
  embedding_model text not null check (embedding_model ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  embedding_dim integer not null default 1024 check (embedding_dim=1024),
  embedding vector(1024) not null check (vector_norm(embedding)>0),
  chunk_sha256 text not null check (chunk_sha256 ~ '^[a-f0-9]{64}$'),
  lexical_text text not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (chunk_id, embedding_model, parser_version),
  foreign key (chunk_id, document_id) references private.ai_document_chunks(id, document_id) on delete cascade
);
alter table private.ai_knowledge_chunk_embeddings enable row level security;
revoke all on private.ai_knowledge_chunk_embeddings from public, anon, authenticated, service_role;
create index ai_knowledge_embeddings_document_model on private.ai_knowledge_chunk_embeddings(document_id, embedding_model);
create index ai_knowledge_embeddings_cosine on private.ai_knowledge_chunk_embeddings using hnsw (embedding vector_cosine_ops);
create index ai_knowledge_embeddings_lexical on private.ai_knowledge_chunk_embeddings using gin (lexical_text gin_trgm_ops);

-- Private source governance survives legacy index replacement. Unclassified
-- originals are internal. This migration does not publish or reclassify sources.
create table private.ai_knowledge_document_classifications (
  document_id uuid primary key references public.building_sales_materials(id) on delete cascade,
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  classification text not null check (classification in ('public','internal','confidential','restricted'))
);
alter table private.ai_knowledge_document_classifications enable row level security;
revoke all on private.ai_knowledge_document_classifications from public, anon, authenticated, service_role;

create or replace function private.ai_document_invalidate() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from private.ai_document_indexes where document_id=old.id;
  delete from private.ai_knowledge_document_classifications where document_id=old.id
    and (classification='public' or (classification='internal' and source_sha256 is distinct from new.source_sha256));
  return new;
end $$;

create function private.ai_hybrid_parse_embedding(p_embedding jsonb) returns vector
language sql immutable strict set search_path='' return p_embedding::text::vector(1024);

create function private.ai_hybrid_valid_embedding(p_embedding vector) returns boolean
language sql immutable strict set search_path='' return vector_dims(p_embedding)=1024 and vector_norm(p_embedding)>0;

create function private.ai_hybrid_keyword_similarity(p_term text, p_text text) returns real
language sql immutable strict set search_path='' return greatest(similarity(p_term,p_text),word_similarity(p_term,p_text));

create function private.ai_hybrid_authority(p_actor uuid, p_effective uuid, p_session uuid) returns jsonb
language plpgsql set search_path='' as $$
declare a jsonb; g private.ai_knowledge_grants;
begin
  a:=public.ai_query_authority(p_actor,p_effective,p_session);
  if a->>'allowed' is distinct from 'true' or p_actor is distinct from p_effective
    or (a->'capabilities' ? 'query:catalog') is distinct from true then return null; end if;
  select * into g from private.ai_knowledge_grants where user_id=p_actor and enabled and valid_until>clock_timestamp() for share;
  if not found then return null; end if;
  return a || jsonb_build_object('document_ids',g.document_ids,'permission_revision',
    encode(sha256(convert_to(jsonb_build_array(a->>'permission_revision',g.revision)::text,'UTF8')),'hex'));
end $$;

create function private.ai_hybrid_live_documents(p_authority jsonb, p_filters jsonb)
returns table (material public.building_sales_materials, building_name text, submarket text, aliases text, classification text)
language sql rows 100 set search_path='' as $$
  select m,b.name,b.submarket,coalesce(b.former_names::text,''),coalesce(p.classification,'internal')
  from (select distinct id::uuid from jsonb_array_elements_text(p_authority->'document_ids') ids(id)) d
  join public.building_sales_materials m on m.id=d.id
  join public.buildings b on b.id=m.building_id
  -- Keep the reviewed hash for provenance. Restrictive classifications remain a floor
  -- for the same record until a reviewer explicitly classifies the replacement.
  left join private.ai_knowledge_document_classifications p on p.document_id=m.id
    and (p.source_sha256=m.source_sha256 or p.classification in ('confidential','restricted'))
  where m.status='ready' and m.association_status='confirmed' and m.archived_at is null
    and m.original_location='cloud' and m.storage_path is not null
    and b.is_active and b.tracking_scope='tracked' and b.merged_into_id is null
    and ((p_authority->>'all_buildings')::boolean or p_authority->'building_ids' ? b.id::text)
    and ((p_authority->>'all_submarkets')::boolean or p_authority->'submarkets' ? b.submarket)
    and (not (p_filters ? 'documentIds') or p_filters->'documentIds' ? m.id::text)
    and (not (p_filters ? 'buildingIds') or p_filters->'buildingIds' ? b.id::text)
    and (not (p_filters ? 'submarkets') or p_filters->'submarkets' ? b.submarket)
  order by m.id
  for share of m,b
$$;

create function private.ai_hybrid_chunk_sha256(p_text text) returns text
language sql immutable strict set search_path='' return encode(sha256(convert_to(p_text,'UTF8')),'hex');

create function private.ai_hybrid_passage(
  m public.building_sales_materials, c private.ai_document_chunks,
  p_building_name text, p_submarket text, p_classification text, p_source_version text, p_parser_version text
) returns jsonb language sql set search_path='' as $$
  select jsonb_build_object(
    'chunkId',c.id,'documentId',m.id,'buildingId',m.building_id,'buildingName',p_building_name,
    'submarket',p_submarket,'title',m.title,'documentType',m.mime_type,'sourceVersion',p_source_version,
    'sourceSha256',m.source_sha256,'parserVersion',p_parser_version,'chunkSha256',private.ai_hybrid_chunk_sha256(c.text),
    'pageNumber',c.page,'sectionLabel',case when c.page is not null and m.mime_type='application/pdf' then null
      else coalesce(sheet.location_parts[1],regexp_replace(c.location,' · 字符 [0-9]+$','')) end,
    'lineStart',sheet.location_parts[2]::int,'lineEnd',sheet.location_parts[2]::int,
    'locator',c.location,'excerpt',c.text,'classification',p_classification)
  from (select case when m.mime_type like '%spreadsheetml.sheet' then
    regexp_match(c.location,'^(工作表 .+) · 第 ([0-9]{1,6}) 行(?: · 字符 [0-9]+)?$') end as location_parts) sheet
$$;

create function private.ai_knowledge_upsert_chunk_embeddings(
  p_actor uuid, p_effective uuid, p_session uuid, p_document_id uuid,
  p_source_sha256 text, p_source_version text, p_parser_version text, p_embedding_model text, p_chunks jsonb,
  p_expected_permission_revision text, p_expected_classification text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare a jsonb; d record; stored jsonb; expected_count int; matched_count int; index_exists boolean;
begin
  a:=private.ai_hybrid_authority(p_actor,p_effective,p_session);
  if a is null or (a->'document_ids' ? p_document_id::text) is distinct from true
    or p_parser_version is distinct from 'local-text/1'
    or (p_embedding_model ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$') is distinct from true then
    return jsonb_build_object('allowed',false);
  end if;

  -- Serialize writers for the source and the existing source-invalidation trigger.
  if p_chunks is not null then
    perform 1 from public.building_sales_materials where id=p_document_id for update;
    -- The parent lock also excludes a first classification insert (FK key-share lock).
    perform 1 from private.ai_knowledge_document_classifications where document_id=p_document_id for share;
  end if;
  select * into d from private.ai_hybrid_live_documents(a,jsonb_build_object('documentIds',jsonb_build_array(p_document_id)));
  if not found or (d.material).source_sha256 is distinct from p_source_sha256
    or private.ai_document_version(d.material) is distinct from p_source_version then
    return jsonb_build_object('allowed',false);
  end if;
  -- Read-only preflight lets the worker classify verified source bytes before embedding.
  if p_chunks is null then
    return jsonb_build_object('allowed',true,'classification',d.classification,'permission_revision',a->>'permission_revision');
  end if;
  if (a->>'permission_revision') is distinct from p_expected_permission_revision
    or d.classification is distinct from p_expected_classification then
    raise exception 'KNOWLEDGE_INDEX_AUTHORITY_CHANGED';
  end if;
  if jsonb_typeof(p_chunks) is distinct from 'array' then raise exception 'INVALID_KNOWLEDGE_INDEX'; end if;
  expected_count:=jsonb_array_length(p_chunks);
  if expected_count not between 1 and 2000 then raise exception 'INVALID_KNOWLEDGE_INDEX'; end if;

  select exists(select 1 from private.ai_document_indexes i where i.document_id=p_document_id
    and i.source_version=p_source_version and i.parser_version=p_parser_version) into index_exists;
  if not index_exists then
    -- Bootstrap through the existing CAS writer so legacy readers reuse the same chunks.
    stored:=private.ai_knowledge_access(p_actor,p_effective,p_session,jsonb_build_object(
      'action','store','documentIds',jsonb_build_array(p_document_id),'version',p_source_version,'chunks',p_chunks));
    if stored->>'allowed' is distinct from 'true' then return jsonb_build_object('allowed',false); end if;
  end if;

  -- Every ordinal must match the immutable source, text hash and parser locator.
  -- Any mismatch or duplicate aborts the entire RPC, including a fresh bootstrap.
  with verified as materialized (
    select c.id,c.document_id,x."chunkSha256" as chunk_sha256,
      private.ai_hybrid_parse_embedding(x.embedding) as embedding,
      lower(normalize(concat_ws(E'\n',(d.material).title,c.text,d.building_name,d.aliases),NFKC)) as lexical_text
    from jsonb_to_recordset(p_chunks) x(ordinal int, text text, location text, page int, "chunkSha256" text, embedding jsonb)
    join private.ai_document_chunks c on c.document_id=p_document_id and c.ordinal=x.ordinal
      and c.text=x.text and c.location=x.location and c.page is not distinct from x.page
      and private.ai_hybrid_chunk_sha256(c.text)=x."chunkSha256"
  ), written as (
    insert into private.ai_knowledge_chunk_embeddings as e
      (chunk_id,document_id,source_sha256,parser_version,embedding_model,embedding,chunk_sha256,lexical_text)
    select v.id,v.document_id,p_source_sha256,p_parser_version,p_embedding_model,v.embedding,v.chunk_sha256,v.lexical_text
    from verified v
    on conflict (chunk_id,embedding_model,parser_version) do update set
      source_sha256=excluded.source_sha256,embedding=excluded.embedding,chunk_sha256=excluded.chunk_sha256,
      lexical_text=excluded.lexical_text,updated_at=clock_timestamp()
    where (e.source_sha256,e.embedding::text,e.chunk_sha256,e.lexical_text) is distinct from
      (excluded.source_sha256,excluded.embedding::text,excluded.chunk_sha256,excluded.lexical_text)
  ) select count(distinct id) into matched_count from verified;
  if matched_count<>expected_count or not exists(select 1 from private.ai_document_indexes i
    where i.document_id=p_document_id and i.chunk_count=expected_count) then raise exception 'INVALID_KNOWLEDGE_INDEX'; end if;
  return jsonb_build_object('allowed',true,'count',matched_count,'permission_revision',a->>'permission_revision');
end $$;

-- SQL-standard bodies resolve extension operators when the migration runs.
create function private.ai_hybrid_nearest(p_ids uuid[], p_model text, p_embedding vector, p_limit int)
returns table(id uuid, score double precision)
language sql stable set search_path='' set hnsw.iterative_scan='strict_order' begin atomic
  select e.chunk_id, 1.0 - (e.embedding <=> p_embedding)
  from private.ai_knowledge_chunk_embeddings e
  where e.document_id=any(p_ids) and e.embedding_model=p_model and p_embedding is not null
    -- Match MIN_KNOWLEDGE_VECTOR_SCORE in the service. Apply before RRF assigns ranks.
    and 1.0 - (e.embedding <=> p_embedding) > 0.10
  order by e.embedding <=> p_embedding limit p_limit;
end;

create function private.ai_hybrid_lexical(p_ids uuid[], p_terms text[], p_query text)
returns table(id uuid, score double precision)
language sql stable set search_path='' set pg_trgm.word_similarity_threshold='0.25' begin atomic
  -- Chinese questions often have no spaces. Match several distinct adjacent
  -- Han pairs so a single shared character or generic pair cannot create a hit.
  with han_pairs as materialized (
    select distinct substr(p_query,i,2) as pair
    from generate_series(1,char_length(p_query)-1) i
    where substr(p_query,i,2) collate "C" ~ '^[㐀-䶿一-鿿]{2}$'
  ), han_scores as (
    select e.chunk_id, count(*)::double precision /
      (select count(*) from han_pairs) as score
    from private.ai_knowledge_chunk_embeddings e
    join han_pairs h on e.lexical_text like '%' || h.pair || '%'
    where e.document_id=any(p_ids)
    group by e.chunk_id,e.embedding_model,e.parser_version
    having count(*) >= 2
  ), hits as (
    select distinct e.chunk_id,e.lexical_text
    from unnest(array_append(p_terms,p_query)) term
    join private.ai_knowledge_chunk_embeddings e on e.document_id=any(p_ids)
      and (e.lexical_text %> term or e.lexical_text like
        '%' || replace(replace(replace(term,'!', '!!'), '%', '!%'), '_', '!_') || '%' escape '!')
  )
  select h.chunk_id, case when strpos(h.lexical_text,p_query)>0 then 1.0
    else greatest((select avg(case when strpos(h.lexical_text,t)>0 then 0.9
      else private.ai_hybrid_keyword_similarity(t,h.lexical_text) end) from unnest(p_terms) t),
      private.ai_hybrid_keyword_similarity(p_query,h.lexical_text))::double precision end
  from hits h
  union all
  select chunk_id,score from han_scores where score >= 0.25;
end;

create function private.ai_knowledge_hybrid_search(
  p_actor uuid, p_effective uuid, p_session uuid, p_query text, p_embedding vector(1024),
  p_embedding_model text, p_filters jsonb, p_limit int
) returns jsonb language plpgsql security definer set search_path='' as $$
declare a jsonb; q text; terms text[]; result jsonb; candidate_limit int; unindexed_count int;
begin
  a:=private.ai_hybrid_authority(p_actor,p_effective,p_session);
  if a is null then return jsonb_build_object('allowed',false); end if;
  q:=lower(btrim(normalize(p_query,NFKC)));
  if q is null or length(q) not between 1 and 512 or p_limit is null or p_limit not between 1 and 50
    or (p_embedding is not null and (not private.ai_hybrid_valid_embedding(p_embedding)
      or (p_embedding_model ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$') is distinct from true))
    or jsonb_typeof(p_filters) is distinct from 'object' then return jsonb_build_object('allowed',false); end if;
  if exists (select 1 from jsonb_each(p_filters) kv where kv.key not in ('documentIds','buildingIds','submarkets','documentTypes')
    or jsonb_typeof(kv.value) is distinct from 'array') then return jsonb_build_object('allowed',false); end if;
  if exists (select 1 from jsonb_each(p_filters) kv where jsonb_array_length(kv.value) not between 1 and 100)
    then return jsonb_build_object('allowed',false); end if;

  select array(select distinct term from regexp_split_to_table(q,'[[:space:],、;?!()]+') term
    where term<>'' order by term limit 24) into terms;
  candidate_limit:=greatest(60,4*p_limit);

  with live as materialized (
    select d.* from private.ai_hybrid_live_documents(a,p_filters) d
    where not (p_filters ? 'documentTypes') or p_filters->'documentTypes' ? (d.material).mime_type
  ), documents as materialized (
    select d.*,i.source_version,i.parser_version from live d
    join private.ai_document_indexes i on i.document_id=(d.material).id
      and i.source_version=private.ai_document_version(d.material) and i.parser_version='local-text/1'
  ), scope as (
    select array(select (d.material).id from documents d) ids
  ), vector_top as (
    select v.* from scope s cross join lateral private.ai_hybrid_nearest(s.ids,p_embedding_model,p_embedding,candidate_limit) v
  ), keyword_scores as (
    select k.* from scope s cross join lateral private.ai_hybrid_lexical(s.ids,terms,q) k
  ), keyword_top as (
    select k.id,max(k.score) as score from keyword_scores k where k.score>=0.25
    group by k.id order by max(k.score) desc,k.id limit candidate_limit
  ), vector_ranks as (
    select *,row_number() over (order by score desc,id) as rank from vector_top
  ), keyword_ranks as (
    select *,row_number() over (order by score desc,id) as rank from keyword_top
  ), fused as (
    select id,v.score as vector_score,k.score as keyword_score,
      coalesce(1.0/(60+v.rank),0)+coalesce(1.0/(60+k.rank),0) as rrf_score
    from vector_ranks v full join keyword_ranks k using (id)
    order by rrf_score desc,id limit p_limit
  )
  select coalesce(jsonb_agg(private.ai_hybrid_passage(d.material,c,d.building_name,d.submarket,d.classification,d.source_version,d.parser_version)
    || jsonb_build_object('vectorScore',f.vector_score,'keywordScore',f.keyword_score,'rrfScore',f.rrf_score)
    order by f.rrf_score desc,f.id),'[]'::jsonb),
    (select count(*) from live l where not exists (
      select 1 from documents d join private.ai_knowledge_chunk_embeddings e
        on e.document_id=(d.material).id and e.source_sha256=(d.material).source_sha256
      where (d.material).id=(l.material).id and (p_embedding_model is null or e.embedding_model=p_embedding_model)))
    into result,unindexed_count
  from fused f join private.ai_document_chunks c on c.id=f.id
  join documents d on (d.material).id=c.document_id;
  return jsonb_build_object('allowed',true,'permission_revision',a->>'permission_revision','version','knowledge-hybrid/1',
    'candidates',result,'unindexedAuthorizedCount',unindexed_count);
end $$;

create function private.ai_knowledge_read_passage(
  p_actor uuid, p_effective uuid, p_session uuid, p_document_id uuid, p_chunk_id uuid, p_expected_source_sha256 text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare a jsonb; result jsonb;
begin
  a:=private.ai_hybrid_authority(p_actor,p_effective,p_session);
  if a is null then return jsonb_build_object('allowed',false); end if;
  select jsonb_build_object('allowed',true,'permission_revision',a->>'permission_revision','version','knowledge-hybrid/1',
    'passage',private.ai_hybrid_passage(d.material,c,d.building_name,d.submarket,d.classification,i.source_version,i.parser_version),
    'original',jsonb_build_object('storagePath',(d.material).storage_path,'originalName',(d.material).original_name,
      'mimeType',(d.material).mime_type,'fileSize',(d.material).file_size)) into result
  from private.ai_hybrid_live_documents(a,jsonb_build_object('documentIds',jsonb_build_array(p_document_id))) d
  join private.ai_document_indexes i on i.document_id=(d.material).id and i.source_version=private.ai_document_version(d.material)
    and i.parser_version='local-text/1'
  join private.ai_document_chunks c on c.document_id=i.document_id and c.id=p_chunk_id
  where (d.material).source_sha256=p_expected_source_sha256;
  return coalesce(result,jsonb_build_object('allowed',false));
end $$;

create function private.ai_knowledge_access_check(p_actor uuid,p_effective uuid,p_session uuid) returns jsonb
language sql security definer set search_path='' return jsonb_build_object('allowed',exists(
  select 1 from private.ai_hybrid_live_documents(private.ai_hybrid_authority(p_actor,p_effective,p_session),'{}')));

create function private.ai_knowledge_sync_documents(p_actor uuid,p_effective uuid,p_session uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a jsonb;
begin
  a:=private.ai_hybrid_authority(p_actor,p_effective,p_session);
  if a is null then return jsonb_build_object('allowed',false); end if;
  return jsonb_build_object('allowed',true,'documents',(select coalesce(jsonb_agg(jsonb_build_object(
    'documentId',(d.material).id,'expectedSourceSha256',(d.material).source_sha256,
    'expectedSourceVersion',private.ai_document_version(d.material)) order by (d.material).id),'[]'::jsonb)
    from private.ai_hybrid_live_documents(a,'{}') d));
end $$;

create function public.ai_knowledge_access_check(p_actor uuid,p_effective uuid,p_session uuid) returns jsonb
language sql security invoker set search_path='' return private.ai_knowledge_access_check(p_actor,p_effective,p_session);
create function public.ai_knowledge_sync_documents(p_actor uuid,p_effective uuid,p_session uuid) returns jsonb
language sql security invoker set search_path='' return private.ai_knowledge_sync_documents(p_actor,p_effective,p_session);

-- Exposed signatures only forward to privileged implementations in private.
create function public.ai_knowledge_upsert_chunk_embeddings(
  p_actor uuid, p_effective uuid, p_session uuid, p_document_id uuid,
  p_source_sha256 text, p_source_version text, p_parser_version text, p_embedding_model text, p_chunks jsonb,
  p_expected_permission_revision text, p_expected_classification text
) returns jsonb language sql security invoker set search_path=''
return private.ai_knowledge_upsert_chunk_embeddings(p_actor,p_effective,p_session,p_document_id,
  p_source_sha256,p_source_version,p_parser_version,p_embedding_model,p_chunks,p_expected_permission_revision,p_expected_classification);

create function public.ai_knowledge_hybrid_search(
  p_actor uuid, p_effective uuid, p_session uuid, p_query text, p_embedding vector(1024),
  p_embedding_model text, p_filters jsonb, p_limit int
) returns jsonb language sql security invoker set search_path=''
return private.ai_knowledge_hybrid_search(p_actor,p_effective,p_session,p_query,p_embedding,p_embedding_model,p_filters,p_limit);

create function public.ai_knowledge_read_passage(
  p_actor uuid, p_effective uuid, p_session uuid, p_document_id uuid, p_chunk_id uuid, p_expected_source_sha256 text
) returns jsonb language sql security invoker set search_path=''
return private.ai_knowledge_read_passage(p_actor,p_effective,p_session,p_document_id,p_chunk_id,p_expected_source_sha256);

revoke all on function private.ai_hybrid_nearest(uuid[],text,vector,int),private.ai_hybrid_lexical(uuid[],text[],text),
  private.ai_hybrid_parse_embedding(jsonb),private.ai_hybrid_valid_embedding(vector),
  private.ai_hybrid_keyword_similarity(text,text),
  private.ai_hybrid_authority(uuid,uuid,uuid),private.ai_hybrid_live_documents(jsonb,jsonb),private.ai_hybrid_chunk_sha256(text),
  private.ai_hybrid_passage(public.building_sales_materials,private.ai_document_chunks,text,text,text,text,text)
from public,anon,authenticated,service_role;

revoke all on function private.ai_knowledge_access_check(uuid,uuid,uuid),public.ai_knowledge_access_check(uuid,uuid,uuid),
  private.ai_knowledge_sync_documents(uuid,uuid,uuid),public.ai_knowledge_sync_documents(uuid,uuid,uuid),
  private.ai_knowledge_upsert_chunk_embeddings(uuid,uuid,uuid,uuid,text,text,text,text,jsonb,text,text),
  private.ai_knowledge_hybrid_search(uuid,uuid,uuid,text,vector,text,jsonb,int),
  private.ai_knowledge_read_passage(uuid,uuid,uuid,uuid,uuid,text),
  public.ai_knowledge_upsert_chunk_embeddings(uuid,uuid,uuid,uuid,text,text,text,text,jsonb,text,text),
  public.ai_knowledge_hybrid_search(uuid,uuid,uuid,text,vector,text,jsonb,int),
  public.ai_knowledge_read_passage(uuid,uuid,uuid,uuid,uuid,text)
from public,anon,authenticated,service_role;
grant execute on function private.ai_knowledge_access_check(uuid,uuid,uuid),public.ai_knowledge_access_check(uuid,uuid,uuid),
  private.ai_knowledge_sync_documents(uuid,uuid,uuid),public.ai_knowledge_sync_documents(uuid,uuid,uuid),
  private.ai_knowledge_upsert_chunk_embeddings(uuid,uuid,uuid,uuid,text,text,text,text,jsonb,text,text),
  private.ai_knowledge_hybrid_search(uuid,uuid,uuid,text,vector,text,jsonb,int),
  private.ai_knowledge_read_passage(uuid,uuid,uuid,uuid,uuid,text),
  public.ai_knowledge_upsert_chunk_embeddings(uuid,uuid,uuid,uuid,text,text,text,text,jsonb,text,text),
  public.ai_knowledge_hybrid_search(uuid,uuid,uuid,text,vector,text,jsonb,int),
  public.ai_knowledge_read_passage(uuid,uuid,uuid,uuid,uuid,text)
to service_role;

commit;
