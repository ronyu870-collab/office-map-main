begin;

-- Preserve application access before removing implicit grants inherited by
-- read-only roles. Do not add these SECURITY DEFINERs to the backup allowlist.
grant execute on function private.ledger_source_v1(), private.pitch_personal_org(uuid,uuid)
  to authenticated, anon, service_role;
revoke execute on function private.ledger_source_v1(), private.pitch_personal_org(uuid,uuid)
  from public;

-- REVOKE can leave inherited grants intact. Check the effective permissions,
-- including an explicit grant to the backup login if it already exists.
do $definers$
declare
  backup_id oid := to_regrole('colliers_backup');
  target regprocedure;
begin
  if backup_id is not null then
    revoke execute on function private.ledger_source_v1(), private.pitch_personal_org(uuid,uuid)
      from colliers_backup;
  end if;
  foreach target in array array['private.ledger_source_v1()'::regprocedure,
      'private.pitch_personal_org(uuid,uuid)'::regprocedure] loop
    if exists(select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where p.oid=target and a.grantee=0 and a.privilege_type='EXECUTE')
      or not has_function_privilege('authenticated',target,'EXECUTE')
      or not has_function_privilege('anon',target,'EXECUTE')
      or not has_function_privilege('service_role',target,'EXECUTE')
      or (backup_id is not null and has_function_privilege(backup_id,target,'EXECUTE')) then
      raise exception 'BACKUP_DEFINER_ACL_MISMATCH: %',target;
    end if;
  end loop;
end $definers$;

-- Only touch the actual extension log if the backup login can delete from it.
-- A hosted migration role need not own pg_cron. The independent backup
-- preflight must still reject the login until the owner removes that grant.
do $cron_log$
declare
  backup_id oid := to_regrole('colliers_backup');
  log_id oid;
  guidance constant text := '请在 Supabase 托管控制台 SQL Editor 中由 pg_cron 所有者执行 REVOKE DELETE ON cron.job_run_details FROM PUBLIC, colliers_backup; 核查继承授权并重新运行备份权限预检，通过前暂停备份。';
begin
  if backup_id is null then return; end if;
  select c.oid into log_id from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    join pg_depend d on d.objid=c.oid and d.classid='pg_class'::regclass
      and d.refclassid='pg_extension'::regclass and d.deptype='e'
    join pg_extension e on e.oid=d.refobjid
    where e.extname='pg_cron' and n.nspname='cron' and c.relname='job_run_details';
  if log_id is null or not has_table_privilege(backup_id,log_id,'DELETE') then return; end if;
  if not has_table_privilege(current_user,log_id,'DELETE WITH GRANT OPTION') then
    raise warning '当前角色无权撤销 colliers_backup 对 cron.job_run_details 的 DELETE 权限。%', guidance;
    return;
  end if;
  begin
    revoke delete on cron.job_run_details from public, colliers_backup;
  exception when insufficient_privilege then
    raise warning '托管扩展限制了撤权，colliers_backup 仍可能拥有 DELETE 权限。%', guidance;
    return;
  end;
  if has_table_privilege(backup_id,log_id,'DELETE') then
    raise exception 'colliers_backup 仍拥有 cron.job_run_details 的 DELETE 权限。%', guidance;
  end if;
end $cron_log$;

commit;
