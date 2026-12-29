-- Preserve existing drafts as full edits. The budget editor owns a separate, versioned draft.
begin;

alter table private.ai_control_drafts add column if not exists scope text not null default 'full'
  check (scope in ('full','budget'));
create unique index if not exists ai_control_drafts_actor_scope on private.ai_control_drafts(actor_id,scope);

create or replace function private.ai_control_manage(p_actor uuid,p_session uuid,p_action text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' set statement_timeout='5s' as $$
declare caps text[]; s private.ai_control_state; v private.ai_control_versions; draft private.ai_control_drafts;
  live private.ai_control_versions; requested_scope text := coalesce(p_input->>'scope', 'full');
  patch jsonb; mode_name text;
  config jsonb; models jsonb; reason text; before_state jsonb; selected uuid; needed text; admission_count int;
begin
  caps:=private.ai_management_authority(p_actor,p_session);
  if caps is null then return jsonb_build_object('allowed',false);end if;
  needed:=case p_action when 'read' then 'operations:read' when 'history' then 'operations:read'
    when 'draft' then 'models:write' when 'publish' then 'models:write' when 'rollback' then 'models:write'
    when 'emergency' then 'emergency:write' else null end;
  if needed is null or not (needed=any(caps) or p_action='read' and cardinality(caps)>0
    or p_action='history' and ('models:write'=any(caps) or 'budgets:write'=any(caps))
    or requested_scope='budget' and p_action in ('draft','publish') and 'budgets:write'=any(caps)) then return jsonb_build_object('allowed',false);end if;
  -- Legacy budget clients sent an entire routing config without a scope or
  -- draft version. Even a dual-role operator must explicitly choose the draft.
  if (p_action in ('draft','publish') and (p_input->>'scope') is null)
    or (p_action='draft' and not (p_input ? 'expectedDraftId'))
    or requested_scope not in ('full','budget') or (p_input ? 'scope' and p_input->>'scope' is null)
     or (requested_scope='budget' and (p_action not in ('draft','publish') or not 'budgets:write'=any(caps)))
     then return jsonb_build_object('allowed',false); end if;
  if p_action='read' and p_input->>'admit'='true' then
    insert into private.ai_management_windows(actor_id,starts_at,requests) values(p_actor,date_trunc('minute',clock_timestamp()),1)
      on conflict(actor_id) do update set starts_at=excluded.starts_at,requests=case when private.ai_management_windows.starts_at=excluded.starts_at then private.ai_management_windows.requests+1 else 1 end returning requests into admission_count;
    if admission_count>60 then return jsonb_build_object('allowed',false,'reason','rate_limit');end if;
  end if;
  if p_action in ('read','history') then
    select * into s from private.ai_control_state where singleton for share;
  else
    select * into s from private.ai_control_state where singleton for update;
  end if;
  if p_action='read' then
    select * into v from private.ai_control_versions where version=s.version;
    select coalesce(jsonb_agg(definition order by id),'[]') into models from private.ai_model_catalog;
    return jsonb_build_object('allowed',true,'capabilities',caps,'state',to_jsonb(s),'config',v.config,'models',models,
      'globalControl',(select jsonb_build_object('enabled',enabled,'revision',revision) from private.ai_query_control where singleton),
      'drafts',coalesce((select jsonb_agg(to_jsonb(d)) from private.ai_control_drafts d
        where d.actor_id=p_actor and d.scope='full'),'[]'),
      'budgetDraft',(select to_jsonb(d) from private.ai_control_drafts d where d.actor_id=p_actor and d.scope='budget'));
  elsif p_action='history' then
    return jsonb_build_object('allowed',true,'versions',coalesce((select jsonb_agg(to_jsonb(x)) from
      (select h.version,h.created_at,h.actor_id,h.reason,h.restored_from,h.config from private.ai_control_versions h order by h.created_at desc,h.version desc limit 50) x),'[]'));
  end if;
  if (p_input->>'expectedRevision')::uuid is distinct from s.revision then return jsonb_build_object('allowed',true,'conflict',true);end if;
  before_state:=to_jsonb(s);
  if p_action in ('draft','publish','rollback') then
    -- The state lock binds every comparison and the immutable snapshot to the same revision.
    select * into live from private.ai_control_versions where version=s.version;
    if requested_scope='budget' and live.version is null then
      return jsonb_build_object('allowed',false);
    end if;
    if p_action='draft' then
      if (p_input->>'expectedDraftId')::uuid is distinct from
        (select d.id from private.ai_control_drafts d where d.actor_id=p_actor and d.scope=requested_scope) then
        return jsonb_build_object('allowed',true,'conflict',true);
      end if;
      if requested_scope='budget' then
        -- Accept only a budget and the three per-request limits. Never copy routes from a draft.
        patch:=p_input->'config';
        if (p_input - array['expectedRevision','expectedDraftId','scope','config']) <> '{}'::jsonb
          or jsonb_typeof(patch) is distinct from 'object'
          or (patch - array['budget','modes']) <> '{}'::jsonb
          or jsonb_typeof(patch->'budget') is distinct from 'object'
          or jsonb_typeof(patch->'modes') is distinct from 'object'
          or ((patch->'modes') - array['quick','professional','deep']) <> '{}'::jsonb
          then return jsonb_build_object('allowed',false); end if;
        config:=jsonb_set(live.config,'{budget}',patch->'budget',false);
        foreach mode_name in array array['quick','professional','deep'] loop
          if jsonb_typeof(patch->'modes'->mode_name) is distinct from 'object'
            or ((patch->'modes'->mode_name) - 'limits') <> '{}'::jsonb
            or jsonb_typeof(patch->'modes'->mode_name->'limits') is distinct from 'object'
            then return jsonb_build_object('allowed',false); end if;
          config:=jsonb_set(config,array['modes',mode_name,'limits'],patch->'modes'->mode_name->'limits',false);
        end loop;
      else
        config:=p_input->'config';
      end if;
    elsif p_action='publish' then
      if requested_scope='budget' and (p_input - array['scope','draftId','expectedRevision','reason']) <> '{}'::jsonb then
        return jsonb_build_object('allowed',false);
      end if;
      select * into draft from private.ai_control_drafts
        where id=(p_input->>'draftId')::uuid and actor_id=p_actor and scope=requested_scope for update;
      if not found or draft.base_revision<>s.revision then return jsonb_build_object('allowed',true,'conflict',true);end if;
      config:=draft.config;
    else
      select * into v from private.ai_control_versions where version=(p_input->>'version')::uuid;
      if not found then raise exception using errcode='22023',message='version not found';end if;
      config:=v.config;selected:=v.version;
    end if;

    -- Even operators holding both grants cannot publish a cross-scope or altered budget draft.
    if requested_scope='budget' then
      if live.version is null
        or (config - 'budget' #- '{modes,quick,limits}' #- '{modes,professional,limits}' #- '{modes,deep,limits}')
          is distinct from
           (live.config - 'budget' #- '{modes,quick,limits}' #- '{modes,professional,limits}' #- '{modes,deep,limits}')
        then return jsonb_build_object('allowed',false);end if;
    end if;
    if not 'budgets:write'=any(caps) then
      if live.version is null or config->'budget' is distinct from live.config->'budget'
        or exists(select 1 from jsonb_each(config->'modes') m where m.value->'limits' is distinct from live.config->'modes'->m.key->'limits')
        then return jsonb_build_object('allowed',false);end if;
    end if;
    -- Check current approvals, including on rollback. Budget changes retain the published model snapshots.
    models:=private.ai_control_validate(config);
    if requested_scope='budget' then models:=live.models;end if;
    if p_action='draft' then
      insert into private.ai_control_drafts(id,actor_id,scope,base_revision,config)
        values(gen_random_uuid(),p_actor,requested_scope,s.revision,config)
      on conflict (actor_id,scope) do update set id=excluded.id,base_revision=excluded.base_revision,
        config=excluded.config,updated_at=excluded.updated_at returning * into draft;
      return jsonb_build_object('allowed',true,'draft',to_jsonb(draft));
    end if;
    reason:=p_input->>'reason';
    insert into private.ai_control_versions(config,models,actor_id,session_id,reason,restored_from)
      values(config,models,p_actor,p_session,reason,selected) returning * into v;
    update private.ai_control_state set version=v.version,revision=gen_random_uuid(),changed_at=clock_timestamp() where singleton returning * into s;
    if p_action='publish' then delete from private.ai_control_drafts where id=draft.id;end if;
  elsif p_action='emergency' then
    reason:=p_input->>'reason';
    if p_input->>'paused' not in ('true','false') or jsonb_typeof(p_input->'disabledProviders') is distinct from 'array'
      or jsonb_typeof(p_input->'disabledModels') is distinct from 'array' then raise exception using errcode='22023',message='invalid emergency state';end if;
    update private.ai_control_state set paused=(p_input->>'paused')::boolean,
      disabled_providers=array(select jsonb_array_elements_text(p_input->'disabledProviders')),
      disabled_models=array(select jsonb_array_elements_text(p_input->'disabledModels')),
      revision=gen_random_uuid(),changed_at=clock_timestamp() where singleton returning * into s;
  end if;
  insert into private.ai_management_events(actor_id,session_id,action,reason,before_state,after_state)
    values(p_actor,p_session,p_action,reason,before_state,to_jsonb(s));
  return jsonb_build_object('allowed',true,'state',to_jsonb(s));
end $$;

revoke all on function private.ai_control_manage(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function private.ai_control_manage(uuid,uuid,text,jsonb) to service_role;

commit;
