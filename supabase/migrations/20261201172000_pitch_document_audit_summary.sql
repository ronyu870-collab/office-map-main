begin;

alter function private.pitch_studio_access(uuid,uuid,jsonb) rename to pitch_studio_access_before_document_audit;
create function private.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare authorized jsonb;
begin
  authorized := private.pitch_studio_access_before_document_audit(p_actor,p_session,p_input);
  if p_input->>'action' is distinct from 'workspace_document_bindings'
    or p_input->'includeAuditSummary' is distinct from 'true'::jsonb then
    return authorized;
  end if;

  -- Only enrich rows already authorized by the versioned binding reader.
  -- The redacted action never enters this branch.
  return (
    select coalesce(jsonb_agg(
      case
        when entry.value ? 'snapshot_index' then entry.value || jsonb_build_object(
          'audit_results', (select jsonb_agg(r.value - 'table' - 'sources' order by r.ordinality)
            from jsonb_array_elements(g.snapshots -> ((entry.value->>'snapshot_index')::integer) -> 'results')
              with ordinality r(value, ordinality)))
        when entry.value->>'kind'='query_receipt' then entry.value || jsonb_build_object(
          'audit_summary', (select r.value->'auditSummary'
            from jsonb_array_elements(g.snapshots) s(value)
            cross join lateral jsonb_array_elements(s.value->'results') r(value)
            where s.value->>'id'=entry.value->>'receipt_id' and r.value->>'resultId'=entry.value->>'result_id'
            limit 1))
        else entry.value
      end order by entry.ordinality), '[]'::jsonb)
    from jsonb_array_elements(authorized) with ordinality entry(value, ordinality)
    left join public.pitch_business_generations g on g.project_id=(entry.value->>'generation_id')::uuid
  );
end $$;

revoke all on function private.pitch_studio_access_before_document_audit(uuid,uuid,jsonb),
  private.pitch_studio_access(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create or replace function public.pitch_studio_access(p_actor uuid,p_session uuid,p_input jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.pitch_studio_access(p_actor,p_session,p_input)$$;
revoke all on function public.pitch_studio_access(uuid,uuid,jsonb) from public,anon,authenticated;
-- SECURITY INVOKER requires the caller to execute the current private entry point.
grant execute on function public.pitch_studio_access(uuid,uuid,jsonb),
  private.pitch_studio_access(uuid,uuid,jsonb) to service_role;
commit;
