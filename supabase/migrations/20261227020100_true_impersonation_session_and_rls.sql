begin;
set local lock_timeout = '5s';

-- The app's device marker, the Auth login and the simulation are distinct.
-- Keep historical ids even after an account is removed. Only this module owns these rows.
create table if not exists private.impersonation_sessions (
  session_id uuid primary key default gen_random_uuid(),
  admin_id uuid not null,
  login_id uuid not null,
  device_id uuid not null,
  target_id uuid not null check (target_id <> admin_id),
  admin_email text not null,
  target_email text not null,
  started_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '30 minutes'),
  ended_at timestamptz,
  end_reason text check (end_reason in ('exit','switch','timeout','revoked')),
  previous_session_id uuid references private.impersonation_sessions(session_id),
  check ((ended_at is null) = (end_reason is null)),
  check (started_at < expires_at)
);
alter table private.impersonation_sessions enable row level security;
revoke all on private.impersonation_sessions from public, anon, authenticated, service_role;
create unique index if not exists impersonation_login_open_v1
  on private.impersonation_sessions(admin_id,login_id) where ended_at is null;
create index if not exists impersonation_timeout_v1
  on private.impersonation_sessions(expires_at) where ended_at is null;

-- Only the database can bind a verified Auth session to a device. Never use
-- iat, user_metadata, a caller-supplied id, or the public display marker as
-- proof. Retain a revocation cutoff even after logout and later re-login.
create table if not exists private.login_device_bindings (
  user_id uuid primary key, login_id uuid, device_id uuid,
  cutoff timestamptz not null default '-infinity',
  operation_seq bigint not null default 0, operation_id uuid,
  check ((login_id is null)=(device_id is null))
);
alter table private.login_device_bindings enable row level security;
revoke all on private.login_device_bindings from public,anon,authenticated,service_role;
revoke update on public.user_roles from public,anon,authenticated;
revoke update(session_id,profile_version) on public.user_roles from public,anon,authenticated;
grant update(phone) on public.user_roles to authenticated;

create or replace function private.login_bound_v1(p_actor uuid,p_login uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from private.login_device_bindings b
    join public.user_roles r on r.user_id=b.user_id and r.session_id=b.device_id
    join auth.sessions s on s.id=b.login_id and s.user_id=b.user_id
    join auth.users u on u.id=b.user_id
    where b.user_id=p_actor and b.login_id=p_login and not r.is_offboarded
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and (s.not_after is null or s.not_after>clock_timestamp()))
$$;
revoke all on function private.login_bound_v1(uuid,uuid) from public,anon,authenticated,service_role;

-- Preserve ordinary sessions predating the rollout. After the first binding
-- or forced exit, an older JWT cannot borrow another login's new device id.
do $patch$
declare definition text:=pg_get_functiondef('private.unified_context(uuid,uuid)'::regprocedure);
begin
  if position('private.login_bound_v1' in definition)=0 then
    definition:=replace(definition,'r.session_id is not null',
      'r.session_id is not null and (not exists(select from private.login_device_bindings b where b.user_id=p_actor)
        or private.login_bound_v1(p_actor,p_session))');
    if position('private.login_bound_v1' in definition)=0 then raise exception 'LOGIN_GUARD_MISSING'; end if;
    execute definition;
  end if;
end $patch$;
revoke all on function private.unified_context(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function private.revoke_device_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Also fence as-yet unbound JWTs, including accounts already shown offline.
  insert into private.login_device_bindings(user_id,cutoff) values(new.user_id,clock_timestamp())
    on conflict(user_id) do update set login_id=null,device_id=null,cutoff=greatest(login_device_bindings.cutoff,excluded.cutoff);
  update private.impersonation_sessions set ended_at=least(expires_at,clock_timestamp()),
    end_reason=case when expires_at<=clock_timestamp() then 'timeout' else 'revoked' end
    where admin_id=new.user_id and ended_at is null;
  return null;
end $$;
revoke all on function private.revoke_device_v1() from public,anon,authenticated,service_role;
create or replace trigger revoke_device after update of session_id,is_offboarded on public.user_roles
  for each row when(new.session_id is null or new.is_offboarded) execute function private.revoke_device_v1();

create or replace function public.bind_login_device_v1(p_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); login uuid:=private.pitch_session(); issued timestamptz;
  old_binding private.login_device_bindings%rowtype; device uuid:=gen_random_uuid();
begin
  if actor is null or login is null or p_phone is null or p_phone!~'^[0-9]{11}$' then
    raise exception 'INVALID_LOGIN' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(login::text,13));
  select s.created_at into issued from public.user_roles r
    join auth.sessions s on s.id=login and s.user_id=r.user_id join auth.users u on u.id=r.user_id
    where r.user_id=actor and not r.is_offboarded and r.phone=p_phone
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and (s.not_after is null or s.not_after>clock_timestamp()) for update of r;
  if issued is null or exists(select from private.impersonation_sessions
      where admin_id=actor and login_id=login and ended_at is null) then
    raise exception 'INVALID_LOGIN' using errcode='42501';
  end if;
  select * into old_binding from private.login_device_bindings where user_id=actor;
  if found then
    if old_binding.login_id=login and private.login_bound_v1(actor,login) then return old_binding.device_id; end if;
    if issued<=old_binding.cutoff then raise exception 'LOGIN_REVOKED' using errcode='42501'; end if;
  end if;
  insert into private.login_device_bindings(user_id,login_id,device_id,cutoff) values(actor,login,device,issued)
    on conflict(user_id) do update set login_id=excluded.login_id,device_id=excluded.device_id,
      cutoff=excluded.cutoff,operation_seq=0,operation_id=null;
  update public.user_roles set session_id=device where user_id=actor;
  update private.impersonation_sessions set ended_at=least(expires_at,clock_timestamp()),
    end_reason=case when expires_at<=clock_timestamp() then 'timeout' else 'revoked' end
    where admin_id=actor and ended_at is null;
  return device;
end $$;

create or replace function public.unbind_login_device_v1()
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); login uuid:=private.pitch_session();
begin
  perform pg_advisory_xact_lock(hashtextextended(login::text,13));
  perform 1 from public.user_roles where user_id=actor for update;
  if not private.login_bound_v1(actor,login) then return false; end if;
  update public.user_roles set session_id=null where user_id=actor;
  return found;
end $$;

create or replace function public.admin_revoke_login_v1(p_target uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform private.lock_account_change_v1(p_target,false);
  if p_target=auth.uid() then raise exception 'SELF_REVOKE' using errcode='42501'; end if;
  update public.user_roles set session_id=null where user_id=p_target and not is_offboarded;
  if not found then raise exception 'USER_CHANGED' using errcode='40001'; end if;
  return true;
end $$;
revoke all on function public.bind_login_device_v1(text), public.unbind_login_device_v1(), public.admin_revoke_login_v1(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.bind_login_device_v1(text), public.unbind_login_device_v1(), public.admin_revoke_login_v1(uuid)
  to authenticated;

-- A failed receipt rolls back the whole transition, including both sides of a switch.
create or replace function private.audit_impersonation_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  action text := case when tg_op = 'INSERT' then 'impersonate_start' else 'impersonate_end' end;
begin
  if tg_op = 'UPDATE' and (old.ended_at is not null or new.ended_at is null) then
    raise exception 'INVALID_IMPERSONATION_TRANSITION' using errcode = '42501';
  end if;
  insert into public.audit_logs(user_id, action_type, auth_session_id, request_source, module, target_id, event_id, details)
  values(new.admin_id::text, action, new.login_id, 'server', 'admin', new.target_id::text,
    action || ':' || new.session_id::text, jsonb_strip_nulls(jsonb_build_object(
      'session_id', new.session_id, 'admin_user_id', new.admin_id, 'admin_email', new.admin_email,
      'target_user_id', new.target_id, 'target_email', new.target_email,
      'previous_session_id', new.previous_session_id, 'reason', new.end_reason,
      'timestamp', coalesce(new.ended_at, new.started_at), 'expires_at', new.expires_at)));
  if not found then raise exception 'IMPERSONATION_RECEIPT_MISSING' using errcode='23514'; end if;
  return null;
end $$;
revoke all on function private.audit_impersonation_v1() from public, anon, authenticated, service_role;
drop trigger if exists impersonation_receipt_v1 on private.impersonation_sessions;
create trigger impersonation_receipt_v1 after insert or update of ended_at on private.impersonation_sessions
  for each row execute function private.audit_impersonation_v1();

-- A nested statement is not, by itself, a receipt. Only the trigger above
-- may issue these two actions and every id must match the paired session.
create or replace function private.validate_impersonation_receipt_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.action_type in ('impersonate_start','impersonate_end') then
    if (pg_trigger_depth() <> 2 and not (pg_trigger_depth()=3
      and new.action_type='impersonate_end' and new.details->>'reason' in ('revoked','timeout'))) or not exists(
      select from private.impersonation_sessions s
       where s.session_id = (new.details->>'session_id')::uuid
         and s.login_id = new.auth_session_id and s.admin_id::text = new.user_id
         and s.target_id::text = new.target_id and s.end_reason is not distinct from (new.details->>'reason')
         and new.event_id = new.action_type || ':' || s.session_id::text
         and (new.action_type = 'impersonate_end') = (s.ended_at is not null)
    ) then raise exception 'INVALID_IMPERSONATION_RECEIPT' using errcode='42501'; end if;
  elsif public.impersonation_readonly_v1() then
    raise exception 'IMPERSONATION_READ_ONLY' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.validate_impersonation_receipt_v1() from public, anon, authenticated, service_role;
drop trigger if exists validate_impersonation_receipt_v1 on public.audit_logs;
create trigger validate_impersonation_receipt_v1 before insert on public.audit_logs
  for each row execute function private.validate_impersonation_receipt_v1();

-- The only privileged overload is private. No employee JWT, employee device
-- marker or client-supplied grant is needed to inspect an offline employee.
create or replace function private.impersonation_target_context_v1(
  p_admin uuid, p_login uuid, p_session uuid, p_target uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  ctx jsonb := private.unified_context(p_admin, p_login);
  tier text;
begin
  if not private.login_bound_v1(p_admin,p_login) or private.unified_allowed(ctx, 'manage') is not true then
    raise exception 'IMPERSONATION_DENIED' using errcode = '42501';
  end if;
  select r.role into tier
  from private.impersonation_sessions s
    join public.user_roles a on a.user_id=s.admin_id and a.session_id=s.device_id
    join public.user_roles r on r.user_id=s.target_id
    join auth.users u on u.id=r.user_id
  where s.session_id=p_session and s.admin_id=p_admin and s.login_id=p_login and s.target_id=p_target
    and s.ended_at is null and s.expires_at > clock_timestamp()
    and r.is_offboarded is false and r.role in ('viewer','editor','admin')
    and coalesce(u.raw_app_meta_data->>'must_change_password','false') <> 'true'
    and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp());
  if not found then raise exception 'IMPERSONATION_INVALID' using errcode = '42501'; end if;
  return ctx || jsonb_build_object('role', tier);
end $$;

-- Missing, stale and malformed markers never turn an active simulation into
-- an ordinary login. This cheap predicate can also run inside write triggers.
create or replace function public.impersonation_readonly_v1() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}'::jsonb)
      ?| array['x-colliers-impersonate-user','x-colliers-impersonate-session']
    or (current_setting('role',true) in ('anon','authenticated') and
        not exists(select from auth.sessions a where a.id=private.pitch_session() and a.user_id=auth.uid()
          and (a.not_after is null or a.not_after > statement_timestamp())))
    or exists(select from private.login_device_bindings b join auth.sessions s
        on s.id=private.pitch_session() and s.user_id=b.user_id
      where b.user_id=auth.uid() and s.created_at<=b.cutoff and b.login_id is distinct from s.id)
    or exists(select 1 from private.impersonation_sessions
      where admin_id=auth.uid() and login_id=private.pitch_session() and ended_at is null)
$$;

create or replace function public.impersonation_target_v1() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  h jsonb := coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}'::jsonb);
  target uuid;
  sid uuid;
begin
  if not public.impersonation_readonly_v1() then return null; end if;
  target := (h->>'x-colliers-impersonate-user')::uuid;
  sid := (h->>'x-colliers-impersonate-session')::uuid;
  -- A revoked, unmarked login must still fail closed at the proxy. Distinguish
  -- it from a live simulated login that omitted its required markers.
  if target is null and sid is null and auth.uid() is not null
     and not private.login_bound_v1(auth.uid(),private.pitch_session()) then
    raise exception 'LOGIN_REVOKED' using errcode='42501';
  end if;
  if target is null or sid is null then raise exception 'IMPERSONATION_MISSING' using errcode='42501'; end if;
  perform private.impersonation_target_context_v1(auth.uid(),private.pitch_session(),sid,target);
  return target;
exception when invalid_text_representation then
  raise exception 'IMPERSONATION_INVALID' using errcode='42501';
end $$;

create or replace function private.impersonation_target_context_v1() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  h jsonb := coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}'::jsonb);
begin
  if not public.impersonation_readonly_v1() then return null; end if;
  return private.impersonation_target_context_v1(auth.uid(),private.pitch_session(),
    (h->>'x-colliers-impersonate-session')::uuid,(h->>'x-colliers-impersonate-user')::uuid);
exception when invalid_text_representation then
  raise exception 'IMPERSONATION_INVALID' using errcode='42501';
end $$;
revoke all on function private.impersonation_target_context_v1(uuid,uuid,uuid,uuid),
  private.impersonation_target_context_v1(), public.impersonation_target_v1(), public.impersonation_readonly_v1()
  from public, anon, authenticated, service_role;
grant execute on function public.impersonation_target_v1(), public.impersonation_readonly_v1() to authenticated;

-- RLS reads inherit the employee role. Management and writes remain forbidden
-- even when the employee is also an administrator.
create or replace function public.unified_permission_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.impersonation_readonly_v1() then private.impersonation_target_context_v1()
    else private.unified_context(auth.uid(),private.pitch_session()) end
$$;
create or replace function private.resolve_unified_role_permission(p_capability text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.unified_allowed(public.unified_permission_context() ||
    jsonb_build_object('isImpersonating',public.impersonation_readonly_v1()),p_capability)
$$;

revoke all on function public.unified_permission_context(), private.resolve_unified_role_permission(text)
  from public, anon, authenticated, service_role;
grant execute on function public.unified_permission_context(), private.resolve_unified_role_permission(text)
  to authenticated;

-- Management RPCs are called by the service role with the verified actor
-- and login as arguments. An HTTP check can precede an overlapping start.
-- Serialize the final check with start/switch/end, including rate admission.
create or replace function private.ai_management_authority(p_actor uuid,p_session uuid) returns text[]
language plpgsql security definer set search_path='' as $$
begin
  if p_actor is null or p_session is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_session::text,13));
  if exists(select from private.impersonation_sessions
      where admin_id=p_actor and login_id=p_session and ended_at is null) then
    return null;
  end if;
  if private.unified_allowed(private.unified_context(p_actor,p_session),'manage') then
    return array['operations:read','models:write','budgets:write','tests:run','emergency:write'];
  end if;
  return null;
end $$;
revoke all on function private.ai_management_authority(uuid,uuid) from public,anon,authenticated,service_role;

-- Control requests are authenticated as the real operator. Never accept
-- operator ids, emails, roles, timestamps or session ownership from the body.
drop function if exists public.impersonation_control_v1(text,uuid,uuid);
create or replace function public.impersonation_control_v1(
  p_action text, p_target uuid default null, p_session uuid default null,
  p_operation_seq bigint default null, p_operation_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  login uuid := private.pitch_session();
  live private.impersonation_sessions%rowtype;
  person record;
  device uuid;
  email_address text;
  ctx jsonb;
  directory jsonb;
  binding private.login_device_bindings%rowtype;
begin
  if actor is null or login is null or p_action is null or
     not exists(select from auth.sessions a where a.id=login and a.user_id=actor
       and (a.not_after is null or a.not_after>statement_timestamp())) or
     p_action not in ('start','switch','end','current','directory','binding','expire','cancel') then
    raise exception 'INVALID_IMPERSONATION' using errcode='42501';
  end if;
  if p_action in ('start','switch','end','expire','cancel') then
    perform pg_advisory_xact_lock(hashtextextended(login::text,13));
    -- The same profile row serializes force logout, account status and
    -- replacing the device with a later Auth login.
    perform 1 from public.user_roles where user_id=actor for share;
  end if;
  select * into live from private.impersonation_sessions
    where admin_id=actor and login_id=login and ended_at is null;

  select * into binding from private.login_device_bindings where user_id=actor and login_id=login;
  if p_action not in ('end','binding','expire') and not private.login_bound_v1(actor,login) then
    raise exception 'LOGIN_REVOKED' using errcode='42501';
  end if;
  if p_action in ('cancel','start','switch') then
    if p_operation_seq is null or p_operation_seq<1 or p_operation_id is null or
       p_operation_seq>binding.operation_seq+1 then
      raise exception 'IMPERSONATION_CHANGED' using errcode='40001';
    end if;
    if p_action='cancel' then
      -- A lost start/switch response is ambiguous. Fence even a start which
      -- has not arrived. Never close another tab's later or competing action.
      if p_operation_seq<=binding.operation_seq then
        if live.session_id is not null and (p_operation_seq<>binding.operation_seq
          or binding.operation_id is distinct from p_operation_id) then
          raise exception 'IMPERSONATION_CHANGED' using errcode='40001';
        end if;
      elsif live.session_id is not null and p_session is distinct from live.session_id then
        raise exception 'IMPERSONATION_CHANGED' using errcode='40001';
      end if;
      update private.login_device_bindings set operation_seq=p_operation_seq,operation_id=p_operation_id
        where user_id=actor and login_id=login and operation_seq<p_operation_seq;
      update private.impersonation_sessions set ended_at=least(clock_timestamp(),expires_at),
        end_reason=case when expires_at<=clock_timestamp() then 'timeout' else 'exit' end
        where session_id=live.session_id and ended_at is null;
      return jsonb_build_object('ended',true,'operation_id',p_operation_id);
    end if;
    if p_operation_seq<>binding.operation_seq+1 then
      raise exception 'IMPERSONATION_CHANGED' using errcode='40001';
    end if;
    update private.login_device_bindings set operation_seq=p_operation_seq,operation_id=p_operation_id
      where user_id=actor and login_id=login;
  end if;

  -- The ordinary permission check cannot resolve a stale projection. Only
  -- the caller's own expired binding can be closed, never a newer live one.
  if p_action='expire' then
    update private.impersonation_sessions set ended_at=expires_at,end_reason='timeout'
      where session_id=live.session_id and ended_at is null and expires_at<=clock_timestamp()
        and p_session is null and p_target is null;
    return jsonb_build_object('expired',found);
  end if;

  -- No profile or data access here. A tab with a lost response may retrieve
  -- only the two ids needed to close its own expired or revoked simulation.
  if p_action='binding' then
    return jsonb_build_object('session_id',live.session_id,'user_id',live.target_id,
      'operation_seq',coalesce(binding.operation_seq,0));
  end if;

  -- End by exact ownership even if the target has since been banned. A retry
  -- of an already-ended receipt is idempotent and cannot close a newer session.
  if p_action='end' then
    if live.session_id is distinct from p_session or p_session is null or live.target_id is distinct from p_target then
      if live.session_id is null and exists(select 1 from private.impersonation_sessions where
          session_id=p_session and login_id=login and admin_id=actor and target_id=p_target and ended_at is not null) then
        return jsonb_build_object('ended',true,'session_id',p_session);
      end if;
      raise exception 'IMPERSONATION_CHANGED' using errcode='40001';
    end if;
    update private.impersonation_sessions set ended_at=least(clock_timestamp(),expires_at),
      end_reason=case when expires_at<=clock_timestamp() then 'timeout' else 'exit' end
      where session_id=p_session and ended_at is null;
    return jsonb_build_object('ended',true,'session_id',p_session);
  end if;

  ctx := private.unified_context(actor,login);
  if private.unified_allowed(ctx,'manage') is not true then
    raise exception 'IMPERSONATION_DENIED' using errcode='42501';
  end if;
  if p_action='current' and live.session_id is null then return jsonb_build_object('active',false); end if;
  -- Recovery after a lost start/switch reply is limited to this verified login.
  if p_action='current' and p_session is null and p_target is null then
    p_session := live.session_id;
    p_target := live.target_id;
  end if;
  if p_action='start' then
    if p_session is not null then raise exception 'IMPERSONATION_CHANGED' using errcode='40001'; end if;
    if live.session_id is not null then
      if live.expires_at>clock_timestamp() then raise exception 'IMPERSONATION_CHANGED' using errcode='40001'; end if;
      update private.impersonation_sessions set ended_at=expires_at,end_reason='timeout'
        where session_id=live.session_id and ended_at is null;
    end if;
  else
    if live.session_id is null or p_session is distinct from live.session_id then
      raise exception 'IMPERSONATION_CHANGED' using errcode='40001';
    end if;
    if p_action in ('current','directory') and p_target is not null and p_target is distinct from live.target_id then
      raise exception 'IMPERSONATION_CHANGED' using errcode='40001';
    end if;
    ctx := private.impersonation_target_context_v1(actor,login,live.session_id,live.target_id);
  end if;

  if p_action='directory' then
    select coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id,'email',u.email,
      'displayName',coalesce(nullif(btrim(r.chinese_name),''),nullif(btrim(r.full_name),''),split_part(u.email,'@',1)),
      'role',r.role) order by r.chinese_name,r.full_name,u.email,r.user_id),'[]'::jsonb)
    into directory from public.user_roles r join auth.users u on u.id=r.user_id
    where r.user_id not in (actor,live.target_id) and r.is_offboarded is false
      and coalesce(u.raw_app_meta_data->>'must_change_password','false') <> 'true'
      and r.role in ('admin','editor','viewer') and u.deleted_at is null and u.email is not null
      and (u.banned_until is null or u.banned_until<=clock_timestamp());
    return jsonb_build_object('users',directory,'session_id',live.session_id);
  end if;

  if p_target is null or p_target=actor or (p_action='switch' and p_target=live.target_id) then
    raise exception 'IMPERSONATION_INVALID_TARGET' using errcode='22023';
  end if;
  select r.role,u.email,coalesce(nullif(btrim(r.chinese_name),''),nullif(btrim(r.full_name),''),split_part(u.email,'@',1)) as name
    into person from public.user_roles r join auth.users u on u.id=r.user_id
    where r.user_id=p_target and r.is_offboarded is false and r.role in ('admin','editor','viewer')
      and coalesce(u.raw_app_meta_data->>'must_change_password','false') <> 'true'
      and u.deleted_at is null and u.email is not null and (u.banned_until is null or u.banned_until<=clock_timestamp());
  if not found then raise exception 'IMPERSONATION_TARGET_UNAVAILABLE' using errcode='42501'; end if;
  if p_action in ('start','switch') then
    select r.session_id,u.email into device,email_address from public.user_roles r join auth.users u on u.id=r.user_id
      where r.user_id=actor and r.role='admin' and not r.is_offboarded and r.session_id is not null for share of r;
    if not found then raise exception 'IMPERSONATION_DENIED' using errcode='42501'; end if;
    if p_action='switch' then
      update private.impersonation_sessions set ended_at=clock_timestamp(),end_reason='switch'
        where session_id=p_session and ended_at is null and expires_at>clock_timestamp();
      if not found then raise exception 'IMPERSONATION_CHANGED' using errcode='40001'; end if;
    end if;
    insert into private.impersonation_sessions(admin_id,login_id,device_id,target_id,admin_email,target_email,previous_session_id)
      values(actor,login,device,p_target,email_address,person.email,p_session) returning * into live;
  end if;
  return jsonb_build_object('active',true,'session_id',live.session_id,'admin_user_id',actor,
    'user_id',live.target_id,'role',person.role,'displayName',person.name,'email',person.email,
    'operation_seq',coalesce(p_operation_seq,binding.operation_seq),
    'started_at',live.started_at,'expires_at',live.expires_at,'permissions',ctx || jsonb_build_object('role',person.role));
end $$;
revoke all on function public.impersonation_control_v1(text,uuid,uuid,bigint,uuid) from public, anon, authenticated, service_role;
grant execute on function public.impersonation_control_v1(text,uuid,uuid,bigint,uuid) to authenticated;

-- Expiry is enforced even without pg_cron. Explicit exit or a subsequent start
-- also closes an expired row on installations without a scheduler.
create or replace function private.close_expired_impersonations_v1() returns integer
language plpgsql security definer set search_path = '' as $$
declare closed integer;
begin
  update private.impersonation_sessions s set
    ended_at=least(clock_timestamp(),s.expires_at),
    end_reason=case when s.expires_at<=clock_timestamp() then 'timeout' else 'revoked' end
  where s.ended_at is null and (s.expires_at<=clock_timestamp()
    or not private.login_bound_v1(s.admin_id,s.login_id)
    or not exists(select 1 from auth.sessions a join public.user_roles r on r.user_id=a.user_id
      where a.id=s.login_id and a.user_id=s.admin_id and r.session_id=s.device_id and r.role='admin'
        and r.is_offboarded is false and (a.not_after is null or a.not_after>clock_timestamp())));
  get diagnostics closed = row_count;
  return closed;
end $$;
revoke all on function private.close_expired_impersonations_v1() from public, anon, authenticated, service_role;
-- Only registration is optional. Managed installations may own pg_cron
-- under a separate role. Never broaden privileges to install this job.
do $schedule$
declare
  schema_id oid := to_regnamespace('cron');
  scheduler regprocedure;
  fallback constant text := '30 分钟超时校验仍生效。请由有权限的管理员在托管控制台设置每分钟执行 select private.close_expired_impersonations_v1()。';
begin
  if not exists(select from pg_extension where extname='pg_cron') or schema_id is null then
    raise notice 'pg_cron 未安装或缺少 cron 架构，未设置模拟收尾任务。%', fallback;
    return;
  end if;
  if not has_schema_privilege(current_user,schema_id,'USAGE') then
    raise notice '当前迁移角色无 cron 架构使用权限，未设置模拟收尾任务。%', fallback;
    return;
  end if;
  scheduler := coalesce(to_regprocedure('cron.schedule(text,text,text)'),
                        to_regprocedure('cron.schedule(name,text,text)'));
  if scheduler is null or not has_function_privilege(current_user,scheduler,'EXECUTE') then
    raise notice 'cron.schedule 缺失或无执行权限，未设置模拟收尾任务。%', fallback;
    return;
  end if;
  perform cron.schedule('close-expired-impersonations-v1','* * * * *','select private.close_expired_impersonations_v1()');
exception when insufficient_privilege or undefined_function then
  raise notice 'cron.schedule 调用受限（%），未设置模拟收尾任务。%', sqlstate, fallback;
end $schedule$;

-- A restrictive policy alone cannot stop SECURITY DEFINER RPCs. Guard the
-- actual tables as well, once per statement. Internal jobs and non-simulated
-- service work carry no user projection. No client-selectable bypass flag.
create or replace function private.reject_impersonation_writes_v1() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.impersonation_readonly_v1() then
    if tg_table_schema='public' and tg_table_name='audit_logs' and tg_op='INSERT' and pg_trigger_depth()>1 then
      return null;
    end if;
    raise exception 'IMPERSONATION_READ_ONLY' using errcode='42501';
  end if;
  return null;
end $$;
revoke all on function private.reject_impersonation_writes_v1() from public, anon, authenticated, service_role;
do $$
declare t record;
begin
  for t in
    select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and
      ((n.nspname in ('public','private') and c.oid not in ('private.impersonation_sessions'::regclass,
        'private.login_device_bindings'::regclass))
        or (n.nspname='storage' and c.relname='objects'))
      and not exists(select 1 from pg_depend d where d.classid='pg_class'::regclass and d.objid=c.oid and d.deptype='e')
    order by c.oid
  loop
    execute format('drop trigger if exists reject_impersonation_writes_v1 on %I.%I',t.nspname,t.relname);
    execute format('create trigger reject_impersonation_writes_v1 before insert or update or delete or truncate on %I.%I
      for each statement execute function private.reject_impersonation_writes_v1()', t.nspname, t.relname);
  end loop;
  -- The optional scheduler must never mask a failed storage write guard.
  if not exists(select from pg_trigger where tgrelid='storage.objects'::regclass
    and tgname='reject_impersonation_writes_v1' and tgenabled in ('O','A')
    and tgfoid='private.reject_impersonation_writes_v1()'::regprocedure) then
    raise exception 'STORAGE_IMPERSONATION_GUARD_MISSING';
  end if;
end $$;
commit;
