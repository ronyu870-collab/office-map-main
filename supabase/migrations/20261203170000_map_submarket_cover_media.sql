alter table public.map_submarket_profiles
  add column if not exists cover_storage_path text null;

do $$
begin
  alter table public.map_submarket_profiles
    drop constraint if exists map_submarket_profiles_cover_storage_path_check,
    add constraint map_submarket_profiles_cover_storage_path_check
    check (cover_storage_path is null or cover_storage_path ~ '^submarket-covers/v1/[a-z0-9-]+/[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(jpg|jpeg|png|webp)$');
end
$$;

notify pgrst, 'reload schema';
