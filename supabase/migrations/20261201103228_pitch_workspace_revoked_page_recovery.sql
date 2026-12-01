begin;

-- An owner's fixed private draft stays private after a later version is published.
-- A withdrawn publication cannot fall back to this exception.
create function private.pitch_recovery_pin_state(p_actor uuid,p_asset uuid,p_version integer)
returns boolean language sql set search_path='' as $$
  select exists(select 1 from public.pitch_content_assets a
    join public.pitch_asset_versions v on v.asset_id=a.id and v.version=p_version
    where a.id=p_asset and (
      (a.state='published' and v.state='published') or
      (v.state='draft' and v.visibility='private'
        and a.created_by=p_actor and v.created_by=p_actor and a.imported_from_page is null
        and ((a.state='draft' and a.visibility='private') or
          (a.state='published' and v.version<a.current_version and exists(
            select 1 from public.pitch_asset_versions current_pin
            where current_pin.asset_id=a.id and current_pin.version=a.current_version and current_pin.state='published'
          )))
        and not exists(select 1 from public.pitch_asset_versions prior
          where prior.asset_id=a.id and prior.state in ('published','archived')
            and (a.state='draft' or prior.version<=v.version)))
    ))
$$;

-- Legacy projects may not have an editor state yet. Their direct reads must
-- still apply the same fixed material checks as projects opened in the editor.
create or replace function private.pitch_project_visible(p_user uuid,p_session uuid,p_id uuid,p_cap text default 'read')
returns boolean language sql security definer set search_path='' as $$
  select exists(select 1 from public.pitch_projects p left join public.pitch_workspace_states w on w.project_id=p.id
    where p.id=p_id and p.created_by=p_user and w.deleted_at is null
      and private.pitch_access(p_user,p_session,p.organization_id,p.region,p.city,p.business_line,p_cap)
      and private.pitch_business_dependencies(p_user,p_session,p.id,p_cap)
      and (p_cap<>'client' or not exists(select 1 from jsonb_each(w.page_settings) x where x.value->>'manual'='true'))
      and not exists(select 1 from public.pitch_project_slides s join public.pitch_content_assets a on a.id=s.asset_id
        join public.pitch_asset_versions v on v.asset_id=s.asset_id and v.version=s.asset_version
        where s.project_id=p.id and (not private.pitch_recovery_pin_state(p_user,a.id,v.version)
          or not private.pitch_version_visible(p_user,p_session,s.asset_id,s.asset_version,
            case when p_cap='client' then 'client' else 'generate' end))))
$$;

-- Recovery is an owner-only projection. Keep the ordinary project/RLS contract
-- strict, and never put a revoked slide, workspace context or revision in it.
create function private.pitch_recovery_documents_visible(p_actor uuid,p_session uuid,p_sources jsonb)
returns boolean language sql set search_path='' as $$
  select not exists(select 1 from jsonb_array_elements(p_sources) source
    where (source?'documentId' or source?'pageId') and not exists(
      select 1 from public.pitch_source_documents d
      where d.id=(source->>'documentId')::uuid and d.state<>'archived'
        and (d.valid_from is null or d.valid_from<=current_date)
        and (d.valid_until is null or d.valid_until>=current_date)
        and private.pitch_document_visible(p_actor,p_session,d.id)
        and (not source?'pageId' or exists(select 1 from public.pitch_source_pages sp
          where sp.id=(source->>'pageId')::uuid and sp.document_id=d.id and not sp.hidden))))
$$;

create function private.pitch_recovery_media_visible(p_actor uuid,p_session uuid,p_id uuid,p_version integer)
returns boolean language sql set search_path='' as $$
  select private.pitch_media_visible(p_actor,p_session,p_id,p_version)
    and exists(select 1 from public.pitch_media_assets m
      join public.pitch_source_pages sp on sp.id=m.source_page_id
      join public.pitch_source_documents d on d.id=sp.document_id
      where m.id=p_id and m.version=p_version and d.state<>'archived'
        and (d.valid_from is null or d.valid_from<=current_date)
        and (d.valid_until is null or d.valid_until>=current_date)
        and (not sp.hidden or (d.library_managed and exists(
          select 1 from public.pitch_media_occurrences o
          join public.pitch_source_pages visible_page on visible_page.id=o.page_id
          join public.pitch_content_assets visible_asset on visible_asset.id=visible_page.asset_id
          where (o.media_id,o.media_version)=(m.id,m.version)
            and visible_page.document_id=d.id and not visible_page.hidden
            and visible_asset.state='published' and visible_asset.visibility='organization'
        ))))
$$;

create function private.pitch_recovery_asset_visible(p_actor uuid,p_session uuid,p_asset uuid,p_version integer)
returns boolean language sql set search_path='' as $$
  select exists(select 1 from public.pitch_content_assets a
    join public.pitch_asset_versions v on v.asset_id=a.id and v.version=p_version
    where a.id=p_asset and private.pitch_recovery_pin_state(p_actor,a.id,v.version)
      and private.pitch_version_visible(p_actor,p_session,a.id,v.version,'generate')
      and private.pitch_recovery_documents_visible(p_actor,p_session,v.content->'sources')
      and not exists(select 1 from private.pitch_content_media(v.content) m
        where not private.pitch_recovery_media_visible(p_actor,p_session,m.id,m.version)))
$$;

create function private.pitch_recovery_page_visible(p_actor uuid,p_session uuid,p_slide public.pitch_project_slides)
returns boolean language sql set search_path='' as $$
  select private.pitch_recovery_asset_visible(p_actor,p_session,p_slide.asset_id,p_slide.asset_version)
    and private.pitch_recovery_documents_visible(p_actor,p_session,p_slide.content->'sources')
    and not exists(select 1
      from jsonb_array_elements(private.pitch_delivery_dependencies(p_slide,false)->'media') m
      where not private.pitch_recovery_media_visible(p_actor,p_session,(m->>'id')::uuid,(m->>'version')::integer))
$$;

create function private.pitch_recovery_whole_visible(p_actor uuid,p_session uuid,p_id uuid,p_cap text)
returns boolean language sql set search_path='' as $$
  select private.pitch_business_dependencies(p_actor,p_session,p_id,p_cap)
    and not exists(select 1 from public.pitch_business_generations g
      cross join lateral jsonb_array_elements(g.bindings) b
      where g.project_id=p_id and not private.pitch_recovery_asset_visible(p_actor,p_session,(b->>'id')::uuid,(b->>'version')::integer))
$$;

-- RLS must not hand out raw slide payloads. Use the active JWT identity here
-- and keep the existing service-only material receipt projection independent.
create function private.pitch_project_slides_readable(p_id uuid)
returns boolean language sql security definer set search_path='' as $$
  select private.pitch_project_visible(auth.uid(),private.pitch_session(),p_id)
    and private.pitch_recovery_whole_visible(auth.uid(),private.pitch_session(),p_id,'generate')
    and not exists(select 1 from public.pitch_project_slides s where s.project_id=p_id
      and not private.pitch_recovery_page_visible(auth.uid(),private.pitch_session(),s))
$$;
alter policy pitch_project_slides_read on public.pitch_project_slides
  using(private.pitch_project_slides_readable(project_id));

-- Require the original project's scope and a still-published fixed library
-- version. Generated assets can carry whole-document dependencies.
create function private.pitch_recovery_replacement(p_actor uuid,p_session uuid,p_project public.pitch_projects,p_asset uuid,p_version integer)
returns boolean language sql set search_path='' as $$
  select exists(select 1 from public.pitch_content_assets a
    join public.pitch_asset_versions v on v.asset_id=a.id and v.version=p_version
    where a.id=p_asset and a.generated_project_id is null and a.state='published' and v.state='published'
      and (a.organization_id,a.region,a.city,a.business_line)=
        (p_project.organization_id,p_project.region,p_project.city,p_project.business_line)
      and private.pitch_recovery_asset_visible(p_actor,p_session,p_asset,p_version))
$$;

-- Delivery decisions must still reject draft/withdrawn pins even when the
-- author could maintain them in the material library.
alter function private.pitch_delivery_dependencies(public.pitch_project_slides,boolean)
  rename to pitch_delivery_dependencies_before_page_recovery;
create function private.pitch_delivery_dependencies(s public.pitch_project_slides, manual boolean)
returns jsonb language sql stable set search_path='' as $$
  select private.pitch_delivery_dependencies_before_page_recovery(s,manual)||jsonb_build_object('documents',
    coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('documentId',source->'documentId','pageId',source->'pageId')) order by ordinal)
      from jsonb_array_elements(s.content->'sources') with ordinality refs(source,ordinal)
      where source?'documentId' or source?'pageId'),'[]'::jsonb))
$$;

alter function private.pitch_delivery_blockers(uuid,uuid,text,jsonb) rename to pitch_delivery_blockers_before_page_recovery;
create function private.pitch_delivery_blockers(p_actor uuid,p_session uuid,audience text,dependencies jsonb)
returns text[] language plpgsql security definer set search_path='' as $$
declare reasons text[];
begin
  reasons:=private.pitch_delivery_blockers_before_page_recovery(p_actor,p_session,audience,dependencies);
  if not ('source_permission'=any(reasons)) and (
    not private.pitch_recovery_asset_visible(p_actor,p_session,(dependencies->>'assetId')::uuid,(dependencies->>'assetVersion')::integer)
    or not private.pitch_recovery_documents_visible(p_actor,p_session,dependencies->'documents')
  ) then reasons:=array_append(reasons,'source_permission');end if;
  if not ('media_permission'=any(reasons)) and exists(
    select 1 from jsonb_array_elements(dependencies->'media') m
    where not private.pitch_recovery_media_visible(p_actor,p_session,(m->>'id')::uuid,(m->>'version')::integer)
  ) then reasons:=array_append(reasons,'media_permission');end if;
  return reasons;
end $$;

alter function private.pitch_studio_access(uuid,uuid,jsonb) rename to pitch_studio_access_before_page_recovery;
create function private.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare
  op text:=p_input->>'action';
  pid uuid:=(p_input->>'projectId')::uuid;
  sid uuid;
  aid uuid;
  fixed_version integer;
  position_cursor integer:=0;
  p public.pitch_projects;
  w public.pitch_workspace_states;
  target public.pitch_project_slides;
  survivor public.pitch_project_slides;
  replacement public.pitch_asset_versions;
  theme jsonb;
  scene_json jsonb;
  content_json jsonb;
  dependencies jsonb;
  page_media jsonb;
  result jsonb;
  whole_valid boolean;
  pages_missing boolean;
  replacement_allowed boolean;
  audience text;
begin
  if op='workspace_list' then
    perform private.pitch_studio_access_before_page_recovery(p_actor,p_session,'{"action":"catalog"}');
    if not private.pitch_access(p_actor,p_session,null,null,null,null,'read') then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
    return coalesce((select jsonb_agg(to_jsonb(item) order by item.updated_at desc,item.id) from (
      select p.id,p.title,p.version,p.state,p.updated_at,p.is_test_data,w.deleted_at,
        (select count(*) from public.pitch_project_slides s where s.project_id=p.id) page_count,
        w.deleted_at is null
          and private.pitch_access(p_actor,p_session,p.organization_id,p.region,p.city,p.business_line,'generate')
          and (not private.pitch_project_visible(p_actor,p_session,p.id)
            or not private.pitch_recovery_whole_visible(p_actor,p_session,p.id,'generate')
            or exists(select 1 from public.pitch_project_slides s where s.project_id=p.id
              and not private.pitch_recovery_page_visible(p_actor,p_session,s))) recovery_required
      from public.pitch_projects p
      left join public.pitch_workspace_states w on w.project_id=p.id
      where p.created_by=p_actor and private.pitch_access(p_actor,p_session,p.organization_id,p.region,p.city,p.business_line,'read')
        and not exists(select 1 from private.pitch_workspace_tasks t where t.source_project_id=p.id
          and (t.workflow<>'proposal' or t.state<>'completed'
            or not private.pitch_project_visible(p_actor,p_session,p.id) and (
              w.deleted_at is not null
              or not private.pitch_access(p_actor,p_session,p.organization_id,p.region,p.city,p.business_line,'generate'))))
        and (case p_input->>'filter' when 'deleted' then w.deleted_at is not null
          when 'archived' then p.state='archived' and w.deleted_at is null
          else p.state<>'archived' and w.deleted_at is null end)
        and (coalesce(p_input->>'q','')='' or strpos(lower(p.title),lower(p_input->>'q'))>0)
      order by p.updated_at desc,p.id limit 31 offset least(10000,coalesce((p_input->>'offset')::integer,0))
    ) item),'[]'::jsonb);
  end if;

  -- Ready delivery files have a per-file permission manifest rechecked by
  -- document delivery. Other paths still depend on the live whole draft.
  if op in ('export_prepare','export_context','export_verify','export_complete','export_download')
    and not (op='export_download' and exists(
      select 1 from public.pitch_exports e where e.project_id=pid and e.id=(p_input->>'exportId')::uuid
        and e.created_by=p_actor and e.state='ready' and e.render_options->>'pipeline'='delivery/1'
        and jsonb_array_length(e.authorization_snapshot)>0
        and jsonb_array_length(e.authorization_snapshot)=jsonb_array_length(e.slide_versions)
    )) then
    audience:=coalesce((select e.audience from public.pitch_exports e where e.id=(p_input->>'exportId')::uuid
      and e.project_id=pid and e.created_by=p_actor),p_input->>'audience');
    if exists(select 1 from public.pitch_projects d where d.id=pid and d.created_by=p_actor)
      and not private.pitch_recovery_whole_visible(p_actor,p_session,pid,case when audience='client' then 'client' else 'generate' end) then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
  end if;

  if op='workspace_document_bindings_redacted' then
    select * into p from public.pitch_projects where id=pid and created_by=p_actor for share;
    if p.id is null or not private.pitch_project_visible(p_actor,p_session,pid,'generate')
      or not private.pitch_recovery_whole_visible(p_actor,p_session,pid,'generate') then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
    result:=private.pitch_studio_access_before_page_recovery(p_actor,p_session,jsonb_build_object(
      'action','workspace_document_bindings','projectId',pid,'expectedVersion',p.version,'includeMaterialReceipts',true
    ));
    return jsonb_build_object('projectVersion',p.version,'materials',coalesce((
      select jsonb_agg(case when private.pitch_recovery_page_visible(p_actor,p_session,s)
        then r||'{"visuals":[]}'::jsonb else jsonb_build_object(
        'kind','material_receipt','slideId',s.id,'asset',r->'asset',
        'documents','[]'::jsonb,'media','[]'::jsonb,'visuals','[]'::jsonb
      ) end order by s.position)
      from jsonb_array_elements(result) r
      join public.pitch_project_slides s on s.id=(r->>'slideId')::uuid and s.project_id=pid
      where r->>'kind'='material_receipt'
        and private.pitch_recovery_documents_visible(p_actor,p_session,s.content->'sources')
        and exists(select 1 from public.pitch_asset_versions v where (v.asset_id,v.version)=(s.asset_id,s.asset_version)
          and private.pitch_recovery_documents_visible(p_actor,p_session,v.content->'sources'))
    ),'[]'::jsonb));
  end if;

  if op='workspace_save' then
    select * into p from public.pitch_projects where id=pid and created_by=p_actor for update;
    if p.id is null or not private.pitch_project_visible(p_actor,p_session,pid,'generate') then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
    if p.version is distinct from (p_input->>'expectedVersion')::integer then
      raise exception 'PITCH_CONFLICT' using errcode='23505';
    end if;
    if exists(select 1 from jsonb_array_elements(p_input->'slides') s
      where not private.pitch_recovery_page_visible(p_actor,p_session,
        jsonb_populate_record(null::public.pitch_project_slides,jsonb_build_object(
          'asset_id',s->'assetId','asset_version',s->'assetVersion','content',s->'content','scene',s->'scene'
        )))
    ) then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  end if;

  if (op in ('workspace_get','get_project','preview_context')
    or (op='workspace_document_bindings' and p_input->'includeMaterialReceipts'='true'::jsonb)) and exists(
    select 1 from public.pitch_projects d left join public.pitch_workspace_states w0 on d.id=w0.project_id
    where d.id=pid and d.created_by=p_actor and w0.deleted_at is null
      and private.pitch_access(p_actor,p_session,d.organization_id,d.region,d.city,d.business_line,'generate')
      and (not private.pitch_recovery_whole_visible(p_actor,p_session,pid,'generate')
        or exists(select 1 from public.pitch_project_slides s where s.project_id=pid
          and not private.pitch_recovery_page_visible(p_actor,p_session,s)))
  ) then raise exception 'PITCH_DENIED' using errcode='42501';end if;

  if op is null or op not in ('workspace_recovery','workspace_recovery_preview','workspace_recovery_assets','workspace_recovery_asset','workspace_recovery_repair') then
    return private.pitch_studio_access_before_page_recovery(p_actor,p_session,p_input);
  end if;

  if op='workspace_recovery_repair' then
    select * into p from public.pitch_projects where id=pid and created_by=p_actor for update;
  else
    select * into p from public.pitch_projects where id=pid and created_by=p_actor for share;
  end if;
  select * into w from public.pitch_workspace_states where project_id=pid;
  if p.id is null or w.deleted_at is not null
    or not private.pitch_access(p_actor,p_session,p.organization_id,p.region,p.city,p.business_line,'generate')
    or exists(select 1 from private.pitch_workspace_tasks t where t.source_project_id=p.id
      and (t.workflow<>'proposal' or t.state<>'completed')) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  if op<>'workspace_recovery' and p.version is distinct from (p_input->>'expectedVersion')::integer then
    raise exception 'PITCH_CONFLICT' using errcode='23505';
  end if;
  whole_valid:=private.pitch_recovery_whole_visible(p_actor,p_session,pid,'generate');
  -- Client copies have a stricter admission path, including case redaction.
  -- Recovering a page must never inject raw material into that copy.
  replacement_allowed:=not exists(select 1 from public.pitch_business_generations g
    where g.project_id=pid and g.parameters->>'clientProposal'='client-proposal/1');
  if whole_valid then
    pages_missing:=exists(select 1 from public.pitch_project_slides s where s.project_id=pid
      and not private.pitch_recovery_page_visible(p_actor,p_session,s));
  end if;
  if op='workspace_recovery' then
    return jsonb_build_object('projectId',p.id,'version',p.version,'title',p.title,'replacementAllowed',replacement_allowed,
      'status',case when not whole_valid then 'blocked' when pages_missing then 'repair' else 'resolved' end,
      'pages',case when whole_valid and pages_missing then (
        select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'position',s.position,
          'available',private.pitch_recovery_page_visible(p_actor,p_session,s)) order by s.position),'[]'::jsonb)
        from public.pitch_project_slides s where s.project_id=pid
      ) else '[]'::jsonb end);
  end if;
  if not whole_valid or not pages_missing then raise exception 'PITCH_DENIED' using errcode='42501';end if;

  sid:=(p_input->>'slideId')::uuid;
  select * into target from public.pitch_project_slides where project_id=pid and id=sid;
  if target.id is null then raise exception 'PITCH_DENIED' using errcode='42501';end if;

  if op='workspace_recovery_preview' then
    if not private.pitch_recovery_page_visible(p_actor,p_session,target) then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
    if p_input->>'verify'='true' then return '{}'::jsonb;end if;
    dependencies:=private.pitch_delivery_dependencies(target,false);
    select definition into theme from public.pitch_theme_versions where theme_id=target.theme_id and version=target.theme_version;
    select coalesce(jsonb_agg(to_jsonb(m)),'[]'::jsonb) into page_media from public.pitch_media_assets m
      where (m.id,m.version) in (select (ref->>'id')::uuid,(ref->>'version')::integer
        from jsonb_array_elements(dependencies->'media') ref);
    return jsonb_build_object('position',target.position,'scene',target.scene,'theme',theme,
      'content',target.content,'media',page_media);
  end if;
  if private.pitch_recovery_page_visible(p_actor,p_session,target) then
    raise exception 'PITCH_CONFLICT' using errcode='23505';
  end if;
  if not replacement_allowed and (op in ('workspace_recovery_asset','workspace_recovery_assets') or p_input->>'mode'='replace') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  if op='workspace_recovery_assets' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'version',a.current_version,
      'name',coalesce(a.names->>(w.context->>'language'),a.names->>'zh',a.names->>'en',a.names->>(select key from jsonb_each(a.names) limit 1)))
      order by a.updated_at desc,a.id) from (
      select a.id,a.current_version,a.names,a.updated_at from public.pitch_content_assets a
      where (a.organization_id,a.region,a.city,a.business_line)=(p.organization_id,p.region,p.city,p.business_line)
        and a.state='published' and a.generated_project_id is null
        and (coalesce(p_input->>'q','')='' or exists(select 1 from jsonb_each_text(a.names) n
          where strpos(lower(n.value),lower(p_input->>'q'))>0))
        and private.pitch_recovery_replacement(p_actor,p_session,p,a.id,a.current_version)
      order by a.updated_at desc,a.id limit 30
    ) a),'[]'::jsonb);
  end if;

  if op='workspace_recovery_asset' or p_input->>'mode'='replace' then
    aid:=(p_input->>'assetId')::uuid;
    fixed_version:=(p_input->>'assetVersion')::integer;
    if op='workspace_recovery_repair' then
      -- Hold the publication rows through the write as well as rechecking the
      -- permissions on the fixed version supplied to the renderer.
      perform 1 from public.pitch_content_assets where id=aid for share;
      select * into replacement from public.pitch_asset_versions where asset_id=aid and version=fixed_version for share;
    else
      select * into replacement from public.pitch_asset_versions where asset_id=aid and version=fixed_version;
    end if;
    if not private.pitch_recovery_replacement(p_actor,p_session,p,aid,fixed_version) then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
    content_json:=replacement.content;
    if op='workspace_recovery_asset' then
      select coalesce(jsonb_agg(to_jsonb(m)),'[]') into page_media from public.pitch_media_assets m
        where (m.id,m.version) in (select r.id,r.version from private.pitch_content_media(content_json) r);
      select definition into theme from public.pitch_theme_versions where theme_id=p.theme_id and version=p.theme_version;
      return jsonb_build_object('position',target.position,'content',content_json,'theme',theme,'media',page_media);
    end if;
    scene_json:=p_input->'scene';
    if scene_json->>'themeId' is distinct from p.theme_id or scene_json->>'themeVersion' is distinct from p.theme_version::text
      or scene_json->>'protocol' is distinct from 'colliers-pitch/1' then raise exception 'PITCH_INVALID';end if;
  elsif p_input->>'mode' is distinct from 'remove' then
    raise exception 'PITCH_INVALID';
  end if;

  if w.project_id is null then
    insert into public.pitch_workspace_states(project_id) values(pid) returning * into w;
  end if;
  insert into private.pitch_workspace_revisions(project_id,version,snapshot)
    values(pid,p.version,jsonb_build_object('project',to_jsonb(p),'workspace',to_jsonb(w),
      'slides',(select coalesce(jsonb_agg(to_jsonb(s) order by s.position),'[]') from public.pitch_project_slides s where s.project_id=pid)))
    on conflict do nothing;
  delete from private.pitch_workspace_revisions where project_id=pid and version not in(
    select version from private.pitch_workspace_revisions where project_id=pid order by version desc limit 30);

  if p_input->>'mode'='replace' then
    update public.pitch_project_slides set asset_id=aid,asset_version=fixed_version,
      template_id='studio-content',template_version=1,layout_id=scene_json->>'layoutId',layout_version=(scene_json->>'layoutVersion')::integer,
      theme_id=p.theme_id,theme_version=p.theme_version,content=replacement.content,scene=scene_json,
      source_snapshot=replacement.content->'sources',version=p.version+1,updated_by=p_actor,updated_at=now()
      where id=sid;
  else
    delete from public.pitch_project_slides where id=sid;
  end if;

  for survivor in select * from public.pitch_project_slides where project_id=pid order by position loop
    position_cursor:=position_cursor+1;
    if survivor.position=position_cursor then continue;end if;
    select definition into theme from public.pitch_theme_versions where theme_id=survivor.theme_id and version=survivor.theme_version;
    select coalesce(jsonb_agg(case when e->>'kind'='text' and e->>'purpose'='footer'
      then jsonb_set(e,'{text}',to_jsonb(concat_ws(' · ',nullif(theme->'footer'->>'label',''),
        case when theme->'footer'->>'pageNumber'='true' then position_cursor::text end))) else e end order by ordinal),'[]')
      into scene_json from jsonb_array_elements(survivor.scene->'elements') with ordinality items(e,ordinal);
    update public.pitch_project_slides s set position=position_cursor,version=p.version+1,
      scene=jsonb_set(s.scene,'{elements}',scene_json),updated_at=now(),updated_by=p_actor where s.id=survivor.id;
  end loop;
  update public.pitch_workspace_states set page_settings=page_settings-sid::text,
    active_slide=case when active_slide=sid and p_input->>'mode'='remove' then (
      select id from public.pitch_project_slides where project_id=pid
      order by abs(position-target.position),position limit 1) else active_slide end where project_id=pid;
  update public.pitch_projects set version=version+1,updated_by=p_actor,updated_at=now(),
    is_test_data=exists(select 1 from public.pitch_project_slides s where s.project_id=pid and s.content->>'isTestData'='true') where id=pid;
  insert into private.pitch_events(actor_id,session_id,action,target_id,before_value,after_value)
    values(p_actor,p_session,'workspace_recovery_'||(p_input->>'mode'),pid::text,
      jsonb_build_object('version',p.version,'slideId',sid,'position',target.position),
      jsonb_strip_nulls(jsonb_build_object('version',p.version+1,'assetId',aid,'assetVersion',fixed_version)));
  result:=private.pitch_studio_access(p_actor,p_session,jsonb_build_object('action','workspace_recovery','projectId',pid));
  return result;
end $$;

revoke all on function private.pitch_recovery_pin_state(uuid,uuid,integer),
  private.pitch_recovery_documents_visible(uuid,uuid,jsonb),
  private.pitch_recovery_media_visible(uuid,uuid,uuid,integer),
  private.pitch_recovery_asset_visible(uuid,uuid,uuid,integer),
  private.pitch_recovery_page_visible(uuid,uuid,public.pitch_project_slides),
  private.pitch_recovery_whole_visible(uuid,uuid,uuid,text),private.pitch_project_slides_readable(uuid),
  private.pitch_recovery_replacement(uuid,uuid,public.pitch_projects,uuid,integer),
  private.pitch_delivery_dependencies(public.pitch_project_slides,boolean),
  private.pitch_delivery_dependencies_before_page_recovery(public.pitch_project_slides,boolean),
  private.pitch_delivery_blockers_before_page_recovery(uuid,uuid,text,jsonb),
  private.pitch_delivery_blockers(uuid,uuid,text,jsonb),
  private.pitch_studio_access_before_page_recovery(uuid,uuid,jsonb),
  private.pitch_studio_access(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create or replace function public.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.pitch_studio_access(p_actor,p_session,p_input)$$;
grant execute on function private.pitch_studio_access(uuid,uuid,jsonb) to service_role;
grant execute on function private.pitch_project_slides_readable(uuid) to authenticated;
commit;
