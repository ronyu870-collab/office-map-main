begin;

-- The only writer is the verified service endpoint. A packed document has an
-- opaque body, so the endpoint stamps its scope after expanding and validating it.
-- Older opaque documents predate personal saves. Fail closed without data authority.
create or replace function private.pitch_draft_source_visible(document jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  revision text := document->>'draftAccessRevision';
  actor uuid := auth.uid();
  authority jsonb;
begin
  if revision='personal' then return true; end if;
  if revision is null and not (document ? 'format') and
    document::text !~ '"(pinnedBuildingIds|aiEvidence|handoff|projectId|commercialSources|sourceReceipt|sourceRecordId|retrievedEvidence|marketSnapshot|knowledgeHighlights|handoffFingerprint|handoffEvidence|restrictedSource|stackingReference|catalogGenerated|sourceProject|sourceReference|buildingId)"[[:space:]]*:' then
    return true;
  end if;
  if actor is null or current_setting('transaction_read_only')='on'
     or to_regprocedure('private.pitch_query_authority(uuid,uuid,uuid)') is null then return false; end if;
  authority := private.pitch_query_authority(actor,actor,private.pitch_session());
  return coalesce((authority->>'allowed')::boolean
    and (authority->'capabilities') ?& array['query:catalog','export:internal']
    and (revision is null or revision=authority->>'permission_revision'),false);
end $$;
revoke all on function private.pitch_draft_source_visible(jsonb) from public,anon;
grant execute on function private.pitch_draft_source_visible(jsonb) to authenticated;

drop policy if exists pitch_draft_source_guard on public.pitch_v2_drafts;
create policy pitch_draft_source_guard on public.pitch_v2_drafts as restrictive
  for select to authenticated using (private.pitch_draft_source_visible(payload));

-- A VOLATILE invoker RPC uses a POST transaction, allowing the source authority
-- function to take share locks. It cannot bypass the existing owner and org RLS.
create or replace function public.pitch_v2_visible_drafts()
returns setof public.pitch_v2_drafts language sql volatile security invoker set search_path='' as $$
  select * from public.pitch_v2_drafts where owner_id=(select auth.uid())
$$;
revoke all on function public.pitch_v2_visible_drafts() from public,anon;
grant execute on function public.pitch_v2_visible_drafts() to authenticated;
commit;
