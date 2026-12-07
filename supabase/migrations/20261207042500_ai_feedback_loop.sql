begin;

create table private.ai_turn_feedback (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null,
  message_id text not null check (char_length(message_id) between 1 and 128),
  rating text not null check (rating in ('helpful', 'needs_fix')),
  reason_tag text check (reason_tag in ('inaccurate_data', 'wrong_scope', 'weak_analysis', 'missing_source', 'tone_or_format', 'other')),
  note text check (char_length(note) <= 280),
  created_at timestamptz not null default now(),
  unique (actor_id, message_id),
  check ((rating = 'helpful' and reason_tag is null and note is null)
    or (rating = 'needs_fix' and reason_tag is not null))
);

alter table private.ai_turn_feedback enable row level security;
revoke all on table private.ai_turn_feedback from public, anon, authenticated, service_role;

-- Only the authenticated server resolves account ownership and the saved assistant message.
create function private.save_ai_turn_feedback(
  p_actor uuid, p_conversation uuid, p_message text, p_rating text, p_reason text, p_note text
) returns boolean language sql security definer set search_path = '' as $$
  with saved as (
    insert into private.ai_turn_feedback as feedback (actor_id, conversation_id, message_id, rating, reason_tag, note)
    values (p_actor, p_conversation, p_message, p_rating, p_reason, nullif(left(p_note, 280), ''))
    on conflict (actor_id, message_id) do update
    set rating = excluded.rating, reason_tag = excluded.reason_tag, note = excluded.note
    where feedback.conversation_id = excluded.conversation_id
    returning id
  )
  select exists(select 1 from saved)
$$;

create function public.save_ai_turn_feedback(
  p_actor uuid, p_conversation uuid, p_message text, p_rating text, p_reason text, p_note text
) returns boolean language sql security invoker set search_path = '' as $$
  select private.save_ai_turn_feedback(p_actor, p_conversation, p_message, p_rating, p_reason, p_note)
$$;

revoke all on function private.save_ai_turn_feedback(uuid, uuid, text, text, text, text),
  public.save_ai_turn_feedback(uuid, uuid, text, text, text, text) from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant execute on function private.save_ai_turn_feedback(uuid, uuid, text, text, text, text),
  public.save_ai_turn_feedback(uuid, uuid, text, text, text, text) to service_role;

commit;
