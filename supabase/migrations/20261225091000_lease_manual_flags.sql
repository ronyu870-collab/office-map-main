alter table public.lease_transactions
  add column if not exists is_manual_building boolean not null default false,
  add column if not exists is_manual_old_building boolean not null default false;
grant insert(is_manual_building,is_manual_old_building) on public.lease_transactions to authenticated;

-- Append columns to the invoker view without changing the historical UNION projection.
create or replace view public.lease_transactions_active_v1 with (security_invoker=true) as
  select * from public.lease_transactions where record_status='active';

-- Preserve the installed revision, actor, versioning, receipt and audit logic.
do $$
declare
  original text:=pg_get_functiondef('private.change_lease_version_v1(text,uuid,timestamptz,jsonb,text,text)'::regprocedure);
  patched text;
begin
  if strpos(original,'''is_manual_building''')=0 then
    patched:=replace(original,'''is_effective_rent_estimated'',''relocation_area_change''',
      '''is_effective_rent_estimated'',''is_manual_building'',''is_manual_old_building'',''relocation_area_change''');
    if patched=original then raise exception 'LEASE_REVISION_ALLOWLIST_NOT_FOUND'; end if;
    execute patched;
  end if;
end $$;
