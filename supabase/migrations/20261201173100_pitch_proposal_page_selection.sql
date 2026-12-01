begin;

create function private.pitch_proposal_page_selection_valid(p_selection jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare
  page_keys jsonb:=p_selection->'pageKeys';
  pagination text:=p_selection->>'paginationFingerprint';
  quoted_keys text;
begin
  if jsonb_typeof(p_selection) is distinct from 'object'
    or jsonb_typeof(page_keys) is distinct from 'array' then return false; end if;
  if p_selection-array['paginationFingerprint','pageKeys','selectionFingerprint']<>'{}'::jsonb
    or jsonb_array_length(page_keys) not between 1 and 50
    or jsonb_typeof(p_selection->'paginationFingerprint') is distinct from 'string'
    or jsonb_typeof(p_selection->'selectionFingerprint') is distinct from 'string'
    or coalesce(pagination,'') !~ '^[a-f0-9]{64}$'
    or coalesce(p_selection->>'selectionFingerprint','') !~ '^[a-f0-9]{64}$'
    or exists(select 1 from jsonb_array_elements_text(page_keys) with ordinality k(key,ordinality)
      where key is null or key !~ '^page-(0[1-9]|[1-4][0-9]|50)$'
        or (ordinality>1 and key<=(page_keys->>((ordinality-2)::integer))))
  then return false; end if;
  -- Keys and fingerprint are bounded ASCII, so this is JSON.stringify's exact byte sequence.
  select string_agg(to_jsonb(key)::text,',' order by ordinality) into quoted_keys
  from jsonb_array_elements_text(page_keys) with ordinality k(key,ordinality);
  return p_selection->>'selectionFingerprint'=encode(sha256(convert_to(
    '["pitch-proposal-pages/1","'||pagination||'",['||quoted_keys||']]', 'UTF8')),'hex');
end $$;

alter function private.pitch_studio_access(uuid,uuid,jsonb) rename to pitch_studio_access_before_page_selection;
create function private.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  op text:=p_input->>'action';
  confirmation jsonb:=p_input->'confirmation';
  generation jsonb:=p_input->'generation';
  outcome jsonb;
  selection jsonb;
  physical_keys jsonb;
  slide_key_map jsonb;
  task private.pitch_workspace_tasks;
begin
  if op in ('workspace_proposal_start','workspace_proposal_lookup') and confirmation?'pageSelection'
    and not private.pitch_proposal_page_selection_valid(confirmation->'pageSelection') then
    raise exception 'PITCH_INVALID' using errcode='22023';
  end if;

  -- The existing task handler takes project/lease locks in order, validates the
  -- token and saves the child and success receipt in this same transaction.
  outcome:=private.pitch_studio_access_before_page_selection(p_actor,p_session,p_input);
  if op is distinct from 'workspace_proposal_complete' then return outcome; end if;

  select * into task from private.pitch_workspace_tasks t
    where t.id=(p_input->>'taskId')::uuid and t.project_id=(p_input->>'projectId')::uuid
      and t.actor_id=p_actor and t.workflow='proposal' and t.state='completed';
  selection:=task.command->'confirmation'->'pageSelection';
  if selection is null and not (generation ?| array['reviewedPageSelection','reviewedPageKeys','reviewedSelectedSlides']) then
    return outcome;
  end if;
  slide_key_map:=generation->'reviewedSelectedSlides';
  if not private.pitch_proposal_page_selection_valid(selection)
    or jsonb_typeof(slide_key_map) is distinct from 'object'
    or generation->'reviewedPageSelection' is distinct from selection
    or generation->'reviewedPageKeys' is distinct from selection->'pageKeys'
    or generation->>'requestKey' is distinct from selection->>'selectionFingerprint'
    or generation->'reviewedPlanId' is distinct from task.command->'confirmation'->'planId'
  then raise exception 'PITCH_CONFLICT' using errcode='23505'; end if;

  -- Validate the persisted order, including a saved market-edition overlay.
  -- Any mismatch rolls back the child, task receipt and audit together.
  select coalesce(jsonb_agg(slide_key_map->s.id::text order by s.position),'[]'::jsonb)
    into physical_keys from public.pitch_project_slides s where s.project_id=task.source_project_id;
  if physical_keys is distinct from selection->'pageKeys'
    or (select count(*) from jsonb_object_keys(slide_key_map))<>jsonb_array_length(physical_keys)
  then raise exception 'PITCH_CONFLICT' using errcode='23505'; end if;
  return outcome;
end $$;

revoke all on function private.pitch_proposal_page_selection_valid(jsonb),
  private.pitch_studio_access_before_page_selection(uuid,uuid,jsonb),private.pitch_studio_access(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
create or replace function public.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.pitch_studio_access(p_actor,p_session,p_input)
$$;
revoke all on function public.pitch_studio_access(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.pitch_studio_access(uuid,uuid,jsonb),private.pitch_studio_access(uuid,uuid,jsonb) to service_role;

commit;
