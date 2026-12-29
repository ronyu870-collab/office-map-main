-- The disposable DB uses real Pitch table definitions, RLS source check and
-- mutation wrappers (loaded by run.mjs). Only the business directory is stubbed.
create table private.pitch_events (
  id bigint generated always as identity primary key, actor_id uuid not null,
  session_id uuid not null, action text not null, target_id text not null,
  before_value jsonb, after_value jsonb, created_at timestamptz not null default now()
);
create function private.pitch_session() returns uuid language sql stable as $$select auth.uid()$$;
create function private.pitch_v2_team_current_org() returns text language sql stable as $$select private.unified_draft_org()$$;
create function private.unified_context(uuid,uuid) returns uuid language sql stable as $$select $1$$;
create function private.unified_allowed(uuid,text) returns boolean language sql stable security definer as $$
 select exists(select from public.user_roles where user_id=$1 and role='admin' and not is_offboarded)
$$;
create function public.pitch_v2_draft_scope(uuid,uuid) returns text language sql stable as $$select private.unified_draft_org()$$;
create function private.pitch_query_authority(uuid,uuid,uuid) returns jsonb language sql stable security definer as $$
 select jsonb_build_object('allowed', exists(select from public.user_roles where user_id=$1 and role in ('editor','admin') and not is_offboarded),
    'capabilities',array['query:catalog','export:internal'],'permission_revision','current')
$$;

-- The established feedback RPCs are out of scope for the disposable fixture.
-- Count calls inside the same transaction so duplicate side effects are visible.
create table private.feedback_actions(actor uuid, issue uuid, kind text);
create function public.feedback_admin_reply(uuid,text,text[],text) returns void language plpgsql as $$
begin
  if not private.is_admin() then raise exception 'forbidden' using errcode='42501'; end if;
  insert into private.feedback_actions values(auth.uid(),$1,'reply');
  if $4='invalid' then raise exception 'invalid' using errcode='22023'; end if;
end $$;
create function public.feedback_reopen(uuid,text) returns void language sql as $$
  insert into private.feedback_actions values(auth.uid(),$1,'reopen')
$$;
