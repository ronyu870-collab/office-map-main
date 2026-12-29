-- Minimal historical schema with real column types. This fixture is used only in a
-- dedicated database created by run.mjs. The stub directory never contains live users.
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if not exists(select from pg_roles where rolname=r) then execute format('create role %I nologin',r); end if;
  end loop;
end $$;
create schema private;
create schema auth;
create schema storage;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
create table auth.sessions(id uuid primary key,user_id uuid,ip inet,user_agent text,created_at timestamptz,updated_at timestamptz);
create table auth.audit_log_entries(id uuid primary key,created_at timestamptz,ip_address text,payload jsonb);
create table public.auth_session_audit_context(user_id uuid,auth_session_id uuid,first_seen_at timestamptz,last_seen_at timestamptz,
  application_ip_address text,auth_ip_address text,auth_user_agent text,application_user_agent text);
create function private.is_failed_audit_login(payload jsonb) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(lower(coalesce(payload->>'action',payload->>'action_type')) similar to '%(login|sign_in|signin|signed_in)%',false)
    and (lower(coalesce(payload->>'action',payload->>'action_type','')) similar to '%(fail|error|denied)%'
      or lower(coalesce(payload->>'result',payload#>>'{traits,result}',payload->>'status',payload#>>'{traits,status}',''))
        in ('failed','failure','error','denied')
      or coalesce(payload->>'error',payload#>>'{traits,error}',payload#>>'{traits,reason}') is not null)
$$;
revoke all on function private.is_failed_audit_login(jsonb) from public,anon,authenticated,service_role;
create table public.user_roles(user_id uuid primary key,chinese_name text,full_name text,email text,role text,is_offboarded boolean default false);
create or replace function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
-- The full native replay exercises the actual session functions. The smaller
-- fault harness can toggle the same database-side read-only boundary per session.
create function public.impersonation_readonly_v1() returns boolean language sql stable as $$
 select coalesce(current_setting('test.impersonating',true)='yes',false)
$$;
create function private.reject_impersonation_writes_v1() returns trigger language plpgsql as $$
begin
 if public.impersonation_readonly_v1() then raise exception 'IMPERSONATION_READ_ONLY' using errcode='42501'; end if;
 return null;
end $$;
create function private.assert_live_writer_v1(uuid,uuid) returns void language plpgsql as $$
begin
 if public.impersonation_readonly_v1() then raise exception 'IMPERSONATION_READ_ONLY' using errcode='42501'; end if;
end $$;
create function private.is_admin() returns boolean language sql stable security definer as $$
 select exists(select from public.user_roles where user_id=auth.uid() and role='admin' and not is_offboarded)
$$;
-- Minimal fixture for the existing trace reader's page ordering.
create table private.ai_turn_feedback(id uuid primary key,actor_id uuid,created_at timestamptz,rating text);
create function public.admin_ai_trace_review_v1(integer,text,text,integer,integer,uuid,integer)
returns jsonb language sql stable as $$
 select jsonb_build_object('feedback',(
    select jsonb_agg(id order by created_at desc,id desc) from (
      select * from private.ai_turn_feedback where rating='needs_fix' and ($6 is null or actor_id=$6)
      order by created_at desc,id desc limit 5 offset $5*5
    ) page))
$$;
create function private.has_unified_permission(p_capability text) returns boolean language sql stable security definer as $$
 select exists(select from public.user_roles where user_id=auth.uid() and not is_offboarded and
    (role='admin' or (role='editor' and p_capability<>'manage') or (role='viewer' and p_capability='business_read')))
$$;
create function private.unified_draft_org() returns text language sql stable as $$select 'colliers-china'::text$$;
create table storage.objects(bucket_id text,name text,owner_id text,metadata jsonb,primary key(bucket_id,name));
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
alter table storage.objects enable row level security;
grant usage on schema storage,auth,private to authenticated,service_role;
grant select,insert,update,delete on storage.objects to authenticated;
-- Simulate a permissive policy from another module; draft storage must remain isolated.
create policy broad_fixture on storage.objects to authenticated using(true) with check(true);
create table public.buildings(id uuid primary key,name text);
create table public.future_supplies(id uuid primary key,name text);
create table public.quarterly_submissions(id uuid primary key,building_id uuid,record_year int,record_quarter int,asking_rent numeric);
create table public.future_supply_submissions(id uuid primary key,future_supply_id uuid,record_year int,record_quarter int,asking_rent numeric);
create table public.lease_transactions(id uuid primary key,family_id uuid,transaction_year int,transaction_quarter int,company text,new_building text);
create table public.quarterly_submission_provenance(user_id uuid,request_id uuid,entity_kind text,entity_id uuid,submission_id uuid);
grant select,insert,update on public.quarterly_submissions,public.future_supply_submissions,
 public.quarterly_submission_provenance,public.lease_transactions,public.buildings to authenticated;
create table private.quarterly_backfill_drafts(
  actor uuid,y int,q int,manager boolean,revision int default 0,drafts jsonb default '{}',modified jsonb default '{}',
  primary key(actor,y,q,manager)
);
create function private.backfill_actor_v1(int,int,boolean) returns public.user_roles language sql stable as $$
 select * from public.user_roles where user_id=auth.uid()
$$;
create function private.backfill_rows_v1(int,int,boolean,uuid) returns jsonb language sql stable as $$
 select jsonb_build_array(jsonb_build_object('id','b','values','{}'::jsonb))
$$;
create table public.audit_logs(
  id bigint primary key generated by default as identity,user_id text not null,action_type text not null,
  details jsonb default '{}',created_at timestamptz not null default now(),ip_address text,user_agent text,
  request_source text default 'frontend',module text,page_url text,target_table text,target_id text,target_name text,
  old_values jsonb,new_values jsonb,duration_ms integer,error_message text,event_id text unique,
  auth_session_id uuid,occurred_at timestamptz not null default now(),
  actor_name text,actor_kind text check(actor_kind in('user','tool','system','unknown')),actor_role text
);
create function private.snapshot_audit_actor() returns trigger language plpgsql as $$begin return new; end$$;
create trigger audit_logs_snapshot_actor before insert on public.audit_logs for each row execute function private.snapshot_audit_actor();
create table public.audit_storage_observations(day date primary key,bytes bigint,estimated_rows bigint,observed_at timestamptz default now());
create table public.audit_operation_receipts(id uuid,actor_id text,action_type text,target_table text,target_id text,created_at timestamptz,state text,details jsonb not null default '{}');
create table public.audit_retention_policy(id boolean primary key);
grant insert on public.audit_logs to service_role;
grant usage on sequence public.audit_logs_id_seq to service_role;
insert into public.audit_logs(user_id,action_type,actor_kind) values('unknown','OLD_RECORD','unknown');
