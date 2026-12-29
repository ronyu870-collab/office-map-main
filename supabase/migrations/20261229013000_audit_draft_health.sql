begin;
set local lock_timeout='75ms';
-- Reuse the existing pending receipt index on upgraded installations.
create index if not exists audit_operation_pending_idx on public.audit_operation_receipts(created_at) where state='pending';
-- Dead letters require manual intervention. They never age the live queue.
create or replace function private.audit_outbox_health() returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
   'pending',count(*) filter(where dead_lettered_at is null),
   'retrying',count(*) filter(where dead_lettered_at is null and attempts>0),
   'dead_letter_count',count(*) filter(where dead_lettered_at is not null),
   'oldest',min(occurred_at) filter(where dead_lettered_at is null),
   'oldest_pending_age_seconds',case when count(*) filter(where dead_lettered_at is null)>0 then
      greatest(0,floor(extract(epoch from now()-min(occurred_at) filter(where dead_lettered_at is null))))::bigint end)
 from private.audit_outbox where processed_at is null
$$;
revoke all on function private.audit_outbox_health() from public,anon,authenticated,service_role;

-- Existing health window and authentication drilldowns stay compatible with older clients.
-- Debounce saves are intentionally absent from the main audit feed.
create or replace function public.admin_audit_health() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; auth_summary jsonb;
begin
 if (select auth.uid()) is null or (select private.is_admin()) is not true then raise exception 'forbidden' using errcode='42501'; end if;
 insert into public.audit_storage_observations(day,bytes,estimated_rows)
 select (now() at time zone 'UTC')::date,pg_total_relation_size('public.audit_logs'),greatest(0,reltuples::bigint) from pg_class where oid='public.audit_logs'::regclass
 on conflict(day) do nothing;
 if to_regclass('auth.audit_log_entries') is not null then
   execute $query$with sample as (
    select payload::jsonb from auth.audit_log_entries where created_at>=now()-interval '15 minutes' order by created_at desc limit 1000
   ) select jsonb_build_object('window','latest_1000_within_15m','inspected',count(*),'failed_logins',count(*) filter(where private.is_failed_audit_login(payload))) from sample$query$ into auth_summary;
 end if;
 with recent as materialized (
   select action_type,user_id,actor_kind,request_source,occurred_at,created_at,target_table,target_id,
    coalesce(operation_id,details->>'operation_id') as op,
    coalesce(audit_outcome,case
      when error_message is not null then 'failed'
      when action_type='ACCESS_DENIED' then 'denied'
      else coalesce(details->>'business_outcome',details->>'outcome') end) as outcome,
    action_type in ('DB_DELETE','DATA_DELETE','DELETE_PROJECT','OSS_BATCH_DELETE','OSS_DELETE','DELETE_FILE','DELETE_NOTICE',
     'DELETE_USER','BUILDING_DELETE','LEASE_TRANSACTION_DELETE','METRICS_DELETE','QUARTERLY_RECORD_DELETE',
     'PPT_TEAM_SLIDE_DELETE','PITCH_WORKSPACE_DELETE','DEV_PLAN_DELETE') as is_delete,
    action_type in ('EXPORT_DATA','EXPORT_LEASE_TRANSACTIONS','EXPORT_BACKUP','EXPORT_MAP_DATA','EXPORT_REPORT','EXPORT_TABLE',
     'EXPORT_CHART','EXPORT_BUILDING_COMPARISON','AUDIT_EXPORT','AI_AUDIT_EXPORT','OSS_FILE_DOWNLOAD',
     'SALES_MATERIAL_DOWNLOAD','BUILDING_PHOTO_DOWNLOAD','STACKING_PLAN_EXPORT','STACKING_PLAN_ORIGINAL_DOWNLOAD',
     'PPT_STUDIO_EXPORT','PITCH_EXPORT','RESEARCH_REPORT_EXPORT','AI_ARTIFACT_DOWNLOAD') as is_export
   from public.audit_logs where occurred_at>=now()-interval '24 hours' order by occurred_at desc,id desc limit 1000
 ), summary as (
   select count(*) as inspected,count(*) filter(where outcome in ('failed','partial')) as failures,
    count(*) filter(where actor_kind='unknown') as unknown_actors,
    count(*) filter(where outcome='denied') as denied,
    count(*) filter(where is_delete) as deletes,
    count(*) filter(where is_export) as exports,
    count(*) filter(where is_delete and occurred_at >= now()-interval '15 minutes') as recent_deletes,
    count(*) filter(where is_export and occurred_at >= now()-interval '15 minutes') as recent_exports,
    max(created_at) as last_write,percentile_cont(0.95) within group(order by greatest(0,extract(epoch from(created_at-occurred_at))*1000)) as lag_p95_ms
   from recent
 )
 select jsonb_build_object('window','latest_1000_within_24h','sampled_at',now(),'summary',to_jsonb(summary),
   'auth',auth_summary,
   'drafts',jsonb_build_object(
     'open_conflicts',(select count(*) from private.workspace_draft_conflicts where resolved_at is null),
     'pending_files',(select count(*) from private.workspace_draft_files where completed_at is null and created_at<now()-interval '1 hour'),
     'denied_24h',(select count(*) from public.audit_logs where action_type='DRAFT_PERMISSION_DENIED' and occurred_at>=now()-interval '24 hours'),
     'failures_24h',(select count(*) from public.audit_logs where action_type='DRAFT_SAVE_FAILED' and occurred_at>=now()-interval '24 hours'),
     'admin_restores_24h',(select count(*) from public.audit_logs where action_type='DRAFT_ADMIN_RESTORE' and occurred_at>=now()-interval '24 hours')),
   'outbox',private.audit_outbox_health(),
   'repeated_operations',(select count(*) from (select action_type,target_table,target_id,user_id,op from recent where request_source<>'frontend' and op is not null and target_id is not null group by 1,2,3,4,5 having count(*)>1) duplicates),
   'permission_changes',(select count(*) from recent where action_type in ('CREATE_USER','UPDATE_USER','DELETE_USER','USER_PERMISSION_CHANGE','AUDIT_ACCESS_CHANGE','AI_GRANT_UPDATE')),
   'pending_sample',(select coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) from (select id,actor_id,action_type,target_table,target_id,created_at from public.audit_operation_receipts where state='pending' and created_at<now()-interval '5 minutes' order by created_at limit 20) p),
   'pending_operations',(select count(*) from public.audit_operation_receipts where state='pending' and created_at<now()-interval '5 minutes'),
   'storage_history',(select coalesce(jsonb_agg(to_jsonb(h) order by day),'[]'::jsonb) from (select day,bytes,estimated_rows,observed_at from public.audit_storage_observations order by day desc limit 30)h),
   'storage_bytes',pg_total_relation_size('public.audit_logs'),
   'outbox_storage_bytes',pg_total_relation_size('private.audit_outbox'),
   'estimated_rows',(select greatest(0,reltuples::bigint) from pg_class where oid='public.audit_logs'::regclass),
   'retention',(select to_jsonb(p) from public.audit_retention_policy p where id)) into result from summary;
 return result;
end $$;
revoke all on function public.admin_audit_health() from public,anon,service_role;
grant execute on function public.admin_audit_health() to authenticated;
commit;
