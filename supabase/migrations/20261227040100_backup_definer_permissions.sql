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
  reason text := '撤权后仍存在其他授权';
  commands text;
begin
  if backup_id is null then return; end if;
  select c.oid into log_id from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    join pg_depend d on d.objid=c.oid and d.classid='pg_class'::regclass
      and d.refclassid='pg_extension'::regclass and d.deptype='e'
    join pg_extension e on e.oid=d.refobjid
    where e.extname='pg_cron' and n.nspname='cron' and c.relname='job_run_details';
  if log_id is null or not has_table_privilege(backup_id,log_id,'DELETE') then return; end if;
  if has_table_privilege(current_user,log_id,'DELETE WITH GRANT OPTION') then
    begin
      revoke delete on cron.job_run_details from public, colliers_backup;
    exception when insufficient_privilege or dependent_objects_still_exist then
      reason := '托管扩展或下游授权限制了撤权';
    end;
  else
    reason := '当前角色无权撤销该授权';
  end if;
  if not has_table_privilege(backup_id,log_id,'DELETE') then return; end if;

  -- REVOKE only removes grants made by the issuing grantor. Report each
  -- remaining source, without rolling back the two strict definer fixes.
  select string_agg(format('请由授权方 %I 执行 REVOKE DELETE ON cron.job_run_details FROM %s;',
           pg_get_userbyid(a.grantor),
           case when a.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(a.grantee)) end),
           ' ' order by a.grantor,a.grantee)
    into commands
    from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.oid=log_id and a.privilege_type='DELETE'
      and (a.grantee=0 or a.grantee=backup_id or pg_has_role(backup_id,nullif(a.grantee,0::oid),'USAGE'));
  raise warning 'colliers_backup 仍拥有 cron.job_run_details 的 DELETE 权限（%）。请在 Supabase 托管控制台 SQL Editor 核对授权。% 检查继承授权并重新运行备份权限预检，通过前暂停备份。',
    reason,coalesce(commands,'请联系托管方核查表所有权和继承权限。');
end $cron_log$;

commit;
