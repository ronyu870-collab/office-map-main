begin;

-- Preserve application access before removing implicit grants inherited by
-- read-only roles. Do not add these SECURITY DEFINERs to the backup allowlist.
grant execute on function private.ledger_source_v1(), private.pitch_personal_org(uuid,uuid)
  to authenticated, anon, service_role;
revoke execute on function private.ledger_source_v1(), private.pitch_personal_org(uuid,uuid)
  from public;

-- Some pg_cron builds give every role DELETE on the extension's run log.
-- A BYPASSRLS backup login would inherit a write capability. Narrow only
-- the PUBLIC grant on the actual extension member, preserving explicit ACLs.
do $$
begin
  if exists(
    select from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      join pg_catalog.pg_depend d on d.objid=c.oid and d.classid='pg_class'::regclass
        and d.refclassid='pg_extension'::regclass and d.deptype='e'
      join pg_catalog.pg_extension e on e.oid=d.refobjid
      cross join lateral pg_catalog.aclexplode(c.relacl) a
    where e.extname='pg_cron' and n.nspname='cron' and c.relname='job_run_details'
      and a.grantee=0 and a.privilege_type='DELETE'
  ) then
    if not has_table_privilege(current_user,'cron.job_run_details','DELETE WITH GRANT OPTION') then
      raise exception 'The pg_cron owner must revoke DELETE on cron.job_run_details from PUBLIC before backup verification';
    end if;
    revoke delete on cron.job_run_details from public;
  end if;
end $$;

commit;
