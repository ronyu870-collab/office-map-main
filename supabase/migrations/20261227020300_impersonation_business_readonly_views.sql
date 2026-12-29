begin;

-- The operator's JWT and the two simulation headers must identify the same
-- live session. No caller-supplied user, role or historical scope is accepted.
-- Stacking and expiry keep their existing data projections.
create or replace function public.impersonation_business_read_v1(
  p_view text, p_query text default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  target_id uuid := public.impersonation_target_v1();
  ctx jsonb := private.impersonation_target_context_v1();
  history_allowed boolean := private.unified_allowed(ctx, 'manage');
  candidates jsonb := '[]'::jsonb;
begin
  if target_id is null or private.unified_allowed(ctx, 'business_read') is not true
    or p_view is null or p_view not in ('lease_expiry','stacking_plan','company_registry')
    or (p_view='lease_expiry' and private.unified_allowed(ctx,'lease_expiry') is not true)
    or (p_view='stacking_plan' and history_allowed is not true)
  then
    raise exception 'IMPERSONATION_READ_DENIED' using errcode='42501';
  end if;

  if p_view='company_registry' and p_query is not null then
    -- Preserve ranking, shared aliases and history isolation from the real search.
    -- Historic names require BOTH the target's grant above and the existing
    -- search function's independent validation of the operator's JWT session.
    if length(p_query) > 160 then
      raise exception 'INVALID_COMPANY_QUERY' using errcode='22023';
    end if;
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'canonicalName', c.canonical_name,
      'verified', case when private.unified_allowed(ctx,'company_lookup')
                           and r.source in ('manual_verified','aliyun_invoice')
                           and r.last_verified_at is not null then true end
    )) order by c.ord), '[]'::jsonb) into candidates
    from public.search_standard_company_registry_v1(
      p_query, 8, history_allowed, auth.uid(), private.pitch_session()
    ) with ordinality c(canonical_name, ord)
    join public.standard_company_registry r on r.canonical_name=c.canonical_name
    where r.visibility_scope='shared' or (history_allowed and r.history_hits>0);
  end if;
  return jsonb_build_object('target_user_id', target_id, 'role', ctx->>'role',
    'can_read_history', history_allowed, 'candidates', candidates);
end $$;
revoke all on function public.impersonation_business_read_v1(text,text) from public, anon, authenticated, service_role;
grant execute on function public.impersonation_business_read_v1(text,text) to authenticated;

-- Reuse the canonical list/filter logic for both modes. Replace the read
-- guard only: the original assertion on *saves* still requires a real actor,
-- a current device session and the original row locks. A target need not be
-- online, and listing their records must never acquire a writer's locks.
create or replace function private.lease_expiry_assert_read_v1(p_actor uuid,p_export boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
  if public.impersonation_readonly_v1() then
    if p_export is distinct from false or p_actor is null or p_actor is distinct from
      (public.impersonation_business_read_v1('lease_expiry')->>'target_user_id')::uuid then
      raise exception 'IMPERSONATION_READ_DENIED' using errcode='42501';
    end if;
  else
    perform private.lease_expiry_assert_admin(p_actor);
  end if;
end $$;
revoke all on function private.lease_expiry_assert_read_v1(uuid,boolean) from public,anon,authenticated,service_role;

do $patch$
declare
  list_sql text := pg_get_functiondef('private.lease_expiry_list_v2(uuid,date,integer,text,text,text,boolean,text)'::regprocedure);
  context_sql text := pg_get_functiondef('private.lease_expiry_context_list(uuid,date,integer,text,boolean,text)'::regprocedure);
begin
  list_sql := replace(list_sql,'perform private.lease_expiry_assert_admin(p_actor);',
    'perform private.lease_expiry_assert_read_v1(p_actor,p_export);');
  context_sql := replace(context_sql,$old$'can_assign',private.service_business_write(p_actor)$old$,
    $new$'can_assign',case when public.impersonation_readonly_v1() then false else private.service_business_write(p_actor) end$new$);
  if position('perform private.lease_expiry_assert_read_v1(p_actor,p_export);' in list_sql)=0
    or position('when public.impersonation_readonly_v1() then false else private.service_business_write(p_actor)' in context_sql)=0
    then raise exception 'IMPERSONATION_EXPIRY_GUARD_MISSING'; end if;
  execute list_sql;
  execute context_sql;
end $patch$;
revoke all on function private.lease_expiry_list_v2(uuid,date,integer,text,text,text,boolean,text),
  private.lease_expiry_context_list(uuid,date,integer,text,boolean,text)
  from public, anon, authenticated, service_role;
grant execute on function private.lease_expiry_list_v2(uuid,date,integer,text,text,text,boolean,text),
  private.lease_expiry_context_list(uuid,date,integer,text,boolean,text) to service_role;

-- Only paged reads of today's data are exposed. Resolve the date at the
-- database boundary, matching chinaToday(), and never accept actor/export flags.
create or replace function public.impersonation_lease_expiry_v1(
  p_view text, p_page integer, p_source_kind text, p_assignee text default '',
  p_query text default '', p_scope text default 'window'
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  target_id uuid := public.impersonation_target_v1();
  as_of date := (statement_timestamp() at time zone 'Asia/Shanghai')::date;
begin
  if target_id is null then raise exception 'IMPERSONATION_READ_DENIED' using errcode='42501'; end if;
  if p_view='timeline' then
    return private.lease_expiry_context_list(target_id,as_of,p_page,p_assignee,false,p_source_kind);
  elsif p_view='reviews' then
    return private.lease_expiry_list_v2(target_id,as_of,p_page,p_query,p_scope,p_assignee,false,p_source_kind);
  end if;
  raise exception 'INVALID_EXPIRY_VIEW' using errcode='22023';
end $$;
revoke all on function public.impersonation_lease_expiry_v1(text,integer,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.impersonation_lease_expiry_v1(text,integer,text,text,text,text)
  to authenticated;

-- AI/PPT history. Never use an employee JWT, never synthesize a login, and
-- never modify the normal model, data, asset or generation authorizers.
-- 'h' is created server-side by the single entry point below. It is passed
-- explicitly through a private SELECT-only projection. No session variable
-- or request claim supplied by a caller can select this authorization path.
create or replace function private.ih_authority(h jsonb, who uuid, effective uuid, sid uuid, pitch boolean)
returns jsonb language plpgsql immutable set search_path='' as $$
declare ctx jsonb:=h->'permissions';
begin
  if who is null or sid is null or who is distinct from effective
    or who is distinct from (h->>'target')::uuid or sid is distinct from (h->>'session')::uuid
    or private.unified_allowed(ctx,case when pitch then 'ppt_studio' else 'ai_chat' end) is not true
    or private.unified_allowed(ctx,'building_library') is not true
    or private.unified_allowed(ctx,'business_read') is not true then
    return '{"allowed":false}';
  end if;
  return jsonb_build_object('allowed',true,'access_policy','unified-role/1','permission_context',ctx,
    'actor_id',who,'effective_user_id',who,'session_id',sid,'policy_version','unified-role/1',
    'permission_revision',case when pitch then h->>'pitchRevision'
      else encode(sha256(convert_to(jsonb_build_array('unified-role/1',who,false,ctx->>'role',
        ctx->'config'->'role_ai_policy'->(ctx->>'role'),ctx->'config'->'module_flags')::text,'UTF8')),'hex') end,
    'capabilities',array['query:catalog','query:quarter','query:brochure','export:internal'],
    'fields',array['height','floors','parking','totalArea','vacantArea','netEffectiveRent'],
    'all_submarkets',true,'submarkets','[]'::jsonb,'all_buildings',true,'building_ids','[]'::jsonb);
end $$;

create or replace function private.ih_ai_query_authority(h jsonb, a uuid, e uuid, s uuid)
returns jsonb language sql immutable set search_path='' as $$ select private.ih_authority(h,a,e,s,false) $$;
create or replace function private.ih_pitch_query_authority(h jsonb, a uuid, e uuid, s uuid)
returns jsonb language sql immutable set search_path='' as $$ select private.ih_authority(h,a,e,s,true) $$;
create or replace function private.ih_map_building_visible(h jsonb, bid uuid)
returns boolean language sql stable set search_path='' as $$
  select private.unified_allowed(h->'permissions','business_read')
    and exists (select from public.buildings b where b.id=bid)
$$;
-- Reproduce the existing project's visibility checks, including grants on
-- its fixed pages and media. These predicates never authorize generation.
create or replace function private.ih_pitch_access(h jsonb,p_user uuid,p_session uuid,p_org text default null,
  p_region text default null,p_city text default null,p_line text default null,p_cap text default 'read')
returns boolean language sql immutable set search_path='' as $$
  select coalesce(p_user=(h->>'target')::uuid and p_session=(h->>'session')::uuid
    and (p_org is null or p_org='colliers-china') and private.unified_allowed(h->'permissions','ppt_studio')
    and case when p_cap in ('read','generate','ai') then true
      when p_cap in ('admin','maintain','client') then private.unified_allowed(h->'permissions','manage') else false end,false)
$$;
revoke all on function private.ih_authority(jsonb,uuid,uuid,uuid,boolean),
  private.ih_ai_query_authority(jsonb,uuid,uuid,uuid),private.ih_pitch_query_authority(jsonb,uuid,uuid,uuid),
  private.ih_map_building_visible(jsonb,uuid),private.ih_pitch_access(jsonb,uuid,uuid,text,text,text,text,text)
  from public,anon,authenticated,service_role;

-- Freeze only the reviewed, non-mutating evidence and project predicates.
-- Signatures and exact bodies are pinned so an upstream change cannot
-- accidentally add a repair, model request or write to the historical view.
-- The migration adds an explicit history_scope parameter to these private
-- copies and their calls. The public/normal originals retain all their login
-- checks. There is no dynamic dispatch or function selection at request time.
do $install$
declare
  spec text[][]:=array[
    array['ai_business_research_snapshot(uuid,uuid,uuid,jsonb)','89f0cfdf9a13a64676db56a26632a70879e84379ce6b9d971c6fd96dd8ee1831'],
    array['ai_hybrid_authority(uuid,uuid,uuid)','ec4164384f56f04a68371385a4187735c88bd179777cf22fe4284c712895b997'],
    array['ai_knowledge_read_passage(uuid,uuid,uuid,uuid,uuid,text)','2b6c8310de8b824a0f90d075636a5a5416c358144fce8b3ceb388e4149fe30fe'],
    array['ai_lease_expiry_leads(uuid,uuid,uuid,date,integer,text[],text[],uuid[],numeric,numeric,integer)','2a44bd660d1734330d1e98a2ae92a065f4f3c6b02d058ce1ee6027aaf71ad581'],
    array['ai_lease_research_snapshot(uuid,uuid,uuid,text)','7ed0d44ee0a9e0012741f3226dc45b2cb4d2f6b2a13326ff74c9fada565070ad'],
    array['pitch_ai_candidate_visible(uuid,uuid,uuid,text)','f7b97e0136b5eb677220354a15f52199d1999a2479ffc72070668d260f4d6a43'],
    array['pitch_asset_visible(uuid,uuid,uuid,text)','8883bce7d5b83be631020e94f687627654299f28a1988a0cf60583af8c9f4f23'],
    array['pitch_asset_visible_v5(uuid,uuid,uuid,text)','753f952b35f0457faaecaf9d7e71724341884a707b7640e69a8d373a0465ec05'],
    array['pitch_business_data_allowed(uuid,uuid,jsonb)','57b6ed6b05fadc9f8596ee38fadcf78b27285175dadef6f0847a69dac1a8f77b'],
    array['pitch_business_dependencies(uuid,uuid,uuid,text)','23fe41ab3193b55e0766dc196fc8d6fa0b3199a930f80b0ce356715418a61147'],
    array['pitch_business_dependencies_before_client_copy(uuid,uuid,uuid,text)','5ed722eff03f4c8a4dbd64cc401932dea31cf46a730c6135c9b69856b3bbdcc5'],
    array['pitch_client_proposal_material_reason(uuid,uuid,uuid,integer)','a5a16750d5ac22550502a86c7467a74ff8809c1b0e2f4289cf5fe2c43026097c'],
    array['pitch_data_allowed_before_inventory(uuid,uuid,jsonb)','61a86d7bf4a93d08306419b7ffe962965507c0c0e1bf88d0e102f4797be9a899'],
    array['pitch_data_allowed_before_reviewed_proposal(uuid,uuid,jsonb)','3c1d57f7c6bc9af39ad836907998a4938d2b94b19cb41b22128e8aa4a730b215'],
    array['pitch_document_visible(uuid,uuid,uuid)','60b0e7bf20b6ef12d22008945cb47bba9f165337fd7d23f96557ed3a1dff20d7'],
    array['pitch_inventory_authority(uuid,uuid,jsonb)','d0400bbc7e1d29d65a09c60efc00498fedbb5b0dbd97088633ccc8197503614a'],
    array['pitch_inventory_pins_valid(uuid,uuid,jsonb)','a5df173b05dea1210d21dda5866b745c4c2b5eee83349125d7124a7b1d8ce79b'],
    array['pitch_inventory_rows(uuid,jsonb,jsonb,uuid[])','c2a28b79697638c807bcf9745d1658cd1f09b1f443359b2bb9ed59fc1066be3b'],
    array['pitch_inventory_scope_allowed(uuid,uuid,jsonb)','238992716e556b2833fa8f16d77732e77718183e76698c6503751b67d097f71f'],
    array['pitch_media_visible(uuid,uuid,uuid,integer)','5b390c78550e1ae90dc201cfd6fe3159a7f9e0ee7815c1d203d1d7a7e15ddc4b'],
    array['pitch_project_visible(uuid,uuid,uuid,text)','bd4580b24f218adb92ec712c3d5006f569ff770f8d9f922b35539724d3bdc2e2'],
    array['pitch_recovery_asset_visible(uuid,uuid,uuid,integer)','6c1e6d9efc1f2aba47095a3c2ea798530badb8789bc41a53c9c16c05731cf8fe'],
    array['pitch_recovery_documents_visible(uuid,uuid,jsonb)','482e5778a1519d655ac9ba26d51e28f7ea512f199ae385f6aad43f6aef52981e'],
    array['pitch_recovery_media_visible(uuid,uuid,uuid,integer)','a171ab0db6d3a3d17c27135ae4eafcfc23f9653c6f7d21c90908f67294a0ca63'],
    array['pitch_recovery_page_before_inventory(uuid,uuid,public.pitch_project_slides)','f0e7b1501b1c7ffd332a64b55ec8a2e6c14e4f02b955ccfcc4c163a3e2e62f2e'],
    array['pitch_recovery_page_visible(uuid,uuid,public.pitch_project_slides)','24e1c7ada3d60983d4b20dbbbd4de721f110c0a8b955d76bee80c596954e7bd1'],
    array['pitch_recovery_whole_visible(uuid,uuid,uuid,text)','7d1c23a51be0c4cfcaa4c7300807af074ed563b3020735d19aca6e8bdf231ef2'],
    array['pitch_version_visible(uuid,uuid,uuid,integer,text)','43ccb8a3778a35a7deaa2c018effc9cbf1ce79786012c5cff01aff65f4526847'],
    array['pitch_version_visible_before_inventory(uuid,uuid,uuid,integer,text)','b5efd173e801a50c32a6e113f448b9cf661508874dbce3869881711504dcc786'],
    array['pitch_version_visible_v5(uuid,uuid,uuid,integer,text)','5c9eefaaed3bc11d123a99121c5f2202512d11098b972c18186ec3b32eff82a5'],
    array['studio_available_periods(uuid,uuid,uuid,text,text[],text,text[],uuid[],boolean)','b279dbd7bffcce0c685885ce555508b7b03f59346a307349f61fcc90f6877698'],
    array['studio_snapshot_read(uuid,uuid,uuid,text,text[],jsonb,text,text[],uuid[],boolean)','daa7a077ac4b98e306145180e42e59ec869ddae031aa995f7c530c6277044c83']
  ];
  item text[];
  old_path text:=current_setting('search_path');
  names text[]:=array['pitch_access','map_building_visible','ai_query_authority','pitch_query_authority'];
  fn record;
  called text;
  body text;
  signature text;
begin
  perform set_config('search_path','',true);
  foreach item slice 1 in array spec loop names:=array_append(names,split_part(item[1],'(',1)); end loop;
  -- Existing version and dependency checks can recurse. Define fail-closed
  -- signatures first, then install their bodies with full syntax checks on.
  for pass in 1..2 loop
    foreach item slice 1 in array spec loop
      select p.proname,p.prosrc,l.lanname,pg_get_function_arguments(p.oid) args,
        pg_get_function_result(p.oid) result,oidvectortypes(p.proargtypes) argtypes
      into strict fn from pg_proc p join pg_language l on p.prolang=l.oid
      where p.oid=('private.'||item[1])::regprocedure;
      if fn.lanname not in ('sql','plpgsql') or encode(sha256(convert_to(fn.prosrc,'UTF8')),'hex')<>item[2]
        or fn.prosrc ~* '\m(insert|update|delete|merge|truncate|alter|drop|create|notify|nextval|setval)\M'
        then raise exception 'Review changed history dependency %', item[1]; end if;
      signature:=format('private.ih_%s(history_scope jsonb,%s)',fn.proname,fn.args);
      if pass=1 then
        execute format('create or replace function %s returns %s language plpgsql security invoker set search_path='''' as %L',
          signature,fn.result,'begin raise exception ''HISTORY_UNAVAILABLE'' using errcode=''42501''; end');
        execute format('revoke all on function private.ih_%s(jsonb,%s) from public,anon,authenticated,service_role',
          fn.proname,fn.argtypes);
      else
        -- Drop the old temporary JWT changes: map visibility consumes the
        -- verified target context directly. Bind the legacy dynamic check too.
        body:=regexp_replace(fn.prosrc,'perform set_config\(''request\.jwt\.[^;]+;', 'perform null;', 'gi');
        body:=replace(body,'execute ''select private.ai_query_authority($1,$1,$2)'' into authority using p_user,p_session;',
          'authority:=private.ai_query_authority(p_user,p_user,p_session);');
        foreach called in array names loop
          body:=regexp_replace(body,'(public|private)\.'||called||'\s*\(', 'private.ih_'||called||'(history_scope,','g');
        end loop;
        body:=replace(body,'private.ih_ai_query_authority(history_scope,uuid,uuid,uuid)',
          'private.ih_ai_query_authority(jsonb,uuid,uuid,uuid)');
        if body ~* 'set_config\(' then raise exception 'Unexpected request state change in %',item[1]; end if;
        execute format('create or replace function %s returns %s language %I security invoker set search_path='''' as %L',
          signature,fn.result,fn.lanname,body);
      end if;
    end loop;
  end loop;
  perform set_config('search_path',old_path,true);
end $install$;

create or replace function private.ih_drafts(h jsonb,q jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  owner uuid:=(h->>'target')::uuid;
  org text;
  rows jsonb;
begin
  -- Same legacy namespace selection as pitch_v2_draft_scope. A revision-bound
  -- source that the employee could no longer open cannot appear in the index.
  select coalesce((select d.organization_id from public.pitch_v2_drafts d where d.owner_id=owner
    order by (d.organization_id='colliers-china') desc,d.updated_at desc limit 1),'colliers-china') into org;
  if q ? 'id' then
    if q->>'organizationId' is distinct from org then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
    select jsonb_build_object('draft_id',d.draft_id,'revision',d.revision,'updated_at',d.updated_at,'payload',d.payload)
    into rows from public.pitch_v2_drafts d where d.owner_id=owner and d.organization_id=org and d.draft_id=q->>'id'
      and coalesce(d.payload->>'draftAccessRevision','personal') in ('personal',h->>'pitchRevision');
    return jsonb_build_object('organizationId',org,'item',rows);
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at desc,x.draft_id),'[]') into rows from (
    select d.draft_id,d.revision,d.updated_at,d.title from public.pitch_v2_drafts d
      where d.owner_id=owner and d.organization_id=org
        and coalesce(d.payload->>'draftAccessRevision','personal') in ('personal',h->>'pitchRevision')
      order by d.updated_at desc,d.draft_id limit 100
  ) x;
  return jsonb_build_object('organizationId',org,'items',rows);
end $$;

create or replace function private.ih_projects(h jsonb,q jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  owner uuid:=(h->>'target')::uuid;
  sid uuid:=(h->>'session')::uuid;
  pid uuid:=(q->>'projectId')::uuid;
  pg integer:=coalesce((q->>'page')::integer,1);
  project jsonb;
  pages jsonb;
  item jsonb;
begin
  if pid is null then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc),'[]') into pages from (
      select p.id,p.title,p.version,p.state,p.updated_at from public.pitch_projects p
      where p.created_by=owner and not p.is_test_data
        and (q->>'before' is null or p.id<(q->>'before')::uuid)
        and private.ih_pitch_project_visible(h,owner,sid,p.id)
      order by p.id desc limit 51
    ) x;
    return pages;
  end if;
  select jsonb_build_object('id',p.id,'title',p.title,'state',p.state,'version',p.version,'updated_at',p.updated_at)
    into project from public.pitch_projects p
    where p.id=pid and p.created_by=owner and not p.is_test_data
      and private.ih_pitch_project_visible(h,owner,sid,p.id)
      and private.ih_pitch_recovery_whole_visible(h,owner,sid,p.id,'generate')
      and not exists(select from public.pitch_project_slides s where s.project_id=pid
        and private.ih_pitch_recovery_page_visible(h,owner,sid,s) is not true);
  if project is null or pg<1 then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  if q ? 'version' and project->>'version' is distinct from q->>'version'
    then raise exception 'PITCH_CONFLICT' using errcode='23505'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.content->>'title') order by s.position),'[]')
    into pages from public.pitch_project_slides s where s.project_id=pid;
  select jsonb_build_object('id',s.id,'title',s.content->>'title','scene',s.scene,'theme',t.definition,
    'media',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'version',m.version,'storage_path',m.storage_path,
        'mime',m.mime,'sha256',m.sha256,'size_bytes',m.size_bytes))
      from public.pitch_media_assets m where (m.id,m.version) in
        (select cm.id,cm.version from private.pitch_content_media(s.content) cm)
        and private.ih_pitch_media_visible(h,owner,sid,m.id,m.version)),'[]'))
    into item from public.pitch_project_slides s
    join public.pitch_theme_versions t on t.theme_id=s.theme_id and t.version=s.theme_version
    where s.project_id=pid and s.id=(pages->(pg-1)->>'id')::uuid;
  if item is null and (pg<>1 or pages<>'[]'::jsonb) then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  return jsonb_build_object('project',project,'pages',pages,'page',item);
end $$;
revoke all on function private.ih_drafts(jsonb,jsonb),private.ih_projects(jsonb,jsonb)
  from public,anon,authenticated,service_role;

create or replace function public.impersonation_history_read_v1(
  p_admin uuid,p_login uuid,p_session uuid,p_target uuid,p_read text,p_input jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path='' set statement_timeout='12s' as $$
declare
  ctx jsonb:=private.impersonation_target_context_v1(p_admin,p_login,p_session,p_target);
  h jsonb;
  a jsonb;
  pitch boolean:=p_read in ('pitch_query_authority','pitch_history_projects','pitch_history_drafts');
  q record;
  result jsonb;
begin
  if p_target is null or p_target=p_admin or jsonb_typeof(p_input) is distinct from 'object'
    or p_read is null or p_read not in ('ai_query_authority','pitch_query_authority','ai_knowledge_read_passage',
      'ai_query_available_periods','ai_query_snapshot_read','ai_knowledge_access','ai_business_research_snapshot',
      'ai_lease_expiry_leads','ai_lease_research_snapshot','pitch_history_drafts','pitch_history_projects')
    then raise exception 'HISTORY_DENIED' using errcode='42501'; end if;
  h:=jsonb_build_object('session',p_session,'target',p_target,'permissions',ctx,
    'pitchRevision',case when pitch then private.unified_source_revision(p_target,true,ctx->>'role') end);
  a:=private.ih_authority(h,p_target,p_target,p_session,pitch);
  if p_read in ('ai_query_authority','pitch_query_authority') then return a; end if;
  if a->>'allowed' is distinct from 'true' then raise exception 'HISTORY_DENIED' using errcode='42501'; end if;
  select * into q from jsonb_to_record(p_input) as r(
    p_document_id uuid,p_chunk_id uuid,p_expected_source_sha256 text,p_source text,p_plan jsonb,
    p_as_of date,p_months integer,p_submarkets text[],p_industries text[],p_building_ids uuid[],
    p_min_area numeric,p_max_area numeric,p_limit integer,p_permission_revision text,p_fields text[],p_periods jsonb,p_inventory text);
  case p_read
    when 'ai_knowledge_read_passage' then
      result:=private.ih_ai_knowledge_read_passage(h,p_target,p_target,p_session,q.p_document_id,q.p_chunk_id,q.p_expected_source_sha256);
    when 'ai_knowledge_access' then
      -- The legacy knowledge API also supports re-indexing. Reproduce only
      -- the catalog SELECT; never invoke the multipurpose/writable function.
      if p_input#>>'{p_input,action}' is distinct from 'catalog'
        or jsonb_array_length(p_input#>'{p_input,buildingIds}') not between 1 and 8
        then raise exception 'HISTORY_DENIED' using errcode='42501'; end if;
      a:=private.ih_ai_hybrid_authority(h,p_target,p_target,p_session);
      if a is null then return '{"allowed":false}'; end if;
      -- Hybrid document_ids cover material visibility. The regular catalog
      -- additionally denies the entire selection if a building left coverage.
      if exists (
        select from public.building_sales_materials m
        where (p_input#>'{p_input,buildingIds}') ? m.building_id::text and a->'document_ids' ? m.id::text
          and not exists (
            select from public.buildings b where b.id=m.building_id and b.is_active
              and b.tracking_scope='tracked' and b.merged_into_id is null
              and ((a->>'all_buildings')::boolean or a->'building_ids' ? b.id::text)
              and ((a->>'all_submarkets')::boolean or a->'submarkets' ? b.submarket)
          )
      ) then return '{"allowed":false}'; end if;
      select jsonb_build_object('allowed',true,'revision',a->>'permission_revision','documents',
        coalesce(jsonb_agg(jsonb_build_object('id',m.id,'buildingId',m.building_id,'title',m.title,
          'version',private.ai_document_version(m),'sha256',m.source_sha256,'mime',m.mime_type,'size',m.file_size,
          'date',m.document_date,'updatedAt',m.created_at,'online',m.original_location='cloud' and m.storage_path is not null,
          'indexed',exists(select from private.ai_document_indexes i where i.document_id=m.id
            and i.source_version=private.ai_document_version(m) and i.parser_version='local-text/1')) order by m.id),'[]'))
        into result from public.building_sales_materials m
        where (p_input#>'{p_input,buildingIds}') ? m.building_id::text and a->'document_ids' ? m.id::text;
    when 'ai_business_research_snapshot' then
      result:=private.ih_ai_business_research_snapshot(h,p_target,p_target,p_session,q.p_plan);
    when 'ai_lease_research_snapshot' then
      result:=private.ih_ai_lease_research_snapshot(h,p_target,p_target,p_session,coalesce(q.p_source,'live'));
    when 'ai_lease_expiry_leads' then
      result:=private.ih_ai_lease_expiry_leads(h,p_target,p_target,p_session,q.p_as_of,q.p_months,
        q.p_submarkets,q.p_industries,q.p_building_ids,q.p_min_area,q.p_max_area,q.p_limit);
    when 'ai_query_snapshot_read' then
      result:=private.ih_studio_snapshot_read(h,p_target,p_target,p_session,q.p_permission_revision,q.p_fields,
        q.p_periods,q.p_inventory,q.p_submarkets,q.p_building_ids,false);
    when 'ai_query_available_periods' then
      result:=private.ih_studio_available_periods(h,p_target,p_target,p_session,q.p_permission_revision,q.p_fields,
        q.p_inventory,q.p_submarkets,q.p_building_ids,false);
    when 'pitch_history_drafts' then result:=private.ih_drafts(h,p_input);
    when 'pitch_history_projects' then result:=private.ih_projects(h,p_input);
    else raise exception 'HISTORY_DENIED' using errcode='42501';
  end case;
  perform private.impersonation_target_context_v1(p_admin,p_login,p_session,p_target);
  return result;
end $$;
revoke all on function public.impersonation_history_read_v1(uuid,uuid,uuid,uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.impersonation_history_read_v1(uuid,uuid,uuid,uuid,text,jsonb) to service_role;

-- Direct owner policies refer to auth.uid(), i.e. the operator, never the
-- employee. Only the scoped, read-only projections above may show personal
-- data, even when the selected employee is also an administrator.
do $$
declare t regclass;
begin
  for t in select c.oid::regclass from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and c.relrowsecurity and (
      (n.nspname in ('public','private') and left(c.relname,6)='pitch_')
      or (n.nspname='public' and c.relname in
        ('lease_transaction_drafts','quarterly_draft_history','quarterly_submission_provenance',
         'user_roles','audit_operation_receipts','audit_logs')))
  loop
    execute format('drop policy if exists simulation_owner_guard on %s',t);
    execute format('create policy simulation_owner_guard on %s as restrictive for select to authenticated
      using ((select public.impersonation_readonly_v1()) is false)',t);
  end loop;
end $$;

notify pgrst,'reload schema';
commit;
