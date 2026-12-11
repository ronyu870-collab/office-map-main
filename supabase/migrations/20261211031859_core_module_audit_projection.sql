-- Project only allowlisted business metadata. Snapshots, sharing identifiers,
-- recipient addresses, configuration, reasons and document text stay private.
create function private.core_pitch_audit_projection() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  event_action text;
  event_outcome text := 'success';
  object_name text;
  object_id text;
  object_table text;
  file_format text;
  pages integer;
  export_id uuid;
  share_status text;
  uuid_pattern constant text := '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
begin
  case new.action
    when 'workspace_share_create', 'workspace_share_v2_create' then event_action := 'PITCH_SHARE_CREATE';
    when 'workspace_share_revoke' then event_action := 'PITCH_SHARE_REVOKE';
    when 'v2_team_slide_save' then event_action := 'PPT_TEAM_SLIDE_MUTATION';
    when 'v2_team_slide_delete' then event_action := 'PPT_TEAM_SLIDE_DELETE';
    when 'export_complete', 'export_reuse', 'export_fail', 'export_timeout' then
      event_action := 'PITCH_EXPORT';
      if new.action in ('export_fail', 'export_timeout') then event_outcome := 'failed'; end if;
      if coalesce(new.after_value->>'exportId', new.target_id) ~* uuid_pattern then
        export_id := coalesce(new.after_value->>'exportId', new.target_id)::uuid;
        select e.project_id::text, e.format, jsonb_array_length(e.slide_versions)
          into object_id, file_format, pages from public.pitch_exports e where e.id = export_id;
      end if;
      object_table := 'pitch_projects';
      object_name := '提案文件';
    when 'asset_save', 'category_save', 'workspace_save', 'business_profile_save',
      'business_recipe_save', 'business_restore', 'library_upload_complete',
      'library_confirm', 'library_document_save', 'library_candidate_commit',
      'library_variant_commit', 'library_merge_commit', 'library_normalize_commit' then
      event_action := 'PITCH_WORKSPACE_MUTATION';
      object_name := '提案模板或素材';
    when 'asset_archive', 'workspace_delete', 'library_asset_archive' then
      event_action := 'PITCH_WORKSPACE_DELETE';
      object_name := '提案草稿或素材';
    else return new;
  end case;

  if event_action in ('PITCH_SHARE_CREATE', 'PITCH_SHARE_REVOKE') then
    object_name := '客户分享链接';
    object_table := 'pitch_projects';
    if new.after_value->>'projectId' ~* uuid_pattern then object_id := new.after_value->>'projectId'; end if;
    share_status := case when event_action = 'PITCH_SHARE_REVOKE' then 'revoked' else 'active' end;
    if new.after_value->>'pageCount' ~ '^[0-9]{1,4}$' then pages := (new.after_value->>'pageCount')::integer; end if;
  elsif event_action in ('PPT_TEAM_SLIDE_MUTATION', 'PPT_TEAM_SLIDE_DELETE') then
    object_name := '团队范例';
    if new.target_id ~* uuid_pattern then object_id := new.target_id; end if;
  elsif event_action in ('PITCH_WORKSPACE_MUTATION', 'PITCH_WORKSPACE_DELETE') and new.target_id ~* uuid_pattern then
    object_id := new.target_id;
    if new.action = 'asset_save' then
      object_table := 'pitch_content_assets';
      if exists (select 1 from public.pitch_content_assets where id = object_id::uuid and state = 'archived')
        and new.before_value->>'state' is distinct from 'archived' then
        event_action := 'PITCH_WORKSPACE_DELETE';
        object_name := '已归档提案素材';
      end if;
    elsif new.action = 'library_document_save' then
      object_table := 'pitch_source_documents';
      if exists (select 1 from public.pitch_source_documents where id = object_id::uuid and state = 'archived') then
        event_action := 'PITCH_WORKSPACE_DELETE';
        object_name := '已归档提案资料';
      end if;
    end if;
  end if;

  insert into public.audit_logs
    (user_id, auth_session_id, request_source, action_type, module, target_table, target_id, target_name, event_id, details)
  values (new.actor_id::text, new.session_id, 'server', event_action,
    case when event_action in ('PPT_TEAM_SLIDE_MUTATION', 'PPT_TEAM_SLIDE_DELETE') then 'ppt-studio' else 'pitch' end,
    object_table, object_id, object_name, 'core-pitch:' || new.id,
    jsonb_strip_nulls(jsonb_build_object('outcome', event_outcome, 'evidence', 'server_confirmed',
      'operation', new.action, 'share_status', share_status, 'format', case when file_format in ('pptx', 'pdf') then file_format end, 'page_count', pages)));
  return new;
end;
$$;

create trigger core_pitch_audit_projection after insert on private.pitch_events
for each row execute function private.core_pitch_audit_projection();

create function private.core_ai_management_audit_projection() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  event_action text;
  object_id uuid;
  object_name text := 'AI 运行配置';
  grant_enabled boolean;
begin
  if new.action = 'grant' then
    event_action := 'AI_GRANT_UPDATE';
    object_id := (new.after_state->>'user_id')::uuid;
    select coalesce(nullif(btrim(r.chinese_name), ''), nullif(btrim(r.full_name), ''))
      into object_name from public.user_roles r where r.user_id = object_id;
    if object_name is null or length(object_name) > 120 or object_name ~ '[[:cntrl:]]|https?://|@' then
      object_name := '用户 AI 权限';
    end if;
    if jsonb_typeof(new.after_state->'enabled') = 'boolean' then grant_enabled := (new.after_state->>'enabled')::boolean; end if;
  elsif new.action in ('publish', 'rollback', 'emergency', 'global', 'alert_rule', 'catalog', 'inherit', 'approve') then
    event_action := 'AI_CONFIG_UPDATE';
  else
    return new;
  end if;
  insert into public.audit_logs
    (user_id, auth_session_id, request_source, action_type, module, target_table, target_id, target_name, event_id, details)
  values (new.actor_id::text, new.session_id, 'server', event_action, 'ai',
    case when object_id is not null then 'user_roles' end, object_id::text, object_name, 'core-ai:' || new.id,
    jsonb_strip_nulls(jsonb_build_object('outcome', 'success', 'evidence', 'server_confirmed', 'operation', new.action,
      'target_name', case when object_id is not null and object_name <> '用户 AI 权限' then object_name end,
      'grant_enabled', grant_enabled)));
  return new;
end;
$$;

create trigger core_ai_management_audit_projection after insert on private.ai_management_events
for each row execute function private.core_ai_management_audit_projection();

revoke all on function private.core_pitch_audit_projection(), private.core_ai_management_audit_projection()
  from public, anon, authenticated, service_role;

-- Keep existing grants and the existing private authority and version checks.
-- A read-only preflight does not write an event.
create or replace function public.ai_knowledge_upsert_chunk_embeddings(
  p_actor uuid, p_effective uuid, p_session uuid, p_document_id uuid,
  p_source_sha256 text, p_source_version text, p_parser_version text, p_embedding_model text, p_chunks jsonb,
  p_expected_permission_revision text, p_expected_classification text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare result jsonb;
begin
  result := private.ai_knowledge_upsert_chunk_embeddings(p_actor, p_effective, p_session, p_document_id,
    p_source_sha256, p_source_version, p_parser_version, p_embedding_model, p_chunks,
    p_expected_permission_revision, p_expected_classification);
  if p_chunks is not null and result->>'allowed' = 'true' then
    insert into public.audit_logs
      (user_id, auth_session_id, request_source, action_type, module, target_table, target_id, target_name, event_id, details)
    values (p_actor::text, p_session, 'server', 'AI_KNOWLEDGE_MUTATION', 'ai', 'building_sales_materials',
      p_document_id::text, '知识库文档', gen_random_uuid()::text,
      jsonb_build_object('outcome', 'success', 'evidence', 'server_confirmed', 'operation', 'index_sync',
        'source_count', (result->>'count')::integer));
  end if;
  return result;
end;
$$;
