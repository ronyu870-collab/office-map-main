begin;

create function public.update_submarket_cover(
  p_market text, p_previous_path text, p_next_path text,
  p_sha256 text, p_bytes integer, p_width integer, p_height integer
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous_path text;
begin
  select cover_storage_path into strict previous_path
  from public.map_submarket_profiles where submarket = p_market for update;

  if previous_path is not distinct from p_next_path then
    return false;
  end if;
  if previous_path is distinct from p_previous_path then
    raise exception 'Cover changed concurrently. Reload the profile and retry.' using errcode = '40001';
  end if;

  update public.map_submarket_profiles
  set cover_storage_path = p_next_path where submarket = p_market;

  insert into public.audit_logs
    (user_id, request_source, action_type, module, target_table, target_id, target_name, details, old_values, new_values)
  values (
    'tool:chatgpt_submarket_research', 'server', 'ADMIN_DATA_OPERATION', 'map', 'map_submarket_profiles', p_market, p_market,
    jsonb_build_object('operation', 'update_submarket_cover', 'sha256', p_sha256, 'bytes', p_bytes, 'width', p_width, 'height', p_height),
    jsonb_build_object('cover_storage_path', previous_path), jsonb_build_object('cover_storage_path', p_next_path)
  );
  return true;
end;
$$;

revoke all on function public.update_submarket_cover(text, text, text, text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.update_submarket_cover(text, text, text, text, integer, integer, integer)
  to service_role;
notify pgrst, 'reload schema';

commit;
