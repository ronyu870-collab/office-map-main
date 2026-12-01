-- A client copy is composed of approved fixed library versions without market snapshots.
begin;

create function private.pitch_client_proposal_material_reason(
  p_actor uuid,p_session uuid,p_asset uuid,p_version integer
) returns text language plpgsql security definer set search_path='' as $$
declare
  asset public.pitch_content_assets;
  content jsonb;
  profile jsonb;
  category text;
begin
  select * into asset from public.pitch_content_assets where id=p_asset;
  select v.content into content from public.pitch_asset_versions v where v.asset_id=p_asset and v.version=p_version;
  if asset.id is null or asset.generated_project_id is not null
    or not private.pitch_version_visible(p_actor,p_session,p_asset,p_version,'generate')
    or not private.pitch_version_visible(p_actor,p_session,p_asset,p_version,'client') then
    return 'not_approved';
  end if;
  if content->>'locale' !~ '^zh(-|$)' then return 'language'; end if;
  select bp.profile into profile from public.pitch_business_profiles bp where bp.asset_id=p_asset and bp.asset_version=p_version;
  select c.system_code into category from public.pitch_asset_categories c where c.id=asset.category_id;
  if profile->>'kind'='case' or category='case' or exists(
    select 1 from jsonb_array_elements(content->'blocks') b where b->>'kind'='case'
  ) then
    if profile->>'kind' is distinct from 'case' or profile->>'displayApproved' is distinct from 'true'
      or coalesce(profile->>'disclosureMode','') not in ('named','anonymous')
      or profile->'display'->'sources' is distinct from content->'sources'
      or profile->'display'->>'dataAsOf' is distinct from content->>'dataAsOf'
      or profile->'display'->>'locale' is distinct from content->>'locale'
      or profile->'display'->>'isTestData' is distinct from 'false'
      or (profile->>'disclosureMode'='anonymous' and (
        nullif(profile->>'internalClientName','') is null or
        position(lower(normalize(profile->>'internalClientName', NFKC)) in
          lower(normalize((profile->'display'-'sources')::text, NFKC)))>0 or
        exists(select 1 from private.pitch_content_media(profile->'display'))
      )) then return 'case_review'; end if;
    content:=profile->'display'||jsonb_build_object('disclosure',content->>'disclosure');
  end if;
  if content->>'disclosure' is distinct from 'client_approved' or content->>'isTestData' is distinct from 'false'
    or jsonb_array_length(content->'sources')=0 then return 'not_approved'; end if;
  if exists(select 1 from jsonb_array_elements(content->'sources') s where s->>'kind'='synthetic' or s?'visual')
    or exists(select 1 from jsonb_array_elements(content->'blocks') b where b->>'kind'='map') then
    return 'unverified';
  end if;
  if not private.pitch_recovery_documents_visible(p_actor,p_session,content->'sources') or exists (
    select 1 from jsonb_array_elements(content->'sources') s
    where s?'documentId' and not exists (
      select 1 from public.pitch_source_documents d where d.id=(s->>'documentId')::uuid
      and s->>'version'=d.version::text and s->>'sha256'=d.sha256
      and d.state='published' and d.allow_client_export and not d.is_test_data
      and (d.valid_from is null or d.valid_from<=current_date) and (d.valid_until is null or d.valid_until>=current_date)
      and private.pitch_document_visible(p_actor,p_session,d.id)
    )
  ) then return 'unverified'; end if;
  if exists (
    select 1 from private.pitch_content_media(content) pin where not exists (
      select 1 from public.pitch_media_assets m
      join public.pitch_source_pages sp on sp.id=m.source_page_id
      join public.pitch_source_documents d on d.id=sp.document_id
      where (m.id,m.version)=(pin.id,pin.version)
      and m.state='published' and d.state='published'
      and d.allow_client_export and not d.is_test_data
      and (d.valid_from is null or d.valid_from<=current_date) and (d.valid_until is null or d.valid_until>=current_date)
      and private.pitch_recovery_media_visible(p_actor,p_session,m.id,m.version)
    )
  ) then return 'media'; end if;
  return null;
end $$;

-- Apply the extra source rules on every client export or download of these copies.
alter function private.pitch_business_dependencies(uuid,uuid,uuid,text) rename to pitch_business_dependencies_before_client_copy;
create function private.pitch_business_dependencies(p_user uuid,p_session uuid,p_project uuid,p_cap text default 'read')
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.pitch_business_dependencies_before_client_copy(p_user,p_session,p_project,p_cap) then return false; end if;
  if p_cap is distinct from 'client' then return true; end if;
  return not exists (
    select 1 from public.pitch_business_generations g
    cross join lateral jsonb_array_elements(g.bindings) b
    where g.project_id=p_project and g.parameters->>'clientProposal'='client-proposal/1'
      and private.pitch_client_proposal_material_reason(p_user,p_session,(b->>'id')::uuid,(b->>'version')::integer) is not null
  );
end $$;

-- Return a committed receipt only for the same request and live client rights.
create function private.pitch_client_proposal_saved(
  p_actor uuid,p_session uuid,p_parent uuid,p_child uuid,p_request_key text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare child public.pitch_projects; generation public.pitch_business_generations;
begin
  select * into child from public.pitch_projects where id=p_child for share;
  if not found then return 'null'::jsonb; end if;
  if child.created_by is distinct from p_actor then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  select * into generation from public.pitch_business_generations where project_id=p_child;
  if child.parent_project_id is distinct from p_parent or generation.created_by is distinct from p_actor
    or generation.parameters->>'clientProposal' is distinct from 'client-proposal/1'
    or generation.request_key is distinct from p_request_key then
    raise exception 'PITCH_CONFLICT' using errcode='23505';
  end if;
  if not private.pitch_access(p_actor,p_session,child.organization_id,child.region,child.city,child.business_line,'client')
    or not private.pitch_project_visible(p_actor,p_session,p_child,'generate')
    or not private.pitch_recovery_whole_visible(p_actor,p_session,p_child,'client')
    or exists(select 1 from public.pitch_project_slides s where s.project_id=p_child
      and not private.pitch_recovery_page_visible(p_actor,p_session,s)) then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  return jsonb_build_object('projectId',p_child);
end $$;

alter function private.pitch_studio_access(uuid,uuid,jsonb) rename to pitch_studio_access_before_client_copy;
create function private.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text:=p_input->>'action';
  parent public.pitch_projects;
  target uuid;
  pin jsonb;
  asset public.pitch_content_assets;
  result jsonb;
  scope jsonb;
  material jsonb;
  version_row public.pitch_asset_versions;
  profile jsonb;
  content jsonb;
begin
  if coalesce(op,'') not in ('client_proposal_materials','client_proposal_asset','client_proposal_lookup') and not
    (coalesce(op,'')='business_generate_commit' and p_input?'clientProposal') then
    return private.pitch_studio_access_before_client_copy(p_actor,p_session,p_input);
  end if;
  target:=coalesce((p_input->>'parentProjectId')::uuid,(p_input->>'projectId')::uuid);
  select * into parent from public.pitch_projects where id=target and created_by=p_actor;
  if parent.id is null or exists(select 1 from public.pitch_workspace_states w where project_id=target and deleted_at is not null)
    or not private.pitch_access(p_actor,p_session,parent.organization_id,parent.region,parent.city,parent.business_line,'client') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  scope:=jsonb_build_object('organizationId',parent.organization_id,'region',parent.region,'city',parent.city,'businessLine',parent.business_line);
  if op='client_proposal_lookup' then
    return private.pitch_client_proposal_saved(p_actor,p_session,target,(p_input->>'childId')::uuid,p_input->>'requestKey');
  end if;
  if op='client_proposal_materials' then
    return jsonb_build_object('scope',scope,'projectVersion',parent.version,'materials',coalesce((
      select jsonb_agg(jsonb_build_object('id',x.id,'version',x.version,'sha256',x.sha256,'title',
        case when x.reason is null then coalesce(x.display_title,x.title) end,'reason',x.reason) order by x.id desc)
      from (
        select a.id,v.version,v.sha256,v.content->>'title' title,
          case when bp.profile->>'kind'='case' then bp.profile->'display'->>'title' end display_title,
          private.pitch_client_proposal_material_reason(p_actor,p_session,a.id,v.version) reason
        from public.pitch_content_assets a
        join public.pitch_asset_versions v on v.asset_id=a.id and v.version=a.current_version
        left join public.pitch_business_profiles bp on bp.asset_id=a.id and bp.asset_version=v.version
        where (a.organization_id,a.region,a.city,a.business_line)=(parent.organization_id,parent.region,parent.city,parent.business_line)
          and a.generated_project_id is null and a.state<>'archived'
          and (p_input->>'before' is null or a.id<(p_input->>'before')::uuid)
          and private.pitch_version_visible(p_actor,p_session,a.id,v.version)
        order by a.id desc limit 21
      ) x
    ),'[]'));
  end if;

  if op='client_proposal_asset' then
    select * into asset from public.pitch_content_assets where id=(p_input->>'assetId')::uuid;
    if asset.id is null or (asset.organization_id,asset.region,asset.city,asset.business_line) is distinct from
      (parent.organization_id,parent.region,parent.city,parent.business_line)
      or private.pitch_client_proposal_material_reason(p_actor,p_session,asset.id,asset.current_version) is not null then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
    select * into version_row from public.pitch_asset_versions where asset_id=asset.id and version=asset.current_version;
    if version_row.version is distinct from (p_input->>'version')::integer
      or version_row.sha256 is distinct from p_input->>'sha256' then raise exception 'PITCH_CONFLICT' using errcode='23505'; end if;
    select bp.profile into profile from public.pitch_business_profiles bp where bp.asset_id=asset.id and bp.asset_version=version_row.version;
    content:=case when profile->>'kind'='case' then profile->'display' else version_row.content end;
    return jsonb_build_object('scope',scope,'projectVersion',parent.version,'themeId',parent.theme_id,'themeVersion',parent.theme_version,
      'content',version_row.content,'caseProfile',case when profile->>'kind'='case' then profile end,'media',coalesce((
        select jsonb_agg(to_jsonb(m)) from public.pitch_media_assets m
        join private.pitch_content_media(content) pm on (m.id,m.version)=(pm.id,pm.version)
      ),'[]'));
  end if;

  if p_input->>'clientProposal' is distinct from 'client-proposal/1' or p_input->'scope' is distinct from scope
    or p_input->>'language' is distinct from 'zh' or not p_input?'expectedParentVersion'
    or p_input ?| array['proposalContext','quarterCorrection','editionSave','stackingHandoff'] or
    p_input->'snapshots' is distinct from '[]'::jsonb or p_input->'recipes' is distinct from '[]'::jsonb
    or jsonb_typeof(p_input->'bindings') is distinct from 'array'
    or jsonb_array_length(p_input->'bindings') not between 1 and 20 then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;
  -- Keep the same lock order as the underlying generation commit.
  perform pg_advisory_xact_lock(hashtextextended(p_input->>'projectId',0));
  select * into parent from public.pitch_projects where id=target and created_by=p_actor for share;
  if parent.id is null or exists(select 1 from public.pitch_workspace_states w where project_id=target and deleted_at is not null)
    or not private.pitch_access(p_actor,p_session,parent.organization_id,parent.region,parent.city,parent.business_line,'client') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  result:=private.pitch_client_proposal_saved(p_actor,p_session,target,(p_input->>'projectId')::uuid,p_input->>'requestKey');
  if result is distinct from 'null'::jsonb then return result; end if;
  if parent.version is distinct from (p_input->>'expectedParentVersion')::integer then
    raise exception 'PITCH_CONFLICT' using errcode='23505';
  end if;
  for pin in select value from jsonb_array_elements(p_input->'bindings') order by value->>'id' loop
    select * into asset from public.pitch_content_assets where id=(pin->>'id')::uuid for share;
    if asset.id is null or (asset.organization_id,asset.region,asset.city,asset.business_line) is distinct from
      (parent.organization_id,parent.region,parent.city,parent.business_line) then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
    select * into version_row from public.pitch_asset_versions where asset_id=asset.id and version=(pin->>'version')::integer for share;
    if version_row.version is distinct from asset.current_version or version_row.sha256 is distinct from pin->>'sha256' then
      raise exception 'PITCH_CONFLICT' using errcode='23505';
    end if;
    if private.pitch_client_proposal_material_reason(p_actor,p_session,asset.id,version_row.version) is not null then
      raise exception 'PITCH_DENIED' using errcode='42501';
    end if;
  end loop;
  result:=private.pitch_studio_access_before_client_copy(p_actor,p_session,p_input);
  insert into public.pitch_workspace_states(project_id,active_slide)
  select project_id,id from public.pitch_project_slides where project_id=(result->>'projectId')::uuid and position=1
  on conflict(project_id) do nothing;
  material:=private.pitch_studio_access_before_client_copy(p_actor,p_session,jsonb_build_object(
    'action','export_eligibility','audience','client','projectId',result->>'projectId'
  ));
  if material->>'audienceAllowed' is distinct from 'true' or jsonb_array_length(material->'pages')=0 or exists(
    select 1 from jsonb_array_elements(material->'pages') p where jsonb_array_length(p->'reasons')>0
  ) then raise exception 'PITCH_DENIED' using errcode='42501'; end if;
  return result;
end $$;

revoke all on function private.pitch_client_proposal_material_reason(uuid,uuid,uuid,integer),
  private.pitch_client_proposal_saved(uuid,uuid,uuid,uuid,text),
  private.pitch_business_dependencies_before_client_copy(uuid,uuid,uuid,text),
  private.pitch_business_dependencies(uuid,uuid,uuid,text),
  private.pitch_studio_access_before_client_copy(uuid,uuid,jsonb),
  private.pitch_studio_access(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create or replace function public.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.pitch_studio_access(p_actor,p_session,p_input)$$;
grant execute on function private.pitch_studio_access(uuid,uuid,jsonb) to service_role;
commit;
