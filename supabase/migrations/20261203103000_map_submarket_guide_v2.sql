do $$
declare
  research_check record;
begin
  for research_check in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attname = 'research'
    where c.conrelid = 'public.map_submarket_profiles'::regclass
      and c.contype = 'c' and a.attnum = any(c.conkey)
      and pg_get_expr(c.conbin, c.conrelid) like '%version%'
      and pg_get_expr(c.conbin, c.conrelid) like '%octet_length%'
  loop
    execute format('alter table public.map_submarket_profiles drop constraint %I', research_check.conname);
  end loop;

  alter table public.map_submarket_profiles
    add constraint map_submarket_profiles_research_versions_check
    check (research is null or (
      jsonb_typeof(research) = 'object'
      and coalesce(research->'version' in ('1'::jsonb, '2'::jsonb), false)
      and (research->>'market') is not distinct from submarket
      and octet_length(research::text) <= 80000
    ));
end
$$;

notify pgrst, 'reload schema';
