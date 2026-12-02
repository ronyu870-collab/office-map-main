begin;

alter function private.pitch_studio_access(uuid,uuid,jsonb) rename to pitch_studio_access_before_queued_export_failure;
create function private.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  pid uuid;
  job_id uuid;
begin
  if p_input->>'action'='export_fail' and p_input->'beforeClaim'='true'::jsonb then
    pid:=(p_input->>'projectId')::uuid;
    -- Match the delivery lock order: project, then export, then job.
    perform 1 from public.pitch_projects p where p.id=pid and p.created_by=p_actor for share;
    if found then
      select e.job_id into job_id from public.pitch_exports e
        where e.id=(p_input->>'exportId')::uuid and e.project_id=pid and e.created_by=p_actor
          and e.state='pending' and e.render_options->>'pipeline'='delivery/1'
        for update;

      -- Read the job after taking the export lock so a committed claim with
      -- a lost response can still be settled using its worker token.
      if found and exists(select 1 from public.pitch_jobs j where j.id=job_id and j.state='queued') then
        perform private.pitch_studio_access_before_queued_export_failure(
          p_actor,p_session,p_input||'{"action":"export_status"}'::jsonb
        );
      end if;
    end if;
  end if;
  return private.pitch_studio_access_before_queued_export_failure(p_actor,p_session,p_input);
end $$;

revoke all on function private.pitch_studio_access_before_queued_export_failure(uuid,uuid,jsonb),
  private.pitch_studio_access(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create or replace function public.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.pitch_studio_access(p_actor,p_session,p_input)$$;
grant execute on function private.pitch_studio_access(uuid,uuid,jsonb) to service_role;

commit;
