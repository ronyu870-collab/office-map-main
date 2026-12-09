begin;

-- Keep the existing recipient, session and source checks in the share dispatcher.
-- Both signed-out participant lookups use the same effective grants as Pitch access.
do $$
declare
  definition text:=pg_get_functiondef('private.pitch_studio_access_before_share_email(uuid,uuid,jsonb)'::regprocedure);
  original_join text:='join private.pitch_grants gr on gr.user_id=u.id';
  without_original text:=replace(definition,original_join,'');
begin
  if length(definition)-length(without_original) <> 2*length(original_join) then
    raise exception 'Expected both Classic share grant lookups';
  end if;
  execute replace(definition,original_join,'cross join lateral private.pitch_effective_grants(u.id) gr');
end $$;

revoke all on function private.pitch_studio_access_before_share_email(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;

commit;
