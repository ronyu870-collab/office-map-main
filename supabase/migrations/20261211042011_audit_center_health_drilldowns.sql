-- Leave the public RPC signatures and their administrator-only grants unchanged.
-- Match failed-login counters and drill-down rows before paginating Auth records.
create function private.is_failed_audit_login(payload jsonb) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(lower(coalesce(payload->>'action',payload->>'action_type')) similar to '%(login|sign_in|signin|signed_in)%',false)
    and (lower(coalesce(payload->>'action',payload->>'action_type','')) similar to '%(fail|error|denied)%'
      or lower(coalesce(payload->>'result',payload#>>'{traits,result}',payload->>'status',payload#>>'{traits,status}',''))
        in ('failed','failure','error','denied')
      or coalesce(payload->>'error',payload#>>'{traits,error}',payload#>>'{traits,reason}') is not null)
$$;
revoke all on function private.is_failed_audit_login(jsonb) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.admin_get_auth_audit_logs(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_user_id uuid DEFAULT NULL::uuid, p_action text DEFAULT NULL::text, p_exclude_admins boolean DEFAULT false)
 RETURNS TABLE(id uuid, created_at timestamp with time zone, user_id uuid, user_email text, action text, result text, ip_address text, user_agent text, auth_session_id uuid, metadata jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  with parsed as (
    select
      a.id,
      a.created_at,
      a.ip_address::text as ip_address,
      a.payload::jsonb as payload,
      coalesce(
        a.payload::jsonb ->> 'user_id',
        a.payload::jsonb ->> 'actor_id',
        a.payload::jsonb #>> '{actor,id}',
        a.payload::jsonb #>> '{traits,user_id}'
      ) as user_id_text,
      coalesce(
        a.payload::jsonb ->> 'session_id',
        a.payload::jsonb #>> '{traits,session_id}'
      ) as session_id_text
    from auth.audit_log_entries a
  ), normalized as (
    select
      p.id,
      p.created_at,
      p.ip_address,
      p.payload,
      case
        when p.user_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          then p.user_id_text::uuid
        else null
      end as user_id,
      case
        when p.session_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          then p.session_id_text::uuid
        else null
      end as auth_session_id
    from parsed p
  )
  select
    n.id,
    n.created_at,
    n.user_id,
    coalesce(
      ur.email,
      n.payload ->> 'actor_username',
      n.payload #>> '{traits,email}'
    ) as user_email,
    coalesce(n.payload ->> 'action', n.payload ->> 'action_type', 'unknown') as action,
    case
      when lower(coalesce(n.payload ->> 'result', n.payload #>> '{traits,result}', n.payload ->> 'status', n.payload #>> '{traits,status}', '')) in ('failed', 'failure', 'error', 'denied') then 'failed'
      when lower(coalesce(n.payload ->> 'result', n.payload #>> '{traits,result}', n.payload ->> 'status', n.payload #>> '{traits,status}', '')) in ('success', 'succeeded', 'ok') then 'success'
      when coalesce(n.payload ->> 'error', n.payload #>> '{traits,error}', n.payload #>> '{traits,reason}') is not null then 'failed'
      else null
    end as result,
    coalesce(
      nullif(n.ip_address, ''),
      live_session.ip_address,
      snapshot.auth_ip_address,
      snapshot.application_ip_address
    ) as ip_address,
    coalesce(
      n.payload ->> 'user_agent',
      n.payload #>> '{traits,user_agent}',
      n.payload #>> '{traits,userAgent}',
      live_session.user_agent,
      snapshot.auth_user_agent,
      snapshot.application_user_agent
    ) as user_agent,
    coalesce(n.auth_session_id, live_session.id, snapshot.auth_session_id) as auth_session_id,
    jsonb_strip_nulls(jsonb_build_object(
      'provider', coalesce(n.payload ->> 'provider', n.payload #>> '{traits,provider}'),
      'log_type', n.payload ->> 'log_type',
      'status', coalesce(n.payload ->> 'status', n.payload #>> '{traits,status}'),
      'reason', coalesce(n.payload ->> 'reason', n.payload #>> '{traits,reason}'),
      'method', coalesce(n.payload ->> 'method', n.payload #>> '{traits,method}'),
      'context_source', case
        when nullif(n.ip_address, '') is not null then 'auth_audit'
        when live_session.ip_address is not null then 'auth_session'
        when snapshot.auth_ip_address is not null then 'session_snapshot_auth'
        when snapshot.application_ip_address is not null then 'session_snapshot_application'
        else null
      end,
      'application_ip_address', snapshot.application_ip_address,
      'auth_ip_address', coalesce(live_session.ip_address, snapshot.auth_ip_address)
    )) as metadata
  from normalized n
  left join public.user_roles ur on ur.user_id = n.user_id
  left join lateral (
    select
      s.id,
      nullif(s.ip::text, '') as ip_address,
      nullif(s.user_agent, '') as user_agent,
      s.created_at,
      s.updated_at
    from auth.sessions s
    where s.user_id = n.user_id
      and (
        (n.auth_session_id is not null and s.id = n.auth_session_id)
        or (
          n.auth_session_id is null
          and (
            abs(extract(epoch from (coalesce(s.updated_at, s.created_at) - n.created_at))) <= 600
            or s.created_at between n.created_at - interval '2 minutes' and n.created_at + interval '2 minutes'
          )
        )
      )
    order by
      case when n.auth_session_id is not null and s.id = n.auth_session_id then 0 else 1 end,
      least(
        abs(extract(epoch from (coalesce(s.updated_at, s.created_at) - n.created_at))),
        abs(extract(epoch from (s.created_at - n.created_at)))
      )
    limit 1
  ) live_session on true
  left join lateral (
    select c.*
    from public.auth_session_audit_context c
    where c.user_id = n.user_id
      and (
        (n.auth_session_id is not null and c.auth_session_id = n.auth_session_id)
        or (
          n.auth_session_id is null
          and c.first_seen_at <= n.created_at + interval '5 minutes'
          and c.last_seen_at between n.created_at - interval '7 days' and n.created_at + interval '7 days'
        )
      )
    order by
      case when n.auth_session_id is not null and c.auth_session_id = n.auth_session_id then 0 else 1 end,
      abs(extract(epoch from (c.last_seen_at - n.created_at)))
    limit 1
  ) snapshot on true
  where (p_from is null or n.created_at >= p_from)
    and (p_user_id is null or n.user_id = p_user_id)
    and (not coalesce(p_exclude_admins, false) or lower(coalesce(ur.role, '')) not in ('admin', 'super_admin'))
    and (p_action is null or case when p_action = 'audit_failed_login'
      then private.is_failed_audit_login(n.payload)
      else coalesce(n.payload ->> 'action', n.payload ->> 'action_type', 'unknown') = p_action end)
  order by n.created_at desc, n.id desc
  limit greatest(1, least(coalesce(p_limit, 50), 100))
  offset greatest(0, coalesce(p_offset, 0));
end;
$function$
;

create or replace function public.admin_audit_health() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; auth_summary jsonb;
begin
 if (select auth.uid()) is null or not (select private.is_admin()) then raise exception 'forbidden' using errcode='42501'; end if;
 insert into public.audit_storage_observations(day,bytes,estimated_rows)
 select (now() at time zone 'UTC')::date,pg_total_relation_size('public.audit_logs'),greatest(0,reltuples::bigint) from pg_class where oid='public.audit_logs'::regclass
 on conflict(day) do nothing;
 if to_regclass('auth.audit_log_entries') is not null then
   execute $query$with sample as (
    select payload::jsonb from auth.audit_log_entries where created_at>=now()-interval '15 minutes' order by created_at desc limit 1000
   ) select jsonb_build_object('window','latest_1000_within_15m','inspected',count(*),'failed_logins',count(*) filter(where private.is_failed_audit_login(payload))) from sample$query$ into auth_summary;
 end if;
 with recent as materialized (
   select action_type,error_message,actor_kind,request_source,occurred_at,created_at,target_table,target_id,details,
    action_type in ('DB_DELETE','DATA_DELETE','DELETE_PROJECT','OSS_BATCH_DELETE','OSS_DELETE','DELETE_FILE','DELETE_NOTICE',
     'DELETE_USER','BUILDING_DELETE','LEASE_TRANSACTION_DELETE','METRICS_DELETE','QUARTERLY_RECORD_DELETE',
     'PPT_TEAM_SLIDE_DELETE','PITCH_WORKSPACE_DELETE','DEV_PLAN_DELETE') as is_delete,
    action_type in ('EXPORT_DATA','EXPORT_LEASE_TRANSACTIONS','EXPORT_BACKUP','EXPORT_MAP_DATA','EXPORT_REPORT','EXPORT_TABLE',
     'EXPORT_CHART','EXPORT_BUILDING_COMPARISON','AUDIT_EXPORT','AI_AUDIT_EXPORT','OSS_FILE_DOWNLOAD',
     'SALES_MATERIAL_DOWNLOAD','BUILDING_PHOTO_DOWNLOAD','STACKING_PLAN_EXPORT','STACKING_PLAN_ORIGINAL_DOWNLOAD',
     'PPT_STUDIO_EXPORT','PITCH_EXPORT','RESEARCH_REPORT_EXPORT','AI_ARTIFACT_DOWNLOAD') as is_export
   from public.audit_logs where occurred_at>=now()-interval '24 hours' order by occurred_at desc,id desc limit 1000
 ), summary as (
   select count(*) as inspected,count(*) filter(where error_message is not null or details->>'outcome' in ('failed','partial') or details->>'business_outcome' in ('failed','partial')) as failures,
    count(*) filter(where actor_kind='unknown') as unknown_actors,
    count(*) filter(where action_type='ACCESS_DENIED' or details->>'outcome'='denied' or details->>'business_outcome'='denied') as denied,
    count(*) filter(where is_delete) as deletes,
    count(*) filter(where is_export) as exports,
    count(*) filter(where is_delete and occurred_at >= now()-interval '15 minutes') as recent_deletes,
    count(*) filter(where is_export and occurred_at >= now()-interval '15 minutes') as recent_exports,
    max(created_at) as last_write,percentile_cont(0.95) within group(order by greatest(0,extract(epoch from(created_at-occurred_at))*1000)) as lag_p95_ms
   from recent
 )
 select jsonb_build_object('window','latest_1000_within_24h','sampled_at',now(),'summary',to_jsonb(summary),
   'auth',auth_summary,
   'repeated_operations',(select count(*) from (select action_type,target_table,target_id,details->>'operation_id' from recent where request_source<>'frontend' and details->>'operation_id' is not null group by 1,2,3,4 having count(*)>1) duplicates),
   'permission_changes',(select count(*) from recent where action_type in ('CREATE_USER','UPDATE_USER','DELETE_USER','USER_PERMISSION_CHANGE','AUDIT_ACCESS_CHANGE','AI_GRANT_UPDATE')),
   'pending_sample',(select coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) from (select id,actor_id,action_type,target_table,target_id,created_at from public.audit_operation_receipts where state='pending' and created_at<now()-interval '5 minutes' order by created_at limit 20) p),
   'pending_operations',(select count(*) from public.audit_operation_receipts where state='pending' and created_at<now()-interval '5 minutes'),
   'storage_history',(select coalesce(jsonb_agg(to_jsonb(h) order by day),'[]'::jsonb) from (select day,bytes,estimated_rows,observed_at from public.audit_storage_observations order by day desc limit 30)h),
   'storage_bytes',pg_total_relation_size('public.audit_logs'),
   'estimated_rows',(select greatest(0,reltuples::bigint) from pg_class where oid='public.audit_logs'::regclass),
   'retention',(select to_jsonb(p) from public.audit_retention_policy p where id)) into result from summary;
 return result;
end $$;
