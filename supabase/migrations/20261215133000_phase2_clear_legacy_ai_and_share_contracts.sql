begin;

-- New links are server-only. A partially migrated row without an expiry never becomes live.
create table if not exists public.pitch_v2_client_shares (id uuid primary key default gen_random_uuid());
alter table public.pitch_v2_client_shares
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists draft_id text,
  add column if not exists project_id uuid,
  add column if not exists expires_at timestamptz,
  add column if not exists revoked_at timestamptz,
  add column if not exists revoked_by uuid,
  add column if not exists revoke_reason text,
  add column if not exists view_count bigint default 0,
  add column if not exists edition text;
update public.pitch_v2_client_shares set
  expires_at = coalesce(expires_at, 'epoch'::timestamptz),
  edition = coalesce(edition, 'internal'), view_count = coalesce(view_count, 0),
  revoked_at = case when revoked_by is not null or revoke_reason is not null
    then coalesce(revoked_at,now()) else revoked_at end
where expires_at is null or edition is null or view_count is null
  or (revoked_at is null and (revoked_by is not null or revoke_reason is not null));
alter table public.pitch_v2_client_shares
  alter column id set not null, alter column expires_at set not null,
  alter column edition set default 'client', alter column edition set not null,
  alter column view_count set default 0, alter column view_count set not null;
create unique index if not exists pitch_v2_client_share_identity on public.pitch_v2_client_shares(id);

create table if not exists public.pitch_v2_share_tour_requests (id uuid primary key default gen_random_uuid());
alter table public.pitch_v2_share_tour_requests
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists share_id uuid,
  add column if not exists follow_up_status text default 'pending',
  add column if not exists assigned_to uuid;
update public.pitch_v2_share_tour_requests set follow_up_status='pending' where follow_up_status is null;
alter table public.pitch_v2_share_tour_requests
  alter column id set not null, alter column follow_up_status set not null,
  alter column follow_up_status set default 'pending';
create unique index if not exists pitch_v2_tour_request_identity on public.pitch_v2_share_tour_requests(id);

do $contracts$
begin
  if not exists(select from pg_constraint where conrelid='public.pitch_v2_client_shares'::regclass and conname='pitch_v2_link_valid') then
    alter table public.pitch_v2_client_shares add constraint pitch_v2_link_valid
      check (edition in ('internal','client') and view_count >= 0 and isfinite(expires_at)
        and (revoked_at is not null or (revoked_by is null and revoke_reason is null)));
  end if;
  if not exists(select from pg_constraint where conrelid='public.pitch_v2_share_tour_requests'::regclass and conname='pitch_v2_follow_up_valid') then
    alter table public.pitch_v2_share_tour_requests add constraint pitch_v2_follow_up_valid
      check (follow_up_status in ('pending','contacted','scheduled','closed'));
  end if;
  -- A previous partial migration may already have one or both checks.
  if not exists(select from pg_constraint where conrelid='public.pitch_v2_share_tour_requests'::regclass and conname='pitch_v2_tour_link_required') then
    -- Preserve any old unlinked requests, but reject new ones.
    alter table public.pitch_v2_share_tour_requests add constraint pitch_v2_tour_link_required
      check (share_id is not null) not valid;
  end if;
  if not exists(select from pg_constraint where conrelid='public.pitch_v2_share_tour_requests'::regclass and conname='pitch_v2_tour_link') then
    alter table public.pitch_v2_share_tour_requests add constraint pitch_v2_tour_link
      foreign key (share_id) references public.pitch_v2_client_shares(id) not valid;
  end if;
end
$contracts$;
alter table public.pitch_v2_client_shares enable row level security;
alter table public.pitch_v2_share_tour_requests enable row level security;
revoke all on public.pitch_v2_client_shares,public.pitch_v2_share_tour_requests from public;
do $roles$
declare role_name text;
begin
  for role_name in select rolname from pg_roles where rolname in ('anon','authenticated') loop
    execute format('revoke all on public.pitch_v2_client_shares,public.pitch_v2_share_tour_requests from %I',role_name);
  end loop;
end
$roles$;

-- Only the retired internal history index. Never delete audit streams, feedback,
-- Storage metadata, operation receipts, settings or published project snapshots.
create schema if not exists private;
set local time zone 'UTC';
create table if not exists private.legacy_ai_cleanup_archive_20261215 (
  table_name text not null check (table_name in (
    'private.ai_query_history_threads','private.ai_query_history_index','public.pitch_v2_drafts')),
  row_data jsonb not null,
  row_hash bytea not null,
  archived_at timestamptz not null default clock_timestamp(),
  primary key (table_name,row_hash)
);
alter table private.legacy_ai_cleanup_archive_20261215 enable row level security;

-- Owner-only recovery. Restore the parent threads before their request index.
-- Never replace a live revision or consume the archive on a recovery attempt.
create or replace function private.restore_legacy_ai_cleanup_20261215()
returns jsonb language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $restore$
declare
  source_table text;
  restored bigint;
  counts jsonb := '{}';
begin
  foreach source_table in array array['private.ai_query_history_threads','private.ai_query_history_index','public.pitch_v2_drafts'] loop
    if to_regclass(source_table) is null then continue; end if;
    execute format($sql$
      insert into %1$s
      select (jsonb_populate_record(null::%1$s, a.row_data)).*
      from private.legacy_ai_cleanup_archive_20261215 a
      where a.table_name=$1
      order by a.archived_at desc
      on conflict do nothing
    $sql$, source_table) using source_table;
    get diagnostics restored = row_count;
    counts := counts || jsonb_build_object(source_table,restored);
  end loop;
  return counts;
end
$restore$;

revoke all on private.legacy_ai_cleanup_archive_20261215 from public;
revoke all on function private.restore_legacy_ai_cleanup_20261215() from public;
do $roles$
declare role_name text;
begin
  for role_name in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on private.legacy_ai_cleanup_archive_20261215 from %I',role_name);
    execute format('revoke all on function private.restore_legacy_ai_cleanup_20261215() from %I',role_name);
  end loop;
end
$roles$;

-- Lock each source against concurrent writes. Build the archive and delete from
-- the same predicate in this transaction, including the shared-project guards.
do $cleanup$
declare
  cutoff constant timestamptz := '2026-12-15 13:30:00+08';
  source_table text;
  predicate text;
  links regclass;
begin
  foreach source_table in array array['private.ai_query_history_index','private.ai_query_history_threads','public.pitch_v2_drafts'] loop
    if to_regclass(source_table) is null then continue; end if;
    execute format('lock table %s in share row exclusive mode', source_table);
    if source_table='private.ai_query_history_index' then
      predicate := 'd.submitted_at < $1';
    elsif source_table='private.ai_query_history_threads' then
      predicate := 'd.updated_at < $1';
      if to_regclass('private.ai_query_history_index') is not null then
        predicate := predicate || ' and not exists (select from private.ai_query_history_index i
          where (i.actor_id,i.effective_user_id,i.conversation_id)=(d.actor_id,d.effective_user_id,d.conversation_id))';
      end if;
    else
      predicate := $sql$d.updated_at < $1
        and not (d.payload ?| array['sharedAt','shareId','shareUrl','clientShare','publishedAt'])
        and coalesce(to_jsonb(d)->>'shared_at',to_jsonb(d)->>'share_id') is null
        and coalesce(d.payload->>'shared','false') = 'false'$sql$;
      foreach links in array array[to_regclass('private.pitch_workspace_shares'),
          to_regclass('private.pitch_workspace_v2_shares'),to_regclass('public.pitch_v2_client_shares')] loop
        if links is not null then
          execute format('lock table %s in share mode', links);
          predicate := predicate || format($sql$ and not exists (select from %s s where
            to_jsonb(s)->>'draft_id' = d.draft_id or to_jsonb(s)->>'project_id' in
              (d.draft_id,d.payload->>'projectId',d.payload#>>'{handoff,caseProject}',d.payload#>>'{plan,projectId}')
              or to_jsonb(s)#>>'{snapshot,draftId}' = d.draft_id)$sql$, links);
        end if;
      end loop;
    end if;
    execute format($sql$
      insert into private.legacy_ai_cleanup_archive_20261215(table_name,row_data,row_hash)
      select $2,to_jsonb(d),sha256(convert_to(to_jsonb(d)::text,'UTF8')) from %s d where %s
      on conflict (table_name,row_hash) do nothing
    $sql$, source_table, predicate) using cutoff,source_table;
    execute format('delete from %s d where %s', source_table, predicate) using cutoff;
  end loop;
end
$cleanup$;

commit;
