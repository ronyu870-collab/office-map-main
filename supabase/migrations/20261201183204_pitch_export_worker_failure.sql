begin;

alter function private.pitch_studio_access(uuid,uuid,jsonb) rename to pitch_studio_access_before_export_failure;
create function private.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  artifact public.pitch_exports;
  job public.pitch_jobs;
  worker uuid;
  failure text;
begin
  if p_input->>'action' is distinct from 'export_fail' then
    return private.pitch_studio_access_before_export_failure(p_actor,p_session,p_input);
  end if;

  select * into artifact from public.pitch_exports e
    where e.id=(p_input->>'exportId')::uuid and e.project_id=(p_input->>'projectId')::uuid
      and e.created_by=p_actor and e.render_options->>'pipeline'='delivery/1'
    for update;
  if not found then
    return private.pitch_studio_access_before_export_failure(p_actor,p_session,p_input);
  end if;

  -- The service worker can only record failure, even after its live grants or
  -- session expired. A different worker cannot fail a running receipt.
  worker:=(p_input->>'workerToken')::uuid;
  if worker is null or p_session is null
    or (p_input?'audience' and artifact.audience is distinct from p_input->>'audience') then
    raise exception 'PITCH_DENIED' using errcode='42501';
  end if;
  if artifact.state<>'pending' then return jsonb_build_object('state',artifact.state); end if;

  select * into job from public.pitch_jobs j
    where j.id=artifact.job_id and j.project_id=artifact.project_id
      and j.created_by=p_actor and j.kind='export'
    for update;
  if not found or not (
    (job.state='running' and job.worker_token is not distinct from worker)
    or (job.state='queued' and job.worker_token is null and (p_input->'beforeClaim'='true'::jsonb) is true)
  ) then
    raise exception 'PITCH_CONFLICT' using errcode='23505';
  end if;
  failure:=case when p_input->>'errorCode' ~ '^PITCH_[A-Z_]{1,94}$'
    then p_input->>'errorCode' else 'PITCH_EXPORT_FAILED' end;
  update public.pitch_exports set state='failed' where id=artifact.id;
  update public.pitch_jobs set state='failed',error_code=failure,updated_at=now() where id=job.id;
  insert into private.pitch_ai_events(id,actor_id,event,project_id)
    values(gen_random_uuid(),p_actor,'export_failed',artifact.project_id);
  insert into private.pitch_events(actor_id,session_id,action,target_id,after_value)
    values(p_actor,p_session,'export_fail',artifact.id::text,jsonb_build_object('state','failed','error_code',failure));
  return '{"state":"failed"}';
end $$;

revoke all on function private.pitch_studio_access_before_export_failure(uuid,uuid,jsonb),
  private.pitch_studio_access(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create or replace function public.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.pitch_studio_access(p_actor,p_session,p_input)$$;
grant execute on function private.pitch_studio_access(uuid,uuid,jsonb) to service_role;

commit;
